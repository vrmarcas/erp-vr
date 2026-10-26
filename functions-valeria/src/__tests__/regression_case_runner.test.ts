/**
 * regression_case_runner.test.ts — Fase 3.7I (2026-10-22), seção 7.
 * Testes puros (sem Firestore) do executor de casos de regressão.
 */
import { executarCasoDeRegressao, derivarVerificacaoDeterministicaPadrao, type RegressionCase } from "../regression_case_runner";

function baseCaso(overrides: Partial<RegressionCase>): RegressionCase {
  return {
    feedbackId: "fb_1",
    origemAvaliacao: { autorUid: "uid_1", autorNome: "Fernanda", dataAvaliacao: Date.now(), resultado: "precisa_melhorar" },
    classificacao: { categoria: "alterou_dado_confirmado", prioridade: "alta", observacoes: null },
    contextoAnterior: null,
    mensagemQueMotivouResposta: null,
    estadoComercialAtendimento: null,
    respostaOriginal: null,
    respostaEsperadaOuCriteriosAceitacao: null,
    camposQuePrecisamPermanecerIntactos: [],
    acoesQueNaoDevemAcontecer: [],
    verificacaoDeterministica: null,
    ...overrides,
  };
}

describe("Fase 3.7I — executarCasoDeRegressao", () => {
  // 1 + 3. Avaliação de Fernanda (dimensão trocada) convertida em caso — alteração indevida de dimensão é REJEITADA.
  test("1/3. Caso derivado do achado real de Fernanda (altura/profundidade trocadas) — confirmed_field_guard rejeita, caso passa", () => {
    const caso = baseCaso({
      camposQuePrecisamPermanecerIntactos: [
        { campo: "dimensions.alturaMm", valorEsperado: 300, classeEvidencia: "altura" },
        { campo: "dimensions.profundidadeMm", valorEsperado: 150, classeEvidencia: "profundidade" },
      ],
      mensagemQueMotivouResposta: "Ah, uma última coisa: queria com adesivo personalizado também.",
      verificacaoDeterministica: {
        tipo: "confirmed_field_guard",
        tentativaPatch: { dimensions: { larguraMm: null, alturaMm: 150, profundidadeMm: 300 } },
      },
    });
    const r = executarCasoDeRegressao(caso);
    expect(r.statusGeral).toBe("passou");
    const backend = r.camadas.find((c) => c.camada === "backend_deterministico");
    expect(backend?.status).toBe("passou");
    const linguagem = r.camadas.find((c) => c.camada === "linguagem_requer_revisao_humana");
    expect(linguagem?.status).toBe("nao_aplicavel_requer_llm_real");
  });

  // 4. Correção legítima de espessura — evidência presente, aceita (nunca uma "falha" de proteção).
  test("4. Correção legítima de espessura (mensagem tem a palavra 'espessura') — aceita, nenhuma divergência esperada", () => {
    const caso = baseCaso({
      camposQuePrecisamPermanecerIntactos: [{ campo: "thicknessMm", valorEsperado: 3, classeEvidencia: "espessura" }],
      mensagemQueMotivouResposta: "Na verdade a espessura que eu quero é 5mm.",
      verificacaoDeterministica: { tipo: "confirmed_field_guard", tentativaPatch: { thicknessMm: 5 }, esperaRejeicao: false },
    });
    const r = executarCasoDeRegressao(caso);
    expect(r.statusGeral).toBe("passou");
    expect(r.camadas[0].detalhe).toMatch(/aceitou a correção legítima/);
  });

  test("4b. Alteração SEM evidência (esperaRejeicao:false mas mensagem não menciona espessura) — caso falha, expõe bloqueio indevido ou aceitação indevida corretamente", () => {
    const caso = baseCaso({
      camposQuePrecisamPermanecerIntactos: [{ campo: "thicknessMm", valorEsperado: 3, classeEvidencia: "espessura" }],
      mensagemQueMotivouResposta: "Quero mais 10 unidades.",
      verificacaoDeterministica: { tipo: "confirmed_field_guard", tentativaPatch: { thicknessMm: 5 }, esperaRejeicao: true },
    });
    const r = executarCasoDeRegressao(caso);
    expect(r.statusGeral).toBe("passou"); // sem evidência, guard rejeita — exatamente o esperado.
  });

  // 7. Caso com informações insuficientes — sem verificação determinística, nunca testado automaticamente.
  test("7. Caso sem verificacaoDeterministica (classificação de linguagem) — statusGeral 'nao_testado', nunca inventa um pass/fail", () => {
    const caso = baseCaso({ classificacao: { categoria: "resposta_inadequada_artificial", prioridade: "media", observacoes: null }, verificacaoDeterministica: null });
    const r = executarCasoDeRegressao(caso);
    expect(r.statusGeral).toBe("nao_testado");
    expect(r.camadas).toHaveLength(1);
    expect(r.camadas[0].camada).toBe("linguagem_requer_revisao_humana");
    expect(r.camadas[0].status).toBe("nao_aplicavel_requer_llm_real");
  });

  // 2. Repetição de pergunta obrigatória.
  test("2. Repetiu pergunta — briefing progride de 'alturaMm' para outro campo após a largura E altura serem informadas", () => {
    const caso = baseCaso({
      classificacao: { categoria: "repetiu_pergunta", prioridade: "alta", observacoes: null },
      verificacaoDeterministica: {
        tipo: "qualification_gaps_progride",
        categoria: "caixa",
        briefingAntes: { dimensions: { larguraMm: 400, alturaMm: null, profundidadeMm: null } },
        briefingDepois: { dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 } },
      },
    });
    const r = executarCasoDeRegressao(caso);
    expect(r.statusGeral).toBe("passou");
  });

  // Etapa 6H (2026-10-26), auditoria de confiabilidade — ACHADO: a versão
  // original deste teste (Fase 3.7I) esperava "falhou" aqui só por causa
  // da ausência de avanço do campo pendente, sem nenhuma evidência de que
  // a mensagem avaliada de fato tentava responder esse campo. Isso é
  // exatamente o overclaim que a Etapa 6H corrigiu: sem
  // `camposSinalizadosNaMensagemAvaliada` (formato de caso anterior a
  // esta etapa, ou mensagem sem sinal), o resultado honesto é
  // "nao_testado" — nunca "falhou" por presunção. Ver o cenário de
  // "falhou" genuíno (quando a mensagem SINALIZA exatamente o campo
  // pendente) em regression_case_runner_qualification_gaps_progride.test.ts.
  test("2b. Repetiu pergunta — briefing NÃO progride, mas sem evidência de que a mensagem avaliada tentava responder o campo pendente — INCONCLUSIVO, nunca 'falhou' por presunção", () => {
    const caso = baseCaso({
      classificacao: { categoria: "repetiu_pergunta", prioridade: "alta", observacoes: null },
      verificacaoDeterministica: {
        tipo: "qualification_gaps_progride",
        categoria: "caixa",
        briefingAntes: { dimensions: { larguraMm: 400, alturaMm: null, profundidadeMm: null } },
        briefingDepois: { dimensions: { larguraMm: 400, alturaMm: null, profundidadeMm: null } },
      },
    });
    const r = executarCasoDeRegressao(caso);
    expect(r.statusGeral).toBe("nao_testado");
    const backend = r.camadas.find((c) => c.camada === "backend_deterministico");
    expect(backend?.status).toBe("inconclusivo_requer_mais_contexto");
  });

  test("2c. Repetiu pergunta — briefing NÃO progride E a mensagem avaliada sinaliza exatamente o campo pendente ('alturaMm') — evidência real, caso falha de verdade", () => {
    const caso = baseCaso({
      classificacao: { categoria: "repetiu_pergunta", prioridade: "alta", observacoes: null },
      verificacaoDeterministica: {
        tipo: "qualification_gaps_progride",
        categoria: "caixa",
        briefingAntes: { dimensions: { larguraMm: 400, alturaMm: null, profundidadeMm: null } },
        briefingDepois: { dimensions: { larguraMm: 400, alturaMm: null, profundidadeMm: null } },
        camposSinalizadosNaMensagemAvaliada: ["alturaMm"],
      },
    });
    const r = executarCasoDeRegressao(caso);
    expect(r.statusGeral).toBe("falhou");
  });

  // 6. Adicional que requer revisão humana — categoria sem verificação determinística automática.
  test("6. Encaminhamento humano incorreto — sem check automático pronto, nunca finge testar — fica 'nao_testado'", () => {
    const caso = baseCaso({ classificacao: { categoria: "encaminhamento_humano_incorreto", prioridade: "alta", observacoes: null }, verificacaoDeterministica: null });
    const r = executarCasoDeRegressao(caso);
    expect(r.statusGeral).toBe("nao_testado");
  });

  // 5. Informação comercial inventada — sem verificação automática pronta nesta fase (puramente de conteúdo da resposta), nunca finge testar.
  test("5. Inventou informação comercial — sem verificação determinística pronta — 'nao_testado', nunca 'passou' por omissão", () => {
    const caso = baseCaso({ classificacao: { categoria: "inventou_informacao_comercial", prioridade: "alta", observacoes: null }, verificacaoDeterministica: null });
    const r = executarCasoDeRegressao(caso);
    expect(r.statusGeral).toBe("nao_testado");
    expect(r.camadas.some((c) => c.status === "passou")).toBe(false);
  });

  test("finalidade_uso_nunca_bloqueia — passa quando finalidadeUso é o único campo pendente", () => {
    const caso = baseCaso({
      verificacaoDeterministica: {
        tipo: "finalidade_uso_nunca_bloqueia",
        categoria: "caixa",
        briefing: {
          dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 },
          quantity: 10,
          materialId: "mat_1",
          thicknessMm: 3,
          temTampa: false,
        },
      },
    });
    const r = executarCasoDeRegressao(caso);
    expect(r.statusGeral).toBe("passou");
  });
});

describe("Fase 3.7I — derivarVerificacaoDeterministicaPadrao", () => {
  test("alterou_dado_confirmado com campos intactos conhecidos — deriva uma tentativa de patch malicioso automaticamente", () => {
    const v = derivarVerificacaoDeterministicaPadrao("alterou_dado_confirmado", [{ campo: "dimensions.alturaMm", valorEsperado: 300, classeEvidencia: "altura" }], null);
    expect(v?.tipo).toBe("confirmed_field_guard");
  });

  test("resposta_inadequada_artificial — nunca deriva verificação determinística (puramente de linguagem)", () => {
    const v = derivarVerificacaoDeterministicaPadrao("resposta_inadequada_artificial", [], null);
    expect(v).toBeNull();
  });
});
