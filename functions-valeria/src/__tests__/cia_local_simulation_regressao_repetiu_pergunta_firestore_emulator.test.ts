/**
 * cia_local_simulation_regressao_repetiu_pergunta_firestore_emulator.test.ts
 * — Implantação Controlada, Etapa 6G (2026-10-26) + Etapa 6H (2026-10-26).
 *
 * Prova ponta a ponta, via `ciaExecutarCasoRegressaoLocal` (o mesmo
 * caminho que a Biblioteca de Regressões da Central 2.0 usa), que o caso
 * REAL de "repetiu_pergunta" (semeado aqui com EXATAMENTE a mesma forma
 * do documento real em erp-vrmarcas-cia-interna, incluindo
 * verificacaoDeterministica:null) passa a ter uma camada determinística
 * REAL e EXPLICADA — a re-derivação em
 * cia_local_simulation.ts::toRegressionCaseLocal usa
 * contextoAnterior/estadoComercialAtendimento (ambos já presentes no
 * documento real, nunca um campo novo) para montar uma verificação
 * qualification_gaps_progride de verdade.
 *
 * ACHADO Etapa 6H: a primeira versão (Etapa 6G) deste teste esperava
 * `statusGeral:"falhou"` — um overclaim, porque a mensagem avaliada
 * ("35 x 40 cm") só fala de medida, e o campo realmente pendente no caso
 * real é "temArte" (a medida já tinha progredido num turno anterior).
 * A auditoria de confiabilidade (Etapa 6H) corrigiu a semântica: o
 * resultado honesto é `statusGeral:"nao_testado"`, mas agora com uma
 * camada "backend_deterministico" presente e com `detalhe` explicando
 * precisamente por que a verificação é inconclusiva — nunca mais o
 * silêncio total (`verificacaoDeterministica: null`) de antes da Etapa 6G,
 * e nunca um "falhou" fabricado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[cia_local_simulation_regressao_repetiu_pergunta_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Etapa 6G — caso real 'repetiu_pergunta' deixa de ficar preso em nao_testado", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  test("caso semeado com a FORMA EXATA do documento real (produção de homologação) passa a produzir statusGeral real, nunca mais nao_testado por falta de verificação", async () => {
    const caseId = uniq("caso_6g_real_shape");
    // Forma e TEXTOS idênticos ao documento real auditado (Etapa 6G,
    // seção 1) — nunca inventados, nunca alterados.
    await admin.firestore().collection("valeria_regression_case").doc(caseId).set({
      id: caseId,
      feedbackId: "fb_6g_teste",
      atendimentoId: "atd_6g_teste",
      origemAvaliacao: { autorUid: "uid_teste", autorNome: "Teste 6G", dataAvaliacao: Date.now(), resultado: "precisa_melhorar" },
      classificacao: { categoria: "repetiu_pergunta", prioridade: "media", observacoes: null },
      contextoAnterior:
        "[customer] Oi, queria um orçamento de uma placa de acrílico\n" +
        "[valeria] Certo, pode me dar mais detalhes?\n" +
        "[customer] 20 x 30 cm\n" +
        "[valeria] Oi! Pode me contar o que você precisa (produto, medidas, material)?",
      mensagemQueMotivouResposta: "Uma placa de acrílico com 35 x 40 cm",
      estadoComercialAtendimento: { categoriaComercial: "placa", camposConfirmados: ["profundidadeMm"] },
      respostaOriginal: "Certo, pode me dar mais detalhes?",
      respostaEsperadaOuCriteriosAceitacao: "Perguntando a mesma coisa.",
      camposQuePrecisamPermanecerIntactos: [],
      acoesQueNaoDevemAcontecer: ["Perguntar novamente uma informação que o cliente já forneceu nesta conversa."],
      verificacaoDeterministica: null, // EXATAMENTE como o documento real — nunca pré-preenchido aqui.
      status: "nao_testado",
      motivoFalha: null,
      createdAt: Date.now(),
      createdByUid: "uid_teste",
      historicoExecucoes: [],
    });

    const { ciaExecutarCasoRegressaoLocal } = require("../cia_local_simulation");
    const callerFor = (uid: string, role: string) => ({ auth: { uid, token: { role } } });
    await admin.firestore().collection("erp_vr_usuarios").doc("uid_teste_master").set({ uid: "uid_teste_master", nome: "Master 6G", funcao: "master", ativo: 1 });

    const r = (await ciaExecutarCasoRegressaoLocal.run({ requestId: uniq("req"), caseId }, callerFor("uid_teste_master", "master"))) as {
      ok: boolean;
      resultado: { statusGeral: string; camadas: Array<{ camada: string; status: string }> };
    };
    expect(r.ok).toBe(true);
    // ACHADO Etapa 6H (ver teste dedicado em
    // regression_case_runner_qualification_gaps_progride.test.ts): a
    // conversa REAL completa já tem "20x30cm" antes da mensagem avaliada
    // — o campo realmente pendente é "temArte", nunca a medida. A
    // mensagem avaliada ("35x40cm") não endereça "temArte", então
    // ausência de avanço aí não comprova repetição. statusGeral honesto:
    // "nao_testado" (nenhuma camada automática concluiu), mas a camada
    // determinística agora EXISTE e EXPLICA o motivo — nunca mais um
    // `verificacaoDeterministica: null` silencioso, e nunca um "falhou"
    // fabricado.
    expect(r.resultado.statusGeral).toBe("nao_testado");
    const camada = r.resultado.camadas.find((c) => c.camada === "backend_deterministico");
    expect(camada).toBeDefined(); // camada determinística agora É avaliada de verdade.
    expect(camada!.status).toBe("inconclusivo_requer_mais_contexto");
    expect(camada!.detalhe).toMatch(/temArte/); // explica precisamente qual é o campo pendente real.

    const persistido = (await admin.firestore().collection("valeria_regression_case").doc(caseId).get()).data();
    expect(persistido?.historicoExecucoes).toHaveLength(1); // histórico persistido, nunca sobrescrito.
    expect(persistido?.status).toBe("nao_testado");
  });
});
