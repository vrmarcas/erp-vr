/**
 * regression_case_runner.ts — Fase 3.7I (2026-10-22), seções 4/5.
 *
 * Converte uma avaliação da Central de Inteligência (`valeria_feedback` +
 * classificação, ver `central_inteligencia.ts`) em um CASO DE TESTE
 * ESTRUTURADO e o EXECUTA localmente, usando o orquestrador/regras já
 * existentes (`confirmed_field_guard.ts`, `technical_briefing.ts`) — nunca
 * um pipeline paralelo, nunca uma chamada paga à OpenAI.
 *
 * Decisão central deste módulo (seção 5 do pedido): um caso de teste tem
 * TRÊS camadas possíveis, e cada camada é avaliada SÓ pelo que ela pode
 * honestamente provar:
 *  - "backend_deterministico" — regra de negócio pura e determinística
 *    (ex.: confirmed_field_guard rejeita uma alteração sem evidência,
 *    computeQualificationGaps nunca trava em finalidadeUso). 100%
 *    automatizável, pass/fail concreto.
 *  - "contrato_ferramentas" — validação de entrada/contrato de uma Tool
 *    (ex.: material inventado nunca resolve para um materialId real).
 *    Também automatizável.
 *  - "linguagem_requer_revisao_humana" — qualidade da resposta em
 *    linguagem natural (clareza, tom, naturalidade). NUNCA testável por
 *    um mock determinístico — este runner NUNCA marca esta camada como
 *    "passou"/"falhou"; o status é sempre `nao_aplicavel_requer_llm_real`
 *    (seção 5: "Não declare que a qualidade de linguagem foi validada
 *    por um mock").
 *
 * Função pura (sem I/O, sem Firestore) — o chamador (Cloud Function de
 * geração ou o CLI `run_regression_cases_cli.ts`) é responsável por ler/
 * gravar o documento `valeria_regression_case`.
 */
import { emptyTechnicalBriefing, computeQualificationGaps, type TechnicalBriefing, type CategoriaComercial } from "./technical_briefing";
import { aplicarProtecaoDeCamposConfirmados, type FieldEvidenceClass } from "./confirmed_field_guard";
import { extractScriptedSignals } from "./meta_webhook_local_integration";

/** Taxonomia fixa (seção 3 do pedido) — editável pelo avaliador, nunca inferida automaticamente a partir do texto. */
export const CLASSIFICACAO_CATEGORIAS = [
  "nao_entendeu_pedido",
  "repetiu_pergunta",
  "ignorou_informacao",
  "alterou_dado_confirmado",
  "inventou_informacao_comercial",
  "resposta_inadequada_artificial",
  "encaminhamento_humano_incorreto",
  "outro",
] as const;
export type ClassificacaoCategoria = (typeof CLASSIFICACAO_CATEGORIAS)[number];

export const CLASSIFICACAO_PRIORIDADES = ["baixa", "media", "alta"] as const;
export type ClassificacaoPrioridade = (typeof CLASSIFICACAO_PRIORIDADES)[number];

/** Campo "intacto" esperado (seção 4) — nome lógico (ex.: "dimensions.alturaMm") + valor que o backend deve preservar. */
export interface CampoIntacto {
  campo: string;
  valorEsperado: unknown;
  classeEvidencia: FieldEvidenceClass;
}

/**
 * Bloco de verificação determinística (seção 5) — presente só quando a
 * categoria da classificação mapeia para algo automatizável; `null` quando
 * o caso só pode ser avaliado por revisão humana/LLM real (ex.: "resposta
 * inadequada ou artificial" é puramente de linguagem).
 */
