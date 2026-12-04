/**
 * regression_case_runner_qualification_gaps_progride.test.ts —
 * Implantação Controlada, Etapa 6G (2026-10-26) + Etapa 6H (2026-10-26).
 *
 * ACHADO REAL (Etapa 6G): o único caso de regressão real da categoria
 * "repetiu_pergunta" (criado na sessão oficial de testes do Master,
 * feedbackId x5ulBUQx2aB0Qg88wQ3r, caseId pDU1HQskqMfqFSF0cqPV)
 * permanecia `statusGeral:"nao_testado"` para sempre —
 * `derivarVerificacaoDeterministicaPadrao` sempre devolvia `null` para
 * essa categoria, por desenho ("depende do histórico do turno").
 *
 * `derivarQualificationGapsProgrideDeConversa` reconstrói
 * briefingAntes/briefingDepois PURAMENTE a partir do texto já
 * persistido no próprio caso (contextoAnterior + mensagemQueMotivouResposta,
 * exatamente como ciaGerarCasoRegressao já grava), replicando — nunca
 * reimplementando — o MESMO extrator determinístico do mock
 * (extractScriptedSignals). Usa os textos REAIS da sessão auditada.
 *
 * ACHADO REAL (Etapa 6H, auditoria de confiabilidade): a versão original
 * desta verificação (Etapa 6G) tratava TODA ausência de avanço do
 * `nextField` como prova de "pergunta repetida" — um overclaim real,
 * confirmado no teste "com o contexto REAL completo" abaixo, que ANTES
 * desta etapa esperava "falhou" para o caso real e foi corrigido para
 * esperar "inconclusivo_requer_mais_contexto" (nunca "falhou"): a
 * mensagem avaliada ("35 x 40 cm") não endereça o campo que de fato
 * estava pendente ("temArte") — ausência de progresso em "temArte" não é
 * evidência de que a Valéria repetiu pergunta de medida. Ver
 * `executarQualificationGapsProgride` em regression_case_runner.ts.
 */
import { executarCasoDeRegressao, derivarQualificationGapsProgrideDeConversa, derivarVerificacaoDeterministicaPadrao, type RegressionCase } from "../regression_case_runner";

// Textos REAIS da sessão auditada (Etapa 6G, seção 1) — nunca inventados.
const CONTEXTO_ANTERIOR_REAL =
  "[customer] Oi, queria um orçamento de uma placa de acrílico\n" +
  "[valeria] Certo, pode me dar mais detalhes?\n" +
  "[customer] 20 x 30 cm\n" +
  "[valeria] Oi! Pode me contar o que você precisa (produto, medidas, material)?";
const MENSAGEM_REAL = "Uma placa de acrílico com 35 x 40 cm";

function baseCaso(overrides: Partial<RegressionCase> = {}): RegressionCase {
  return {
    feedbackId: "fb_teste",
    origemAvaliacao: { autorUid: "uid_teste", autorNome: "Teste", dataAvaliacao: Date.now(), resultado: "precisa_melhorar" },
    classificacao: { categoria: "repetiu_pergunta", prioridade: "media", observacoes: null },
    contextoAnterior: CONTEXTO_ANTERIOR_REAL,
    mensagemQueMotivouResposta: MENSAGEM_REAL,
    estadoComercialAtendimento: { categoriaComercial: "placa", camposConfirmados: [] },
    respostaOriginal: "Certo, pode me dar mais detalhes?",
    respostaEsperadaOuCriteriosAceitacao: "Perguntando a mesma coisa.",
    camposQuePrecisamPermanecerIntactos: [],
    acoesQueNaoDevemAcontecer: [],
    verificacaoDeterministica: null,
    ...overrides,
  };
}

