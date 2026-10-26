/**
 * regression_case_runner_qualification_gaps_progride.test.ts —
 * Implantação Controlada, Etapa 6G (2026-10-26).
 *
 * ACHADO REAL: o único caso de regressão real da categoria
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
   * ACHADO adicional, honesto (nunca escondido): a conversa REAL completa
   * também contém "20 x 30 cm" ANTES da mensagem avaliada
   * (contextoAnterior) — com a correção aplicada, essa mensagem ANTERIOR
   * já é reconhecida sozinha e já avança nextField de "larguraMm" para
   * "temArte" ANTES mesmo de chegar na mensagem avaliada. Como
   * `qualification_gaps_progride` mede "esta mensagem específica causou
   * progresso NOVO" (nunca "a conversa inteira eventualmente progride"),
   * o resultado para a conversa REAL completa é "falhou" — nextField
   * continua "temArte" em briefingAntes E briefingDepois, porque a
   * correção de medida ("35x40") não endereça o campo que realmente
   * ficou pendente (temArte). Isto é correto e esperado — nunca um
   * "falhou" por bug do mecanismo, e a camada de auditoria (seção 7 do
   * relatório) documenta essa limitação precisamente.
   */
  test("com o contexto REAL completo (que já contém '20x30cm' antes): o mecanismo nunca finge progresso que a mensagem avaliada não causou — reporta 'falhou' honestamente", () => {
    const verificacao = derivarQualificationGapsProgrideDeConversa("placa", CONTEXTO_ANTERIOR_REAL, MENSAGEM_REAL);
    expect(verificacao).not.toBeNull();
    expect(verificacao!.briefingAntes.dimensions?.larguraMm).toBe(200); // "20 x 30 cm" já reconhecida no "antes".
    expect(verificacao!.briefingDepois.dimensions?.larguraMm).toBe(350); // "35 x 40 cm" sobrescreve a medida no "depois".

    const caso = baseCaso({ verificacaoDeterministica: verificacao });
    const resultado = executarCasoDeRegressao(caso);
    const camada = resultado.camadas.find((c) => c.camada === "backend_deterministico");
    expect(camada!.status).toBe("falhou"); // nextField continua "temArte" nos dois estados — nenhum progresso NOVO nesta mensagem específica.
    expect(resultado.statusGeral).toBe("falhou");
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

  test("caso genuinamente sem nenhuma informação nova (nenhuma mensagem reconhecível em nenhuma versão) → falhou de verdade, nunca um falso positivo", () => {
    const contexto = "[customer] Oi\n[valeria] Pode me dar mais detalhes?";
    const mensagem = "Só isso mesmo, obrigado.";
    const verificacao = derivarQualificationGapsProgrideDeConversa("placa", contexto, mensagem);
    const caso = baseCaso({ contextoAnterior: contexto, mensagemQueMotivouResposta: mensagem, verificacaoDeterministica: verificacao });
    const resultado = executarCasoDeRegressao(caso);
    const camada = resultado.camadas.find((c) => c.camada === "backend_deterministico");
    expect(camada!.status).toBe("falhou"); // nextField continua "larguraMm" — nunca inventa progresso.
    expect(resultado.statusGeral).toBe("falhou");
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