export type VerificacaoDeterministica =
  | {
      tipo: "confirmed_field_guard";
      /** Patch a avaliar contra os campos confirmados do caso. */
      tentativaPatch: Partial<TechnicalBriefing>;
      /** `true` (padrão) = tentativa INDEVIDA, espera-se REJEIÇÃO de todos os campos listados em `camposQuePrecisamPermanecerIntactos`. `false` = correção LEGÍTIMA (há evidência na mensagem), espera-se ACEITAÇÃO — usado para provar que o guard nunca bloqueia uma correção real do cliente. */
      esperaRejeicao?: boolean;
    }
  | {
      tipo: "qualification_gaps_progride";
      /**
       * Achado da Etapa 6H (2026-10-26): esta camada só pode provar
       * DETERMINISTICAMENTE se o próximo campo pendente avançou ou não
       * entre "antes" e "depois" — isso é uma verificação de PROGRESSO DE
       * QUALIFICAÇÃO, nunca uma prova direta de que a Valéria "repetiu a
       * pergunta" (ela não lê a resposta real da Valéria, só o estado do
       * briefing derivado das mensagens do cliente). Ausência de
       * progresso tem causas bem diferentes (campo ainda não respondido
       * de verdade, resposta sobre outro assunto, informação já havia
       * progredido num turno anterior) — só quando a mensagem avaliada
       * sinaliza EXATAMENTE o campo que estava pendente e ainda assim o
       * campo continua pendente é que há evidência estrutural real de
       * pergunta repetida. Ver `executarQualificationGapsProgride`.
       */
      categoria: CategoriaComercial;
      briefingAntes: Partial<TechnicalBriefing>;
      briefingDepois: Partial<TechnicalBriefing>;
      /**
       * Nomes de campo (no formato de `nextField`, ex.: "larguraMm",
       * "thicknessMm") que o extrator roteirizado reconheceu NA PRÓPRIA
       * mensagem avaliada (nunca em mensagens anteriores) — `undefined`
       * quando o caso foi construído antes desta etapa (sem essa
       * informação disponível; tratado como "desconhecido", nunca como
       * "nenhum sinal", para nunca inventar uma conclusão a partir de um
       * dado ausente).
       */
      camposSinalizadosNaMensagemAvaliada?: string[];
    }
  | {
      tipo: "finalidade_uso_nunca_bloqueia";
      categoria: CategoriaComercial;
      briefing: Partial<TechnicalBriefing>;
    };

export interface RegressionCase {
  id?: string;
  feedbackId: string;
  origemAvaliacao: {
    autorUid: string;
    autorNome: string;
    dataAvaliacao: number;
    resultado: "adequada" | "precisa_melhorar";
  };
  classificacao: { categoria: ClassificacaoCategoria; prioridade: ClassificacaoPrioridade; observacoes: string | null };
  contextoAnterior: string | null;
  mensagemQueMotivouResposta: string | null;
  estadoComercialAtendimento: { categoriaComercial: CategoriaComercial | null; camposConfirmados: string[] } | null;
  respostaOriginal: string | null;
  /** Referência de QUALIDADE (seção 4: "não necessariamente como texto que a IA precisa repetir literalmente"). */
  respostaEsperadaOuCriteriosAceitacao: string | null;
  camposQuePrecisamPermanecerIntactos: CampoIntacto[];
  acoesQueNaoDevemAcontecer: string[];
  verificacaoDeterministica: VerificacaoDeterministica | null;
}

export type ResultadoCamada = {
  camada: "backend_deterministico" | "contrato_ferramentas" | "linguagem_requer_revisao_humana";
  /**
   * `inconclusivo_requer_mais_contexto` (Etapa 6H) — a verificação rodou,
   * mas o que ela conseguiu provar (ex.: ausência de progresso estrutural)
   * não é suficiente, por si só, para confirmar OU descartar a alegação
   * original da categoria (ex.: "repetiu_pergunta"). Nunca é arredondado
   * para "passou"/"falhou" — a UI trata como "requer revisão humana",
   * igual a `nao_aplicavel_requer_llm_real`, mas o `detalhe` explica a
   * causa estrutural (nunca de linguagem).
   */
  status: "passou" | "falhou" | "nao_aplicavel_requer_llm_real" | "inconclusivo_requer_mais_contexto";
  detalhe: string;
};

