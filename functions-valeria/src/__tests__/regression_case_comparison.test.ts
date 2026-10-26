/**
 * regression_case_comparison.test.ts — Implantação Controlada, Etapa 6J
 * (2026-10-26). Testes puros (sem Firestore) do comparador antes/depois.
 */
import { compararExecucoes, contextosCompativeisParaComparacao, type ContextoCasoParaComparacao } from "../regression_case_comparison";
import type { ResultadoExecucaoCaso } from "../regression_case_runner";

function contexto(overrides: Partial<ContextoCasoParaComparacao> = {}): ContextoCasoParaComparacao {
  return { categoria: "repetiu_pergunta", mensagemQueMotivouResposta: "Uma placa de acrílico com 35 x 40 cm", contextoAnterior: null, ...overrides };
}

function exec(overrides: Partial<ResultadoExecucaoCaso> = {}): ResultadoExecucaoCaso {
  return {
    statusGeral: "nao_testado",
    camadas: [{ camada: "linguagem_requer_revisao_humana", status: "nao_aplicavel_requer_llm_real", detalhe: "..." }],
    executadoEm: Date.now(),
    versaoMotor: "6J-2026-10-26",
    ...overrides,
  };
}

describe("regression_case_comparison — compararExecucoes", () => {
  /**
   * Etapa 6L, achado de auditoria honesto: com a arquitetura atual (uma
   * execução de um caso é determinística — mesmo caseId + mesma
   * ENGINE_VERSION só pode produzir o MESMO resultado), uma transição
   * falhou↔passou entre duas execuções reais SEMPRE cai em um dos 3
   * rebaixamentos (mesma versão = instabilidade; versão diferente =
   * diferença observada; versão desconhecida = inconclusivo). Por isso
   * "melhoria_comprovada"/"regressao_comprovada" são, na prática,
   * INALCANÇÁVEIS pela função pública hoje — um valor reservado para uma
   * futura versão com critérios versionados separadamente do motor (ver
   * seção 1 do relatório da Etapa 6K). Os testes abaixo comprovam essa
   * realidade em vez de fingir um cenário que a função nunca produz.
   */
  test("1. mesma versão conhecida nos dois lados + transição falhou → passou: SEMPRE inconclusiva (instabilidade), nunca 'melhoria_comprovada'", () => {
    const antes = exec({
      statusGeral: "falhou",
      versaoMotor: "6L-2026-10-26",
      camadas: [
        { camada: "backend_deterministico", status: "falhou", detalhe: "..." },
        { camada: "linguagem_requer_revisao_humana", status: "nao_aplicavel_requer_llm_real", detalhe: "..." },
      ],
    });
    const depois = exec({
      statusGeral: "passou",
      versaoMotor: "6L-2026-10-26",
      camadas: [
        { camada: "backend_deterministico", status: "passou", detalhe: "..." },
        { camada: "linguagem_requer_revisao_humana", status: "nao_aplicavel_requer_llm_real", detalhe: "..." },
      ],
    });
    const r = compararExecucoes(contexto(), antes, contexto(), depois);
    expect(r.statusMelhoria).toBe("inconclusiva");
    expect(r.statusMelhoria).not.toBe("melhoria_comprovada");
    expect(r.evidencias).toContain("backend_deterministico: falhou → passou"); // a transição continua registrada, nunca escondida.
    expect(r.mesmaVersaoMotor).toBe(true);
    expect(r.limitacoes.some((l) => l.includes("MESMA versão"))).toBe(true);
  });

  test('1b. Etapa 6L — versões DIFERENTES e conhecidas: a mesma transição falhou → passou NUNCA vira "melhoria_comprovada", só "diferenca_observada_versao_mudou"', () => {
    const antes = exec({
      statusGeral: "falhou",
      versaoMotor: "6I-2026-10-26",
      camadas: [
        { camada: "backend_deterministico", status: "falhou", detalhe: "..." },
        { camada: "linguagem_requer_revisao_humana", status: "nao_aplicavel_requer_llm_real", detalhe: "..." },
      ],
    });
    const depois = exec({
      statusGeral: "passou",
      versaoMotor: "6J-2026-10-26",
      camadas: [
        { camada: "backend_deterministico", status: "passou", detalhe: "..." },
        { camada: "linguagem_requer_revisao_humana", status: "nao_aplicavel_requer_llm_real", detalhe: "..." },
      ],
    });
    const r = compararExecucoes(contexto(), antes, contexto(), depois);
    expect(r.statusMelhoria).toBe("diferenca_observada_versao_mudou");
    expect(r.statusMelhoria).not.toBe("melhoria_comprovada");
    expect(r.evidencias).toContain("backend_deterministico: falhou → passou"); // a transição em si continua registrada, nunca escondida.
    expect(r.mesmaVersaoMotor).toBe(false);
    expect(r.limitacoes.some((l) => l.includes("versões DIFERENTES do motor"))).toBe(true);
    // Etapa 6M, ajuste textual: o resultado BRUTO da camada (antes/depois)
    // continua intacto, mas a interpretação nunca afirma "comprovada"
    // quando as versões diferem.
    const camada = r.porCamada.find((c) => c.camada === "backend_deterministico");
    expect(camada?.antes).toBe("falhou");
    expect(camada?.depois).toBe("passou");
    expect(camada?.interpretacao).not.toMatch(/melhoria comprovada/);
    expect(camada?.interpretacao).toMatch(/transição observada/);
  });

  test("2. sem melhoria: falhou em ambas as execuções", () => {
    const camada = { camada: "backend_deterministico" as const, status: "falhou" as const, detalhe: "..." };
    const antes = exec({ statusGeral: "falhou", versaoMotor: "6I", camadas: [camada] });
    const depois = exec({ statusGeral: "falhou", versaoMotor: "6J", camadas: [camada] });
    const r = compararExecucoes(contexto(), antes, contexto(), depois);
    expect(r.statusMelhoria).toBe("sem_mudanca");
  });

  test("3. inconclusiva: uma das execuções tem camada inconclusivo_requer_mais_contexto", () => {
    const antes = exec({
      statusGeral: "nao_testado",
      versaoMotor: "6I",
      camadas: [{ camada: "backend_deterministico", status: "inconclusivo_requer_mais_contexto", detalhe: "..." }],
    });
    const depois = exec({
      statusGeral: "passou",
      versaoMotor: "6J",
      camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }],
    });
    const r = compararExecucoes(contexto(), antes, contexto(), depois);
    expect(r.statusMelhoria).toBe("inconclusiva");
    expect(r.limitacoes.some((l) => l.includes("pass/fail automático"))).toBe(true);
  });

  test('4. evidência histórica incompleta: execução anterior à Etapa 6J (sem versaoMotor) — "mesmaVersaoMotor" fica "desconhecido" e NUNCA produz melhoria/regressão comprovada (achado de auditoria da Etapa 6K)', () => {
    const antesSemVersao = { statusGeral: "falhou" as const, camadas: [{ camada: "backend_deterministico" as const, status: "falhou" as const, detalhe: "..." }], executadoEm: Date.now() } as unknown as ResultadoExecucaoCaso;
    const depois = exec({ statusGeral: "passou", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] });
    const r = compararExecucoes(contexto(), antesSemVersao, contexto(), depois);
    expect(r.mesmaVersaoMotor).toBe("desconhecido");
    // Etapa 6G/6J: sem saber a versão, não há garantia de que o MOTOR ou
    // os CRITÉRIOS não mudaram — nunca apresentado como melhoria
    // comprovada só porque uma camada isolada progrediu.
    expect(r.statusMelhoria).toBe("inconclusiva");
    expect(r.limitacoes.some((l) => l.includes("Versão do motor desconhecida"))).toBe(true);
  });

  test("5. execuções de versões iguais com resultados diferentes: nunca apresentado como melhoria/regressão real — inconclusivo, com a limitação explicada", () => {
    const antes = exec({ statusGeral: "falhou", versaoMotor: "6J-2026-10-26", camadas: [{ camada: "backend_deterministico", status: "falhou", detalhe: "..." }] });
    const depois = exec({ statusGeral: "passou", versaoMotor: "6J-2026-10-26", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] });
    const r = compararExecucoes(contexto(), antes, contexto(), depois);
    expect(r.mesmaVersaoMotor).toBe(true);
    expect(r.statusMelhoria).toBe("inconclusiva");
    expect(r.limitacoes.some((l) => l.includes("MESMA versão"))).toBe(true);
  });

  test("6. contextos incompatíveis (categorias diferentes) — comparação recusada, nunca executada como se fossem o mesmo cenário", () => {
    const antes = exec({ statusGeral: "falhou", camadas: [{ camada: "backend_deterministico", status: "falhou", detalhe: "..." }] });
    const depois = exec({ statusGeral: "passou", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] });
    const r = compararExecucoes(contexto({ categoria: "repetiu_pergunta" }), antes, contexto({ categoria: "alterou_dado_confirmado" }), depois);
    expect(r.statusMelhoria).toBe("contextos_incompativeis");
    expect(r.porCamada).toHaveLength(0);
  });

  test("6b. contextos incompatíveis (mesma categoria, mensagem avaliada diferente) — também recusado", () => {
    expect(contextosCompativeisParaComparacao(contexto({ mensagemQueMotivouResposta: "A" }), contexto({ mensagemQueMotivouResposta: "B" }))).toBe(false);
  });

  test("7. caso sem histórico suficiente (só uma camada presente num dos lados) — camada ausente tratada como inconclusiva, nunca comparada como regressão", () => {
    const antes = exec({ statusGeral: "passou", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] });
    const depois = exec({
      statusGeral: "passou",
      camadas: [
        { camada: "backend_deterministico", status: "passou", detalhe: "..." },
        { camada: "contrato_ferramentas", status: "passou", detalhe: "..." },
      ],
    });
    const r = compararExecucoes(contexto(), antes, contexto(), depois);
    const camadaFerramentas = r.porCamada.find((c) => c.camada === "contrato_ferramentas");
    expect(camadaFerramentas?.antes).toBe("ausente");
    expect(r.statusMelhoria).toBe("inconclusiva"); // presença desigual de camada não vira "melhoria" por omissão.
  });

  test("8. preservação dos registros anteriores — compararExecucoes é pura, nunca modifica os objetos de entrada", () => {
    const antes = exec({ statusGeral: "falhou", camadas: [{ camada: "backend_deterministico", status: "falhou", detalhe: "..." }] });
    const depois = exec({ statusGeral: "passou", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] });
    const antesClone = JSON.parse(JSON.stringify(antes));
    const depoisClone = JSON.parse(JSON.stringify(depois));
    compararExecucoes(contexto(), antes, contexto(), depois);
    expect(antes).toEqual(antesClone);
    expect(depois).toEqual(depoisClone);
  });

  test('9. mesma versão conhecida + transição passou → falhou: SEMPRE inconclusiva (instabilidade), nunca "regressao_comprovada" ou confundida com melhoria', () => {
    const antes = exec({ statusGeral: "passou", versaoMotor: "6L", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] });
    const depois = exec({ statusGeral: "falhou", versaoMotor: "6L", camadas: [{ camada: "backend_deterministico", status: "falhou", detalhe: "..." }] });
    const r = compararExecucoes(contexto(), antes, contexto(), depois);
    expect(r.statusMelhoria).toBe("inconclusiva");
    expect(r.statusMelhoria).not.toBe("regressao_comprovada");
    expect(r.statusMelhoria).not.toBe("melhoria_comprovada");
    expect(r.evidencias).toContain("backend_deterministico: passou → falhou");
  });

  test('9b. Etapa 6L — regressão aparente entre versões DIFERENTES também nunca vira "regressao_comprovada", só diferença observada', () => {
    const antes = exec({ statusGeral: "passou", versaoMotor: "6I", camadas: [{ camada: "backend_deterministico", status: "passou", detalhe: "..." }] });
    const depois = exec({ statusGeral: "falhou", versaoMotor: "6J", camadas: [{ camada: "backend_deterministico", status: "falhou", detalhe: "..." }] });
    const r = compararExecucoes(contexto(), antes, contexto(), depois);
    expect(r.statusMelhoria).toBe("diferenca_observada_versao_mudou");
    expect(r.statusMelhoria).not.toBe("regressao_comprovada");
  });

  test("10. linguagem nunca é tratada como melhoria, mesmo quando a camada técnica melhora", () => {
    const antes = exec({
      statusGeral: "falhou",
      versaoMotor: "6L",
      camadas: [
        { camada: "backend_deterministico", status: "falhou", detalhe: "..." },
        { camada: "linguagem_requer_revisao_humana", status: "nao_aplicavel_requer_llm_real", detalhe: "..." },
      ],
    });
    const depois = exec({
      statusGeral: "passou",
      versaoMotor: "6L",
      camadas: [
        { camada: "backend_deterministico", status: "passou", detalhe: "..." },
        { camada: "linguagem_requer_revisao_humana", status: "nao_aplicavel_requer_llm_real", detalhe: "..." },
      ],
    });
    const r = compararExecucoes(contexto(), antes, contexto(), depois);
    const linguagem = r.porCamada.find((c) => c.camada === "linguagem_requer_revisao_humana");
    expect(linguagem?.interpretacao).toMatch(/revisão humana/);
    expect(r.limitacoes.some((l) => l.includes("Qualidade de linguagem"))).toBe(true);
    // A camada técnica melhorou (falhou → passou), mas o veredito geral
    // nunca chega a "melhoria_comprovada" por si só (mesma versão =
    // instabilidade, por este teste) — o ponto deste teste é que a
    // linguagem NUNCA é o que derruba ou eleva o veredito geral, só a
    // regra de versão/estabilidade é que decide.
    expect(r.statusMelhoria).not.toBe("melhoria_comprovada");
    expect(r.evidencias).toContain("backend_deterministico: falhou → passou");
  });
});
