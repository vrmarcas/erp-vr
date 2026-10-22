/**
 * local_shadow_conversation_harness_firestore_emulator.test.ts — Fase 3.6F
 * (2026-10-21).
 *
 * Prova, contra o Firestore Emulator real, o ACHADO da auditoria desta
 * fase: o executor de 1 turno (Fase 3.5) nunca acumula histórico — e que
 * o ajuste (`runScriptedShadowConversation`) corrige isso de verdade
 * (turno 2 enxerga turno 1 via getRecentHomologMessages). Nenhuma
 * chamada à OpenAI — sempre `SequentialScriptedMockLlmClient`. Pula
 * automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[local_shadow_conversation_harness_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("local_shadow_conversation_harness — Firestore Emulator real (Fase 3.6F)", () => {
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

  test("ambiente resolve 'homologacao' de verdade neste processo", () => {
    const { resolveRuntimeEnvironment } = require("../environment_guard");
    expect(resolveRuntimeEnvironment()).toBe("homologacao");
  });

  test("ACHADO CONFIRMADO: o executor de 1 turno (runShadowTurn isolado, sem este harness) nunca vê histórico de uma chamada anterior", async () => {
    const { runShadowTurn } = require("../meta_brain_shadow_runner");
    const { CostGuardedLlmClient, DEFAULT_COST_GUARD_LIMITS, newCostGuardSessionState } = require("../meta_brain_cost_guard");
    const from = uniq("conv_sem_harness");
    const phoneNumberId = "local_harness_phone";

    function evt(text: string) {
      return {
        message: { kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId, wabaId: null, externalMessageId: uniq("wamid"), from, timestampMs: Date.now(), direction: "inbound", type: "text", text, mediaRef: null, contextMessageId: null, dedupeKey: uniq("dedupe"), raw: {} },
        conversationState: { modoAtendimento: "ia", resolvido: false },
      };
    }
    const client = new CostGuardedLlmClient({ providerName: "mock", chat: async () => ({ ok: true, text: "Qual o tamanho?", toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 }, model: "mock", latencyMs: 1, errorCode: null, errorMessage: null }) }, DEFAULT_COST_GUARD_LIMITS, newCostGuardSessionState());

    await runShadowTurn(client, "gpt-5-mini", evt("Quero uma caixa"));
    // Sem o harness novo, NADA persiste a resposta/a mensagem de forma que
    // o próximo runShadowTurn a enxergue (persistInboundHomolog/
    // persistOutboundHomolog nunca são chamados por runShadowTurn).
    const { getRecentHomologMessages } = require("../meta_conversation_adapter");
    const historico = await getRecentHomologMessages(phoneNumberId, from, 10);
    expect(historico).toEqual([]); // confirma o achado: nenhum histórico acumulado
  });

  test("AJUSTE: runScriptedShadowConversation acumula histórico de verdade — turno 2 enxerga turno 1 (mensagem do cliente E resposta da Valéria)", async () => {
    const { runScriptedShadowConversation, SequentialScriptedMockLlmClient } = require("../local_shadow_conversation_harness");
    const { CostGuardedLlmClient, DEFAULT_COST_GUARD_LIMITS, newCostGuardSessionState } = require("../meta_brain_cost_guard");
    const { getRecentHomologMessages } = require("../meta_conversation_adapter");

    const phoneNumberId = "local_harness_phone";
    const from = uniq("conv_com_harness");
    const client = new CostGuardedLlmClient(
      new SequentialScriptedMockLlmClient(["Qual o tamanho (largura x altura x profundidade) você precisa?", "Perfeito, 40x30x15. Para qual finalidade será usada?"]),
      DEFAULT_COST_GUARD_LIMITS,
      newCostGuardSessionState()
    );

    const report = await runScriptedShadowConversation({ client, model: "gpt-5-mini" }, phoneNumberId, from, ["Quero uma caixa de acrílico", "40x30x15cm"]);

    expect(report.turns.length).toBe(2);
    expect(report.turns[0].candidateText).toBe("Qual o tamanho (largura x altura x profundidade) você precisa?");
    expect(report.turns[1].candidateText).toBe("Perfeito, 40x30x15. Para qual finalidade será usada?");

    const historicoFinal = await getRecentHomologMessages(phoneNumberId, from, 10);
    // 2 inbound (cliente) + 2 outbound (Valéria) = 4 mensagens no histórico real.
    expect(historicoFinal.length).toBe(4);
    expect(historicoFinal.map((m: { text: string | null }) => m.text)).toEqual([
      "Quero uma caixa de acrílico",
      "Qual o tamanho (largura x altura x profundidade) você precisa?",
      "40x30x15cm",
      "Perfeito, 40x30x15. Para qual finalidade será usada?",
    ]);
  });

  test("conversa simulada NUNCA toca nenhuma coleção operacional real (atendimentos/clientes/orcamentos/vitre_orcamentos)", async () => {
    const { runScriptedShadowConversation, SequentialScriptedMockLlmClient } = require("../local_shadow_conversation_harness");
    const { CostGuardedLlmClient, DEFAULT_COST_GUARD_LIMITS, newCostGuardSessionState } = require("../meta_brain_cost_guard");
    const phoneNumberId = "local_harness_phone";
    const from = uniq("conv_isolamento");
    const client = new CostGuardedLlmClient(new SequentialScriptedMockLlmClient(["Qual o tamanho?"]), DEFAULT_COST_GUARD_LIMITS, newCostGuardSessionState());
    await runScriptedShadowConversation({ client, model: "gpt-5-mini" }, phoneNumberId, from, ["Quero uma caixa"]);

    for (const col of ["atendimentos", "clientes", "crm_leads", "orcamentos", "vitre_orcamentos"]) {
      const snaps = await admin.firestore().collection(col).where("from", "==", from).get().catch(() => ({ size: 0 }));
      expect((snaps as { size: number }).size).toBe(0);
    }
  });
});