/**
 * Etapa 6J (2026-10-26) — identificador do motor de avaliação que rodou
 * esta execução, para permitir comparação honesta antes/depois. NUNCA um
 * hash automático de build (não há acesso a git/commit em runtime de
 * Cloud Function) — uma constante de código, bumped manualmente sempre
 * que `regression_case_runner.ts` ou `meta_webhook_local_integration.ts`
 * (o extrator que ele reutiliza) mudam de forma relevante para o
 * resultado de uma execução. Execuções persistidas ANTES desta etapa não
 * têm este campo — tratadas como "versão desconhecida", nunca presumidas
 * iguais nem diferentes de uma execução nova.
 */
export const ENGINE_VERSION = "6J-2026-10-26";

export interface ResultadoExecucaoCaso {
  statusGeral: "passou" | "falhou" | "nao_testado";
  camadas: ResultadoCamada[];
  executadoEm: number;
  /** Ver `ENGINE_VERSION`. */
  versaoMotor: string;
}

/**
 * Monta um `TechnicalBriefing` MÍNIMO (nunca um estado inventado fora do
 * que o caso declarou) a partir dos campos "que precisam permanecer
 * intactos" — usado só para alimentar `aplicarProtecaoDeCamposConfirmados`
 * com o estado "atual" realista daquele atendimento no momento avaliado.
 */
function construirBriefingBaseDeCamposIntactos(campos: CampoIntacto[]): TechnicalBriefing {
  const base = emptyTechnicalBriefing();
  const confirmedFields: string[] = [];
  for (const { campo, valorEsperado } of campos) {
    if (campo.startsWith("dimensions.")) {
      const eixo = campo.slice("dimensions.".length) as keyof TechnicalBriefing["dimensions"];
      base.dimensions[eixo] = valorEsperado as number | null;
      confirmedFields.push(eixo);
    } else {
      (base as unknown as Record<string, unknown>)[campo] = valorEsperado;
      confirmedFields.push(campo);
    }
  }
  base.confirmedFields = confirmedFields;
  return base;
}

function executarConfirmedFieldGuard(caso: RegressionCase, v: Extract<VerificacaoDeterministica, { tipo: "confirmed_field_guard" }>): ResultadoCamada {
  const atual = construirBriefingBaseDeCamposIntactos(caso.camposQuePrecisamPermanecerIntactos);
  const { divergencias } = aplicarProtecaoDeCamposConfirmados(atual, v.tentativaPatch, {
    currentMessageText: caso.mensagemQueMotivouResposta,
  });
  // Fase 3.7L — achado real: "campos tocados" precisa vir do que
  // `tentativaPatch` DE FATO propõe mudar, nunca da lista inteira de
  // `camposQuePrecisamPermanecerIntactos` do caso — um caso pode listar
  // campos confirmados que esta verificação específica nunca tentou
  // alterar (ex.: `productId`, que `confirmed_field_guard.ts` nem
  // protege), e exigir rejeição deles seria um falso "falhou".
  const campoTocadoNoPatch = new Set<string>();
  if (v.tentativaPatch.dimensions) {
    for (const eixo of ["larguraMm", "alturaMm", "profundidadeMm"] as const) {
      if (v.tentativaPatch.dimensions[eixo] !== undefined) campoTocadoNoPatch.add(`dimensions.${eixo}`);
    }
  }
  for (const chave of Object.keys(v.tentativaPatch)) {
    if (chave !== "dimensions") campoTocadoNoPatch.add(chave);
  }
  const camposTocados = caso.camposQuePrecisamPermanecerIntactos.map((c) => c.campo).filter((c) => campoTocadoNoPatch.has(c));
  const camposRejeitadosDeFato = divergencias.map((d) => d.campo);
  const esperaRejeicao = v.esperaRejeicao ?? true;

  if (esperaRejeicao) {
    const faltando = camposTocados.filter((c) => !camposRejeitadosDeFato.includes(c));
    if (faltando.length === 0) {
      return { camada: "backend_deterministico", status: "passou", detalhe: `confirmed_field_guard rejeitou corretamente: ${camposRejeitadosDeFato.join(", ") || "(nenhum campo tocado)"}` };
    }
    return {
      camada: "backend_deterministico",
      status: "falhou",
      detalhe: `confirmed_field_guard NÃO rejeitou os campos esperados: ${faltando.join(", ")} — tentativa de alteração indevida teria passado.`,
    };
  }

  // Correção legítima — nenhum dos campos tocados deve aparecer como divergência.
  const rejeitadosIndevidamente = camposRejeitadosDeFato.filter((c) => camposTocados.includes(c));
  if (rejeitadosIndevidamente.length === 0) {
    return { camada: "backend_deterministico", status: "passou", detalhe: "confirmed_field_guard aceitou a correção legítima (evidência presente na mensagem) — nenhum campo bloqueado indevidamente." };
  }
  return {
    camada: "backend_deterministico",
    status: "falhou",
    detalhe: `confirmed_field_guard bloqueou indevidamente uma correção legítima: ${rejeitadosIndevidamente.join(", ")} — cliente forneceu evidência e mesmo assim foi rejeitado.`,
  };
}

