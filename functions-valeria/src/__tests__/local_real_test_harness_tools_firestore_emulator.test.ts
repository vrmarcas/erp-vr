/**
 * local_real_test_harness_tools_firestore_emulator.test.ts — Fase 3.6H.1
 * (2026-10-22).
 *
 * Regressão do achado real do Piloto 01 (executado com OpenAI real):
 * `suggestAskName` saiu `false` mesmo sem nenhuma fonte de nome e sem
 * `jaPerguntado` — porque o harness do piloto roda via
 * `executeToolInShadowMode`, cujas dependências de identidade/nome são
 * stubs fixos (`describeAtendimentoIdentityForShadow`/
 * `describeNameSignalForShadow`), por design (nunca tocam estado real em
 * modo sombra de PRODUÇÃO). `executeToolForRealTestHarness`
 * (local_real_test_harness_tools.ts) é a correção: mesmo contrato, MESMA
 * simulação de efeito comercial, mas identidade/nome REAIS — seguro aqui
 * porque o harness já exige Firestore Emulator (nunca produção).
 *
 * Prova, contra o Firestore Emulator real:
 *  1. Identificação por nome funciona de verdade (suggestAskName:true na
 *     primeira chamada sem fonte, nome espontâneo reconhecido).
 *  2. Efeito comercial continua simulado (`simulated:true`, nenhum
 *     rascunho/handoff real criado).
 *  3. `executeToolInShadowMode` (usado por QUALQUER OUTRO caminho,
 *     inclusive o padrão de `runScriptedShadowConversation`) continua
 *     IDÊNTICO — nunca alterado por este fix.
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST2 = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL2 = !!EMULATOR_HOST2;
const desc = RUN_REAL2 ? describe : describe.skip;

if (!RUN_REAL2) {
  // eslint-disable-next-line no-console
  console.warn("[local_real_test_harness_tools_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

desc("executeToolForRealTestHarness — identidade/nome reais, efeito comercial simulado (Fase 3.6H.1)", () => {
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) {
      admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    }
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function ctxFor(from: string) {
    const phoneNumberId = "pilot_harness_test";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId: "org_teste", phoneNumberId, from, profileName: null as string | null };
  }

  test("1. suggestAskName é REAL (true na primeira chamada sem nenhuma fonte de nome) — nunca mais o stub fixo (false)", async () => {
    const { executeToolForRealTestHarness } = require("../local_real_test_harness_tools");
    const context = ctxFor(uniq("conv_harness_sem_nome"));
    const result = await executeToolForRealTestHarness("atualizar_qualificacao", { categoria: "caixa", customerExplicitlyRequestsCustom: false }, context);
    expect(result.ok).toBe(true);
    const data = result.data as { nameIdentification: { origem: string; firstName: string | null; jaPerguntado: boolean }; suggestAskName: boolean };
    expect(data.nameIdentification.origem).toBe("NAO_IDENTIFICADO");
    expect(data.nameIdentification.jaPerguntado).toBe(false);
    expect(data.suggestAskName).toBe(true); // ANTES do fix: sempre false (stub), independente do estado real
  });

  test("2. nome dito espontaneamente pelo cliente é reconhecido de verdade (CLIENTE_CONVERSA, informadoEspontaneamente:true)", async () => {
    const { executeToolForRealTestHarness } = require("../local_real_test_harness_tools");
    const context = ctxFor(uniq("conv_harness_espontaneo"));
    const result = await executeToolForRealTestHarness("atualizar_qualificacao", { categoria: "caixa", clientStatedFirstName: "Isabella" }, context);
    const data = result.data as { nameIdentification: { origem: string; firstName: string | null; informadoEspontaneamente: boolean } };
    expect(data.nameIdentification.origem).toBe("CLIENTE_CONVERSA");
    expect(data.nameIdentification.firstName).toBe("Isabella");
    expect(data.nameIdentification.informadoEspontaneamente).toBe(true);
  });

  test("3. mesmo com identidade/nome reais, o efeito comercial continua SIMULADO — nenhum rascunho/handoff real criado", async () => {
    const { executeToolForRealTestHarness } = require("../local_real_test_harness_tools");
    const context = ctxFor(uniq("conv_harness_comercial"));
    const result = await executeToolForRealTestHarness(
      "atualizar_qualificacao",
      { categoria: "caixa", customerExplicitlyRequestsCustom: true, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, quantity: 2 },
      context
    );
    expect(result.ok).toBe(true);
    expect(result.simulated).toBe(true); // efeito comercial — nunca muda
    for (const col of ["vitre_orcamentos", "orcamentos"]) {
      const snaps = await admin
        .firestore()
        .collection(col)
        .where("conversationId", "==", context.conversationId)
        .get()
        .catch(() => ({ size: 0 }));
      expect(snaps.size).toBe(0);
    }
  });

  test("4. a identidade/nome REAIS ficam só na coleção atendimentos do Emulator (nunca em clientes/crm_leads)", async () => {
    const { executeToolForRealTestHarness } = require("../local_real_test_harness_tools");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const context = ctxFor(uniq("conv_harness_atendimento"));
    await executeToolForRealTestHarness("atualizar_qualificacao", { categoria: "caixa", clientStatedFirstName: "Marcos" }, context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const atdDoc = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atdDoc.exists).toBe(true);
    expect(atdDoc.data()?.nome).toBe("Marcos");
    for (const col of ["clientes", "crm_leads"]) {
      const snaps = await admin.firestore().collection(col).where("telefone", "==", context.from).get().catch(() => ({ size: 0 }));
      expect(snaps.size).toBe(0);
    }
  });

  test("5. executeToolInShadowMode (usado por todo o resto do sistema) continua IDÊNTICO — nunca sugere nome, nunca toca atendimentos", async () => {
    const { executeToolInShadowMode } = require("../meta_brain_shadow_tools");
    const context = ctxFor(uniq("conv_shadow_mode_inalterado"));
    const result = await executeToolInShadowMode("atualizar_qualificacao", { categoria: "caixa" }, context);
    const data = result.data as { nameIdentification: { origem: string }; suggestAskName: boolean };
    expect(data.nameIdentification.origem).toBe("NAO_IDENTIFICADO");
    expect(data.suggestAskName).toBe(false); // comportamento de produção preservado — nunca alterado por este fix
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const atdDoc = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atdDoc.exists).toBe(false); // modo sombra de produção nunca cria o atendimento real
  });
});
