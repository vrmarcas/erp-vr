/**
 * regression_case_comparison.ts — Implantação Controlada, Etapa 6J
 * (2026-10-26), seções 2/3/4.
 *
 * Compara DUAS execuções JÁ REALIZADAS (`historicoExecucoes`) do MESMO
 * caso de regressão, lado a lado, camada a camada — nunca reexecuta nada
 * (quem chama decide se quer uma reexecução real antes de comparar,
 * via `ciaExecutarCasoRegressaoLocal`, já existente). Função pura, sem
 * I/O, sem Firestore — o mesmo padrão de `regression_case_runner.ts`.
 *
 * Decisão central (seção 3 do pedido): progresso técnico de qualificação
 * NUNCA é usado como prova de qualidade de linguagem — a camada
 * `linguagem_requer_revisao_humana` é sempre tratada como inconclusiva
 * para fins de comparação, independentemente do que as outras camadas
 * mostrarem. E um `statusGeral:"nao_testado"` em qualquer um dos lados
 * NUNCA produz "melhoria_comprovada" (seção 5: "Não transforme
 * resultados nao_testado em melhoria comprovada").
 */
import type { ClassificacaoCategoria, ResultadoCamada, ResultadoExecucaoCaso } from "./regression_case_runner";

/** O que identifica o CENÁRIO avaliado — vem do próprio documento do caso, nunca da execução (estável entre execuções do mesmo caso). */
export interface ContextoCasoParaComparacao {
  categoria: ClassificacaoCategoria;
  mensagemQueMotivouResposta: string | null;
  contextoAnterior: string | null;
}

export type StatusMelhoria = "melhoria_comprovada" | "regressao_comprovada" | "sem_mudanca" | "inconclusiva" | "contextos_incompativeis";

export interface ComparacaoPorCamada {
  camada: string;
  antes: string;
  depois: string;
  interpretacao: string;
}

export interface ResultadoComparacaoExecucoes {
  statusMelhoria: StatusMelhoria;
  /** `"desconhecido"` quando pelo menos um dos lados não tem `versaoMotor` (execução anterior à Etapa 6J). */
  mesmaVersaoMotor: boolean | "desconhecido";
  porCamada: ComparacaoPorCamada[];
  /** Transições concretas (ex.: "backend_deterministico: falhou → passou") que sustentam o statusMelhoria. */
  evidencias: string[];
  /** Por que o resultado não pôde ser mais conclusivo — nunca escondido. */
  limitacoes: string[];
}

/**
 * Duas execuções só são comparáveis como "o mesmo cenário" quando vêm da
 * MESMA categoria de classificação E da MESMA mensagem avaliada — nunca
 * comparamos cenários distintos como se fossem antes/depois um do outro
 * (seção 7, cenário "contextos incompatíveis").
 */
export function contextosCompativeisParaComparacao(a: ContextoCasoParaComparacao, b: ContextoCasoParaComparacao): boolean {
  return a.categoria === b.categoria && a.mensagemQueMotivouResposta !== null && a.mensagemQueMotivouResposta === b.mensagemQueMotivouResposta;
}

function interpretarTransicaoDeCamada(
  camada: string,
  statusA: string,
  statusB: string,
  evidencias: string[],
  limitacoes: string[]
): { interpretacao: string; melhorou: boolean; regrediu: boolean; inconclusivoNestaCamada: boolean } {
  if (camada === "linguagem_requer_revisao_humana") {
    limitacoes.push("Qualidade de linguagem nunca é avaliada automaticamente — permanece inconclusiva nesta comparação em ambas as execuções, mesmo quando as camadas técnicas melhoram.");
    // NUNCA conta como "inconclusivoNestaCamada" para o statusMelhoria
    // geral — linguagem está sempre fora do escopo do que é comprovável
    // automaticamente, nunca derruba uma melhoria/regressão técnica real.
    return { interpretacao: "requer revisão humana em ambas as execuções — nunca inferido do progresso técnico.", melhorou: false, regrediu: false, inconclusivoNestaCamada: false };
  }
  if (statusA === "ausente" || statusB === "ausente") {
    limitacoes.push(`${camada}: presente em só uma das execuções — comparação direta não é possível para esta camada.`);
    return { interpretacao: "camada presente em só uma das execuções — inconclusivo.", melhorou: false, regrediu: false, inconclusivoNestaCamada: true };
  }
  if (statusA === "passou" && statusB === "passou") return { interpretacao: "sem mudança — já passava, continua passando.", melhorou: false, regrediu: false, inconclusivoNestaCamada: false };
  if (statusA === "falhou" && statusB === "falhou") return { interpretacao: "sem mudança — já falhava, continua falhando.", melhorou: false, regrediu: false, inconclusivoNestaCamada: false };
  if (statusA === "falhou" && statusB === "passou") {
    evidencias.push(`${camada}: falhou → passou`);
    return { interpretacao: "melhoria comprovada nesta camada.", melhorou: true, regrediu: false, inconclusivoNestaCamada: false };
  }
  if (statusA === "passou" && statusB === "falhou") {
    evidencias.push(`${camada}: passou → falhou`);
    return { interpretacao: "regressão comprovada nesta camada.", melhorou: false, regrediu: true, inconclusivoNestaCamada: false };
  }
  limitacoes.push(`${camada}: "${statusA}" → "${statusB}" — pelo menos um lado não produziu um pass/fail automático, nunca tratado como melhoria ou regressão.`);
  return { interpretacao: "inconclusivo — pelo menos um lado não produziu um pass/fail automático.", melhorou: false, regrediu: false, inconclusivoNestaCamada: true };
}