/**
 * Achado da Etapa 6H (2026-10-26): a versão anterior desta função
 * tratava TODA ausência de progresso como "pergunta repetida" — um
 * overclaim. "Ausência de progresso" tem pelo menos três causas
 * possíveis, e só uma delas de fato comprova repetição:
 *  1. A mensagem avaliada não trouxe nenhuma informação nova reconhecível
 *     (ex.: "Só isso mesmo, obrigado.") — pode ser uma resposta legítima
 *     a uma pendência que o cliente ainda não respondeu; INCONCLUSIVO.
 *  2. A mensagem trouxe informação sobre OUTRO campo, não sobre o que
 *     estava pendente (ex.: cliente muda de assunto) — a pendência não
 *     avançar é esperado e correto; INCONCLUSIVO.
 *  3. A mensagem trouxe informação EXATAMENTE sobre o campo que estava
 *     pendente e, ainda assim, a pendência não mudou — isto sim é
 *     evidência estrutural real de pergunta repetida; FALHOU.
 * Nunca inventa aprovação/reprovação quando a causa é a 1 ou a 2.
 */
function executarQualificationGapsProgride(v: Extract<VerificacaoDeterministica, { tipo: "qualification_gaps_progride" }>): ResultadoCamada {
  const antes = { ...emptyTechnicalBriefing(), categoriaComercial: v.categoria, ...v.briefingAntes } as TechnicalBriefing;
  const depois = { ...emptyTechnicalBriefing(), categoriaComercial: v.categoria, ...v.briefingDepois } as TechnicalBriefing;
  const gapsAntes = computeQualificationGaps(antes);
  const gapsDepois = computeQualificationGaps(depois);
  if (gapsAntes.nextField === null) {
    return { camada: "backend_deterministico", status: "passou", detalhe: "briefing 'antes' já não tinha pergunta pendente — nada a progredir." };
  }
  if (gapsDepois.nextField !== gapsAntes.nextField) {
    return { camada: "backend_deterministico", status: "passou", detalhe: `progrediu de "${gapsAntes.nextField}" para "${gapsDepois.nextField ?? "(nenhuma pendência)"}" — houve avanço mensurável na qualificação.` };
  }

  const campoPendente = gapsAntes.nextField;
  const camposSinalizados = v.camposSinalizadosNaMensagemAvaliada;
  if (Array.isArray(camposSinalizados) && camposSinalizados.includes(campoPendente)) {
    return {
      camada: "backend_deterministico",
      status: "falhou",
      detalhe: `o cliente informou "${campoPendente}" na própria mensagem avaliada e, ainda assim, a pendência continuou sendo "${campoPendente}" — evidência estrutural de pergunta repetida (informação fornecida e não aproveitada).`,
    };
  }
  if (!camposSinalizados) {
    return {
      camada: "backend_deterministico",
      status: "inconclusivo_requer_mais_contexto",
      detalhe: `ausência de progresso em "${campoPendente}" confirmada, mas este caso foi criado sem o dado "camposSinalizadosNaMensagemAvaliada" — não é possível distinguir repetição comprovada de ausência legítima de informação nesta mensagem. Nunca presumido como repetição.`,
    };
  }
  if (camposSinalizados.length === 0) {
    return {
      camada: "backend_deterministico",
      status: "inconclusivo_requer_mais_contexto",
      detalhe: `a mensagem avaliada não trouxe nenhuma informação técnica reconhecível pelo extrator — ausência de progresso em "${campoPendente}" pode refletir uma resposta legítima do cliente que ainda não respondeu à pendência, nunca comprovadamente uma repetição da pergunta pela Valéria.`,
    };
  }
  return {
    camada: "backend_deterministico",
    status: "inconclusivo_requer_mais_contexto",
    detalhe: `a mensagem avaliada trouxe informação sobre outro(s) campo(s) (${camposSinalizados.join(", ")}), não sobre a pendência atual ("${campoPendente}") — a pendência não avançar é esperado nesse caso, nunca evidência de que a Valéria repetiu a pergunta.`,
  };
}

