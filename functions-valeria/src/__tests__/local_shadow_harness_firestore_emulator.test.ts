/**
 * local_shadow_harness_firestore_emulator.test.ts — Fase 3.5B.
 *
 * Roda o cenário ÚNICO autorizado (seção 4 do pedido: "Olá! Gostaria de
 * fazer uma caixa de acrílico personalizada.") fim-a-fim contra o
 * Firestore Emulator REAL — com o cliente MOCK (nenhuma chamada real a
 * OpenAI nesta fase) — e confirma (seção 1/7.6 do pedido):
 *
 *  - Toda operação de banco deste turno aponta para o emulador (nunca
 *    produção/homologação real) — confirmado indiretamente: o teste roda
 *    só quando FIRESTORE_EMULATOR_HOST está setado, e nenhuma outra
 *    variável de projeto real é necessária para completar o turno.
 *  - O resultado é persistido e lido de volta na coleção isolada do modo
 *    sombra.
 *  - Nenhum dado comercial REAL é criado (catalog draft shadow nunca
 *    aparece em `valeria_catalog_drafts`).
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado
 * — nunca finge ter rodado contra o emulador quando só mocks estavam
 * disponíveis.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[local_shadow_harness_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("cenário único autorizado (Fase 3.5B) — Firestore Emulator real, cliente mock", () => {
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  test("FIRESTORE_EMULATOR_HOST está ativo e é o único destino de escrita deste teste (precondição obrigatória)", () => {
    expect(EMULATOR_HOST).toBeTruthy();
    expect(EMULATOR_HOST).toMatch(/^127\.0\.0\.1:|^localhost:/);
  });

  test("turno completo: saudação, pergunta de qualificação, resposta candidata persistida em modo sombra — zero efeito comercial real", async () => {
    const { buildLlmClientForLocalHarness, buildScenarioEvent, RECOMMENDED_MODEL, assertRealCallPreconditions } = require("../local_shadow_harness");
    const { runShadowTurn } = require("../meta_brain_shadow_runner");
    const { getShadowResult } = require("../meta_brain_shadow_store");
    const { loadCatalogDraft } = require("../catalog_draft");

    // Precondição exigida pela seção 1 do pedido, mesmo não fazendo uma chamada real aqui: nunca aceitar um fallback de Firestore real nesta rodada.
    const precondition = assertRealCallPreconditions({ model: RECOMMENDED_MODEL, requireEmulatorOnly: true });
    expect(precondition.ok).toBe(false); // sem credencial/flag nesta rodada — exatamente o esperado, nenhuma chamada real é sequer tentada

    const client = buildLlmClientForLocalHarness({ useRealProvider: false });
    const evt = buildScenarioEvent("caixa_acrilico");

    const { trace, shadowResultId } = await runShadowTurn(client, RECOMMENDED_MODEL, evt);

    expect(trace.stopReason).toBe("FINAL_TEXT");
    expect(trace.finalText).not.toBeNull();

    const persisted = await getShadowResult(shadowResultId);
    expect(persisted).not.toBeNull();
    expect(persisted.candidateText).toBe(trace.finalText);
    expect(persisted.review.status).toBe("PENDING"); // nunca aprovado/enviado sozinho

    // Nenhum dado comercial REAL foi criado para esta conversa sintética.
    const draftReal = await loadCatalogDraft(evt.message.from);
    expect(draftReal).toBeNull();
  });
});