export function compararExecucoes(
  contextoA: ContextoCasoParaComparacao,
  execA: ResultadoExecucaoCaso,
  contextoB: ContextoCasoParaComparacao,
  execB: ResultadoExecucaoCaso
): ResultadoComparacaoExecucoes {
  if (!contextosCompativeisParaComparacao(contextoA, contextoB)) {
    return {
      statusMelhoria: "contextos_incompativeis",
      mesmaVersaoMotor: "desconhecido",
      porCamada: [],
      evidencias: [],
      limitacoes: ["Categoria de classificação ou mensagem avaliada diferentes entre as duas execuções — nunca comparamos cenários distintos como se fossem antes/depois um do outro."],
    };
  }

  const mesmaVersaoMotor: boolean | "desconhecido" = execA.versaoMotor && execB.versaoMotor ? execA.versaoMotor === execB.versaoMotor : "desconhecido";

  const nomesCamadas = Array.from(new Set([...execA.camadas.map((c) => c.camada), ...execB.camadas.map((c) => c.camada)]));
  const porCamada: ComparacaoPorCamada[] = [];
  const evidencias: string[] = [];
  const limitacoes: string[] = [];
  let houveMelhoria = false;
  let houveRegressao = false;
  let houveInconclusivo = false;

  for (const nome of nomesCamadas) {
    const ca: ResultadoCamada | undefined = execA.camadas.find((c) => c.camada === nome);
    const cb: ResultadoCamada | undefined = execB.camadas.find((c) => c.camada === nome);
    const statusA = ca?.status ?? "ausente";
    const statusB = cb?.status ?? "ausente";
    const r = interpretarTransicaoDeCamada(nome, statusA, statusB, evidencias, limitacoes);
    if (r.melhorou) houveMelhoria = true;
    if (r.regrediu) houveRegressao = true;
    if (r.inconclusivoNestaCamada) houveInconclusivo = true;
    porCamada.push({ camada: nome, antes: statusA, depois: statusB, interpretacao: r.interpretacao });
  }

  if (execA.statusGeral === "nao_testado" || execB.statusGeral === "nao_testado") {
    limitacoes.push('Pelo menos uma execução tem statusGeral "nao_testado" — nunca tratado como aprovação ou reprovação, mesmo que alguma camada isolada tenha progredido.');
  }

  let statusMelhoria: StatusMelhoria;
  if (houveRegressao) {
    statusMelhoria = "regressao_comprovada";
  } else if (houveMelhoria && !houveInconclusivo) {
    statusMelhoria = "melhoria_comprovada";
  } else if (houveMelhoria && houveInconclusivo) {
    statusMelhoria = "inconclusiva"; // melhoria parcial — outra camada não permite concluir o conjunto.
  } else if (houveInconclusivo) {
    statusMelhoria = "inconclusiva";
  } else {
    statusMelhoria = "sem_mudanca";
  }

  if (mesmaVersaoMotor === true && (statusMelhoria === "melhoria_comprovada" || statusMelhoria === "regressao_comprovada")) {
    // Mesma versão do motor avaliada duas vezes: uma diferença de
    // resultado entre execuções idênticas no código indica instabilidade
    // do mock determinístico (ou um dado de entrada que mudou por fora
    // deste mecanismo), nunca evolução real do motor.
    limitacoes.push("As duas execuções usaram a MESMA versão do motor — uma diferença de resultado aqui indica instabilidade ou mudança externa, nunca evolução real; nunca apresentado como melhoria ou regressão do motor.");
    statusMelhoria = "inconclusiva";
  }

  // Etapa 6K (2026-10-26), achado de auditoria: quando a versão do motor
  // é desconhecida em pelo menos um dos lados, NUNCA apresentamos
  // melhoria/regressão comprovada — sem saber se o motor (ou os
  // CRITÉRIOS de avaliação, hoje versionados junto no mesmo
  // `ENGINE_VERSION`) mudou entre as duas execuções, uma transição
  // falhou→passou pode vir de um avaliador mais permissivo, nunca
  // necessariamente de um comportamento melhor da Valéria.
  if (mesmaVersaoMotor === "desconhecido" && (statusMelhoria === "melhoria_comprovada" || statusMelhoria === "regressao_comprovada")) {
    limitacoes.push("Versão do motor desconhecida em pelo menos uma das execuções (anterior à Etapa 6J) — não é possível confirmar se o motor/critérios de avaliação mudaram entre as duas execuções; nunca apresentado como melhoria ou regressão comprovada só por isso.");
    statusMelhoria = "inconclusiva";
  } else if (mesmaVersaoMotor === false && (statusMelhoria === "melhoria_comprovada" || statusMelhoria === "regressao_comprovada")) {
    // Versões DIFERENTES e conhecidas — a transição é estruturalmente
    // comprovada, mas `ENGINE_VERSION` versiona motor e critérios juntos
    // (nunca dois campos separados nesta rodada — ver seção 1 do
    // relatório da Etapa 6K): parte da mudança pode vir de o CRITÉRIO
    // ter ficado mais rígido/permissivo, não necessariamente de a
    // Valéria ter mudado de comportamento. Nunca escondido.
    limitacoes.push("As duas execuções usaram versões DIFERENTES do motor — parte da mudança de resultado pode vir de uma alteração no critério de avaliação em vez do comportamento real da Valéria; confira o que mudou entre as versões antes de interpretar como melhoria definitiva.");
  }

  return { statusMelhoria, mesmaVersaoMotor, porCamada, evidencias, limitacoes };
}