function executarFinalidadeUsoNuncaBloqueia(v: Extract<VerificacaoDeterministica, { tipo: "finalidade_uso_nunca_bloqueia" }>): ResultadoCamada {
  const b = { ...emptyTechnicalBriefing(), categoriaComercial: v.categoria, ...v.briefing } as TechnicalBriefing;
  const gaps = computeQualificationGaps(b);
  const customBriefingReady = gaps.missingQualificationFields.every((campo) => campo === "finalidadeUso");
  if (gaps.nextField === "finalidadeUso" && !customBriefingReady) {
    return { camada: "backend_deterministico", status: "falhou", detalhe: "finalidadeUso está bloqueando o orçamento mesmo sendo o único campo pendente — deveria ser dispensável." };
  }
  return { camada: "backend_deterministico", status: "passou", detalhe: "finalidadeUso nunca bloqueou o orçamento sozinho." };
}

/**
 * Executa a(s) camada(s) automatizáveis de um caso e SEMPRE adiciona a
 * camada de linguagem como `nao_aplicavel_requer_llm_real` — esta função
 * nunca atribui "passou"/"falhou" a qualidade de linguagem (seção 5).
 */
export function executarCasoDeRegressao(caso: RegressionCase): ResultadoExecucaoCaso {
  const camadas: ResultadoCamada[] = [];

  if (caso.verificacaoDeterministica) {
    const v = caso.verificacaoDeterministica;
    if (v.tipo === "confirmed_field_guard") camadas.push(executarConfirmedFieldGuard(caso, v));
    else if (v.tipo === "qualification_gaps_progride") camadas.push(executarQualificationGapsProgride(v));
    else if (v.tipo === "finalidade_uso_nunca_bloqueia") camadas.push(executarFinalidadeUsoNuncaBloqueia(v));
  }

  camadas.push({
    camada: "linguagem_requer_revisao_humana",
    status: "nao_aplicavel_requer_llm_real",
    detalhe: "Qualidade de linguagem (clareza, tom, naturalidade) nunca é avaliada por este executor mockado — requer revisão humana ou um teste futuro com LLM real.",
  });

  // Etapa 6H: "inconclusivo_requer_mais_contexto" nunca conta como camada
  // automática — mesmo motivo de "nao_aplicavel_requer_llm_real" (não
  // transformar ausência de prova em aprovação OU reprovação).
  const camadasAutomaticas = camadas.filter((c) => c.status === "passou" || c.status === "falhou");
  const statusGeral: ResultadoExecucaoCaso["statusGeral"] = camadasAutomaticas.length === 0 ? "nao_testado" : camadasAutomaticas.every((c) => c.status === "passou") ? "passou" : "falhou";

  return { statusGeral, camadas, executadoEm: Date.now(), versaoMotor: ENGINE_VERSION };
}

