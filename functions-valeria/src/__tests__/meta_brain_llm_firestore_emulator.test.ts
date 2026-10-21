/**
 * meta_brain_llm_firestore_emulator.test.ts — Fase 3.2.
 *
 * Prova, contra o Firestore Emulator REAL (não mock), que duas mensagens
 * quase simultâneas na MESMA conversa nunca disparam duas chamadas de IA
 * concorrentes (cenário 22) — usa o lock real (`acquireBrainTurnLock`) e
 * o histórico real (`getRecentHomologMessages`), só o provedor de IA é
 * substituído por um cliente escriptado (nenhuma chamada real a OpenAI/
 * Anthropic). Pula automaticamente se FIRESTORE_EMULATOR_HOST não
 * estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_brain_llm_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

jest.mock("../meta_brain_tools", () => ({
  executeTool: jest.fn(async () => ({ ok: true, data: {}, errorCode: null, errorMessage: null })),
  listToolSchemas: jest.fn(() => []),
}));

d("meta_brain_llm — concorrência real contra Firestore Emulator (cenário 22)", () => {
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

  test("duas invocações quase simultâneas na MESMA conversa → só uma chama o provedor de IA, a outra retorna null sem tentar", async () => {
    const { ValeriaLlmBrain } = require("../meta_brain_llm");
    const from = uniq("conv_concorrencia");
    const phoneNumberId = "123";

    let chatCalls = 0;
    const scriptedClient = {
      providerName: "scripted",
      chat: async () => {
        chatCalls++;
        await new Promise((r) => setTimeout(r, 20)); // simula latência real do provedor
        return { ok: true, text: "Oi! Tudo bem?", toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 }, model: "test", latencyMs: 20, errorCode: null, errorMessage: null };
      },
    };

    const brain = new ValeriaLlmBrain(scriptedClient, "test-model");
    const makeEvent = () => ({
      message: {
        kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId, wabaId: null,
        externalMessageId: uniq("wamid"), from, timestampMs: Date.now(), direction: "inbound",
        type: "text", text: "oi", mediaRef: null, contextMessageId: null, dedupeKey: uniq("d"), raw: {},
      },
      conversationState: { modoAtendimento: "ia", resolvido: false },
    });

    const [r1, r2] = await Promise.all([brain.handleInboundEvent(makeEvent()), brain.handleInboundEvent(makeEvent())]);

    const results = [r1, r2];
    const respostas = results.filter((r) => r !== null);
    expect(chatCalls).toBe(1); // nunca duas chamadas reais concorrentes ao provedor
    expect(respostas).toHaveLength(1); // nunca duas respostas conflitantes
  });

  test("depois que o lock é liberado, uma nova mensagem na mesma conversa funciona normalmente", async () => {
    const { ValeriaLlmBrain } = require("../meta_brain_llm");
    const from = uniq("conv_sequencial");
    const scriptedClient = {
      providerName: "scripted",
      chat: async () => ({ ok: true, text: "Oi!", toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 }, model: "test", latencyMs: 1, errorCode: null, errorMessage: null }),
    };
    const brain = new ValeriaLlmBrain(scriptedClient, "test-model");
    const event = {
      message: {
        kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: "123", wabaId: null,
        externalMessageId: uniq("wamid"), from, timestampMs: Date.now(), direction: "inbound",
        type: "text", text: "oi", mediaRef: null, contextMessageId: null, dedupeKey: uniq("d"), raw: {},
      },
      conversationState: { modoAtendimento: "ia", resolvido: false },
    };

    const r1 = await brain.handleInboundEvent(event);
    const r2 = await brain.handleInboundEvent({ ...event, message: { ...event.message, externalMessageId: uniq("wamid2") } });
    expect(r1).not.toBeNull();
    expect(r2).not.toBeNull();
  });
});