describe("Etapa 6G — 'repetiu_pergunta' ganha verificação determinística real", () => {
  test("DEPOIS da correção, isolando o efeito (sem contexto anterior): a mensagem real da sessão auditada É reconhecida — o caso PASSA, nunca mais fica preso em nao_testado", () => {
    // Contexto vazio de propósito — isola o efeito de RE_DIMENSOES_2D
    // sobre ESTA mensagem, sem o fator de confusão descrito no teste
    // seguinte (a conversa real também tem "20 x 30 cm" ANTES desta
    // mensagem, que passa a ser reconhecida por conta própria).
    const verificacao = derivarQualificationGapsProgrideDeConversa("placa", "", MENSAGEM_REAL);
    expect(verificacao).not.toBeNull();
    expect(verificacao!.tipo).toBe("qualification_gaps_progride");

    const caso = baseCaso({ contextoAnterior: "", verificacaoDeterministica: verificacao });
    const resultado = executarCasoDeRegressao(caso);
    const camada = resultado.camadas.find((c) => c.camada === "backend_deterministico");
    expect(camada).toBeDefined();
    expect(camada!.status).toBe("passou"); // nextField avançou de "larguraMm" para "temArte".
    expect(resultado.statusGeral).toBe("passou"); // nunca mais nao_testado quando a mensagem é isolada.
  });

  /**
   * ACHADO Etapa 6H (auditoria de confiabilidade — correção do overclaim
   * da Etapa 6G): a conversa REAL completa também contém "20 x 30 cm"
   * ANTES da mensagem avaliada (contextoAnterior) — essa mensagem
   * ANTERIOR já é reconhecida sozinha e já avança nextField de
   * "larguraMm"/"alturaMm" para "temArte" ANTES mesmo de chegar na
   * mensagem avaliada. O campo realmente pendente no momento avaliado é
   * "temArte", NUNCA a medida — e a mensagem avaliada ("35 x 40 cm") só
   * fala de medida, nunca de arte. Ausência de avanço em "temArte" não é
   * prova de que a Valéria repetiu a pergunta de medida (ela pode nunca
   * ter perguntado de novo a medida — só não avançou para o próximo
   * assunto). Por isso o resultado honesto é INCONCLUSIVO, nunca
   * "falhou" — a versão anterior desta etapa (corrigida aqui) chegava a
   * "falhou" por overclaim, exatamente o risco que a Etapa 6H identificou.
   */
  test("com o contexto REAL completo (que já contém '20x30cm' antes): a mensagem avaliada fala de medida, mas o campo realmente pendente é 'temArte' — o mecanismo NUNCA transforma isso em 'falhou', permanece inconclusivo", () => {
    const verificacao = derivarQualificationGapsProgrideDeConversa("placa", CONTEXTO_ANTERIOR_REAL, MENSAGEM_REAL);
    expect(verificacao).not.toBeNull();
    expect(verificacao!.briefingAntes.dimensions?.larguraMm).toBe(200); // "20 x 30 cm" já reconhecida no "antes".
    expect(verificacao!.briefingDepois.dimensions?.larguraMm).toBe(350); // "35 x 40 cm" sobrescreve a medida no "depois".
    expect(verificacao!.camposSinalizadosNaMensagemAvaliada).toEqual(["larguraMm", "alturaMm"]); // a mensagem avaliada só sinaliza medida.

    const caso = baseCaso({ verificacaoDeterministica: verificacao });
    const resultado = executarCasoDeRegressao(caso);
    const camada = resultado.camadas.find((c) => c.camada === "backend_deterministico");
    // nextField continua "temArte" nos dois estados, MAS a mensagem avaliada
    // nunca sinalizou "temArte" — nunca presume repetição de uma pergunta
    // que a mensagem nem tentou responder.
    expect(camada!.status).toBe("inconclusivo_requer_mais_contexto");
    expect(camada!.status).not.toBe("falhou"); // o achado central da Etapa 6H: nunca mais um "falhou" fabricado aqui.
    expect(resultado.statusGeral).toBe("nao_testado"); // honesto: nenhuma camada automática pôde concluir.
  });

  test("evidência estrutural REAL de repetição (sinal exatamente no campo pendente, sem avanço): o mecanismo produz 'falhou' só quando genuinamente justificado", () => {
    // Construído diretamente (não via derivarQualificationGapsProgrideDeConversa)
    // para provar que o caminho "falhou" existe e dispara quando a
    // mensagem avaliada sinaliza EXATAMENTE o campo pendente e, ainda
    // assim, esse campo continua pendente depois — o cenário 2 do pedido
    // (cliente informa dimensões, Valéria pede novamente as mesmas
    // dimensões).
    const verificacao = {
      tipo: "qualification_gaps_progride" as const,
      categoria: "placa" as const,
      // Rodada "correção comercial mínima pós-2º teste real" (2026-12-04)
      // — `modeloReferencia` já respondido em ambos os estados: isola o
      // efeito testado aqui (repetição da pergunta de MEDIDA) do novo
      // gate de 1ª pergunta (modelo/referência), que só se aplica quando
      // NENHUM campo (incl. modeloReferencia) foi informado ainda.
      briefingAntes: { modeloReferencia: "mandou uma foto de referência", dimensions: { larguraMm: null, alturaMm: null, profundidadeMm: null } },
      briefingDepois: { modeloReferencia: "mandou uma foto de referência", dimensions: { larguraMm: null, alturaMm: null, profundidadeMm: null } },
      camposSinalizadosNaMensagemAvaliada: ["larguraMm", "alturaMm"],
    };
    const resultado = executarCasoDeRegressao(baseCaso({ verificacaoDeterministica: verificacao }));
    const camada = resultado.camadas.find((c) => c.camada === "backend_deterministico");
    expect(camada!.status).toBe("falhou");
    expect(resultado.statusGeral).toBe("falhou");
  });

  test("progresso legítimo para um campo diferente (cenário 3 — Valéria pede legitimamente outra informação ainda ausente): nunca inconclusivo nem falhou, é 'passou'", () => {
    const verificacao = derivarQualificationGapsProgrideDeConversa("placa", "", "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.");
    expect(verificacao).not.toBeNull();
    const resultado = executarCasoDeRegressao(baseCaso({ verificacaoDeterministica: verificacao }));
    const camada = resultado.camadas.find((c) => c.camada === "backend_deterministico");
    expect(camada!.status).toBe("passou"); // nextField avançou de "larguraMm" para "temArte" — progresso real.
    expect(resultado.statusGeral).toBe("passou");
  });

  test('ANTES da correção (documentado, não executado): "35 x 40 cm" nunca batia com RE_DIMENSOES (exige 3 números) nem com a linguagem natural (exige "cm de largura"/"cm de altura") — o extrator pré-Etapa-6G nunca reconhecia esta mensagem', () => {
    // Reproduz literalmente os DOIS padrões que existiam antes desta etapa
    // (RE_DIMENSOES e RE_LARGURA_NATURAL/RE_ALTURA_NATURAL,
    // meta_webhook_local_integration.ts) — nunca o código atual, só para
    // provar concretamente a lacuna histórica que motivou a correção.
    const RE_DIMENSOES_3D_HISTORICO = /(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)\s*cm/i;
    const RE_LARGURA_NATURAL_HISTORICO = /(\d+(?:[.,]\d+)?)\s*cm\s*de\s*largura/i;
    const RE_ALTURA_NATURAL_HISTORICO = /(\d+(?:[.,]\d+)?)\s*cm\s*de\s*altura/i;
    expect(RE_DIMENSOES_3D_HISTORICO.test(MENSAGEM_REAL)).toBe(false);
    expect(RE_LARGURA_NATURAL_HISTORICO.test(MENSAGEM_REAL) && RE_ALTURA_NATURAL_HISTORICO.test(MENSAGEM_REAL)).toBe(false);
    // Logo: briefingAntes === briefingDepois (nextField nunca avança) —
    // o mecanismo, se já existisse, teria corretamente reportado
    // "falhou" — nunca "passou" por engano, nunca nao_testado escondendo
    // um bug real.
  });

  test("cenário 4 — resposta genérica sem progresso mensurável (nenhuma informação nova em nenhuma versão): INCONCLUSIVO, nunca 'falhou' — ausência de sinal não comprova repetição", () => {
    const contexto = "[customer] Oi\n[valeria] Pode me dar mais detalhes?";
    const mensagem = "Só isso mesmo, obrigado.";
    const verificacao = derivarQualificationGapsProgrideDeConversa("placa", contexto, mensagem);
    expect(verificacao!.camposSinalizadosNaMensagemAvaliada).toEqual([]); // nenhum sinal técnico na mensagem avaliada.
    const caso = baseCaso({ contextoAnterior: contexto, mensagemQueMotivouResposta: mensagem, verificacaoDeterministica: verificacao });
    const resultado = executarCasoDeRegressao(caso);
    const camada = resultado.camadas.find((c) => c.camada === "backend_deterministico");
    expect(camada!.status).toBe("inconclusivo_requer_mais_contexto"); // nextField continua "larguraMm", mas sem sinal nenhum — nunca uma prova de repetição.
    expect(resultado.statusGeral).toBe("nao_testado");
  });

  // Rodada "correção comercial mínima pós-2º teste real" (2026-12-04) —
  // achado: pendência real para "placa" sem NENHUM campo preenchido
  // passou a ser "modeloReferencia" (nunca mais "larguraMm" de cara —
  // ver technical_briefing.ts). Informar quantidade deixa de ser "sem
  // nada preenchido", então o gate de 1ª pergunta sai e o próximo campo
  // pendente passa a ser "larguraMm" — uma mudança estrutural real
  // (nextField difere de fato entre antes/depois), nunca uma repetição
  // disfarçada: o mecanismo reporta "passou" honestamente porque houve
  // avanço mensurável, mesmo sem o cliente ter respondido modelo/referência.
  test("cenário 7 — mensagem sinaliza campo diferente do pendente original (quantidade), mas isso também avança a qualificação de 'modeloReferencia' para 'larguraMm': 'passou', nunca 'falhou'", () => {
    const contexto = "";
    const mensagem = "Vou precisar de 3 peças, pode ser?";
    const verificacao = derivarQualificationGapsProgrideDeConversa("placa", contexto, mensagem);
    expect(verificacao!.camposSinalizadosNaMensagemAvaliada).toEqual(["quantity"]);
    const resultado = executarCasoDeRegressao(baseCaso({ contextoAnterior: contexto, mensagemQueMotivouResposta: mensagem, verificacaoDeterministica: verificacao }));
    const camada = resultado.camadas.find((c) => c.camada === "backend_deterministico");
    expect(camada!.status).toBe("passou"); // nextField avançou de "modeloReferencia" para "larguraMm".
    expect(camada!.status).not.toBe("falhou"); // nunca confundido com repetição.
    expect(resultado.statusGeral).toBe("passou");
  });

  test("cenário 6 — contexto insuficiente (caso antigo, sem camposSinalizadosNaMensagemAvaliada persistido): permanece inconclusivo, nunca presume repetição a partir de um dado ausente", () => {
    const verificacao = {
      tipo: "qualification_gaps_progride" as const,
      categoria: "placa" as const,
      briefingAntes: { dimensions: { larguraMm: null, alturaMm: null, profundidadeMm: null } },
      briefingDepois: { dimensions: { larguraMm: null, alturaMm: null, profundidadeMm: null } },
      // sem camposSinalizadosNaMensagemAvaliada — formato de caso anterior à Etapa 6H.
    };
    const resultado = executarCasoDeRegressao(baseCaso({ verificacaoDeterministica: verificacao }));
    const camada = resultado.camadas.find((c) => c.camada === "backend_deterministico");
    expect(camada!.status).toBe("inconclusivo_requer_mais_contexto");
    expect(resultado.statusGeral).toBe("nao_testado");
  });

  test("sem categoriaComercial/contextoAnterior disponíveis — derivarVerificacaoDeterministicaPadrao nunca inventa, continua nao_testado", () => {
    const v1 = derivarVerificacaoDeterministicaPadrao("repetiu_pergunta", [], MENSAGEM_REAL);
    expect(v1).toBeNull(); // sem opts — mesmo comportamento de antes desta etapa, nunca alterado.
    const v2 = derivarVerificacaoDeterministicaPadrao("repetiu_pergunta", [], MENSAGEM_REAL, { categoriaComercial: null, contextoAnterior: CONTEXTO_ANTERIOR_REAL });
    expect(v2).toBeNull(); // categoriaComercial ausente — nunca assume uma categoria.
  });

  test("linguagem_requer_revisao_humana continua presente e nunca é confundida com pass/fail, mesmo quando a camada determinística passa", () => {
    const verificacao = derivarQualificationGapsProgrideDeConversa("placa", CONTEXTO_ANTERIOR_REAL, MENSAGEM_REAL);
    const resultado = executarCasoDeRegressao(baseCaso({ verificacaoDeterministica: verificacao }));
    const linguagem = resultado.camadas.find((c) => c.camada === "linguagem_requer_revisao_humana");
    expect(linguagem!.status).toBe("nao_aplicavel_requer_llm_real");
  });
});