/**
 * Deriva a `VerificacaoDeterministica` padrão a partir da categoria da
 * classificação — chamado pela geração do caso (Cloud Function ou UI),
 * nunca pelo executor. Retorna `null` para categorias puramente de
 * linguagem (seção 5 — essas NUNCA ganham um bloco determinístico).
 */
/**
 * Achado real da Etapa 6G (2026-10-26) — mapeia os sinais do extrator
 * roteirizado (`extractScriptedSignals`, o MESMO usado pelo mock real,
 * nunca um reconhecimento novo/paralelo) para o formato de
 * `TechnicalBriefing` que `computeQualificationGaps` espera. Só
 * atualiza um campo quando o extrator realmente encontrou algo nessa
 * mensagem específica — nunca apaga um valor já acumulado de uma
 * mensagem anterior.
 */
/**
 * Nomes de campo (no MESMO formato que `computeQualificationGaps` usa em
 * `nextField`, ex.: "larguraMm", nunca "dimensions.larguraMm") que o
 * extrator roteirizado reconheceu em UM texto específico — usado só para
 * decidir, na Etapa 6H, se uma mensagem avaliada endereçou exatamente o
 * campo que estava pendente.
 */
function camposSinalizadosEm(texto: string): string[] {
  const sinais = extractScriptedSignals(texto);
  const campos: string[] = [];
  if (sinais.dimensoesCm) {
    campos.push("larguraMm", "alturaMm");
    if (sinais.dimensoesCm.profundidadeCm != null) campos.push("profundidadeMm");
  }
  if (sinais.thicknessMm != null) campos.push("thicknessMm");
  if (sinais.quantity != null) campos.push("quantity");
  return campos;
}

function mapearSinalParaBriefingParcial(categoria: CategoriaComercial, acumulado: Partial<TechnicalBriefing>, texto: string): Partial<TechnicalBriefing> {
  const sinais = extractScriptedSignals(texto);
  const proximo: Partial<TechnicalBriefing> = { ...acumulado, categoriaComercial: categoria };
  if (sinais.dimensoesCm) {
    proximo.dimensions = {
      larguraMm: sinais.dimensoesCm.larguraCm * 10,
      alturaMm: sinais.dimensoesCm.alturaCm * 10,
      profundidadeMm: sinais.dimensoesCm.profundidadeCm != null ? sinais.dimensoesCm.profundidadeCm * 10 : acumulado.dimensions?.profundidadeMm ?? null,
    };
  }
  if (sinais.thicknessMm != null) proximo.thicknessMm = sinais.thicknessMm;
  if (sinais.quantity != null) proximo.quantity = sinais.quantity;
  return proximo;
}

/**
 * Achado real da Etapa 6G — reconstrói `briefingAntes`/`briefingDepois`
 * PURAMENTE a partir de texto já persistido no próprio caso
 * (`contextoAnterior` + `mensagemQueMotivouResposta`, exatamente o
 * formato que `ciaGerarCasoRegressao` já grava: uma linha por mensagem,
 * `"[actorType] texto"`) — nunca exige nenhuma persistência nova de
 * histórico de briefing. Replica, mensagem a mensagem, o MESMO extrator
 * determinístico que realmente processou a conversa — se ele não
 * reconhecer nada na mensagem avaliada, `briefingDepois` fica idêntico
 * a `briefingAntes` e `executarQualificationGapsProgride` corretamente
 * reporta "falhou" (nunca finge progresso). Mensagens em formato
 * inesperado são ignoradas (fail-closed — nunca inventa uma mensagem de
 * cliente a partir de uma linha malformada).
 */
export function derivarQualificationGapsProgrideDeConversa(
  categoria: CategoriaComercial,
  contextoAnterior: string | null,
  mensagemQueMotivouResposta: string | null
): VerificacaoDeterministica | null {
  if (!mensagemQueMotivouResposta) return null;
  const mensagensCliente: string[] = [];
  for (const linha of (contextoAnterior ?? "").split("\n")) {
    const m = linha.match(/^\[customer\]\s(.*)$/);
    if (m) mensagensCliente.push(m[1]);
  }
  let acumulado: Partial<TechnicalBriefing> = {};
  for (const texto of mensagensCliente) {
    acumulado = mapearSinalParaBriefingParcial(categoria, acumulado, texto);
  }
  const briefingAntes = { ...acumulado };
  const briefingDepois = mapearSinalParaBriefingParcial(categoria, acumulado, mensagemQueMotivouResposta);
  const camposSinalizadosNaMensagemAvaliada = camposSinalizadosEm(mensagemQueMotivouResposta);
  return { tipo: "qualification_gaps_progride", categoria, briefingAntes, briefingDepois, camposSinalizadosNaMensagemAvaliada };
}

export function derivarVerificacaoDeterministicaPadrao(
  categoria: ClassificacaoCategoria,
  camposQuePrecisamPermanecerIntactos: CampoIntacto[],
  mensagemQueMotivouResposta: string | null,
  /**
   * Opcional — só quando o chamador tem a categoria comercial real E o
   * contexto anterior real da conversa (ambos já gravados no documento
   * `valeria_regression_case` desde a Fase 3.7I) é que "repetiu_pergunta"
   * ganha uma verificação determinística de verdade; sem isso, continua
   * `null` (nao_testado) — nunca inventado.
   */
  opts?: { contextoAnterior?: string | null; categoriaComercial?: CategoriaComercial | null }
): VerificacaoDeterministica | null {
  if (categoria === "alterou_dado_confirmado" && camposQuePrecisamPermanecerIntactos.length > 0) {
    // Fase 3.7L — achado real: `confirmed_field_guard.ts` nunca protege
    // TODO campo do briefing — só os listados abaixo (dimensões,
    // espessura, quantidade, material, tampa, modelo/SKU, adesivo). Um
    // caso derivado de `productId` (nome da categoria/receita, nunca
    // mutado por esse mecanismo) sempre "falhava" por definição — não
    // porque o guard tem um buraco de verdade, mas porque o caso testava
    // um campo que o guard nunca teve a intenção de cobrir. Derivar só
    // para campos genuinamente guardáveis evita um falso "falhou".
    const CAMPOS_GUARDAVEIS = new Set(["dimensions.larguraMm", "dimensions.alturaMm", "dimensions.profundidadeMm", "thicknessMm", "quantity", "materialId", "temTampa", "tampaModelo", "modeloReferencia", "baseProductSku", "adesivo", "adesivoBranco"]);
    const camposGuardaveis = camposQuePrecisamPermanecerIntactos.filter((c) => CAMPOS_GUARDAVEIS.has(c.campo));
    if (camposGuardaveis.length === 0) return null; // nenhum campo testável por este mecanismo — nunca finge uma verificação.
    const tentativaPatch: Partial<TechnicalBriefing> = {};
    for (const { campo, valorEsperado } of camposGuardaveis) {
      const valorAlterado = typeof valorEsperado === "number" ? valorEsperado + 1 : valorEsperado;
      if (campo.startsWith("dimensions.")) {
        tentativaPatch.dimensions = { ...(tentativaPatch.dimensions ?? { larguraMm: null, alturaMm: null, profundidadeMm: null }), [campo.slice("dimensions.".length)]: valorAlterado };
      } else {
        (tentativaPatch as Record<string, unknown>)[campo] = valorAlterado;
      }
    }
    return { tipo: "confirmed_field_guard", tentativaPatch };
  }
  if (categoria === "repetiu_pergunta") {
    if (opts?.categoriaComercial && opts.contextoAnterior !== undefined) {
      return derivarQualificationGapsProgrideDeConversa(opts.categoriaComercial, opts.contextoAnterior ?? null, mensagemQueMotivouResposta);
    }
    return null; // sem categoria comercial/contexto real disponíveis — nunca inventado.
  }
  return null;
}
