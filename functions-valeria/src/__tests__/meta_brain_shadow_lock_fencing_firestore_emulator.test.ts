/**
 * meta_brain_shadow_lock_fencing_firestore_emulator.test.ts — Fase 3.3.
 *
 * Prova, contra o Firestore Emulator REAL (não mock), a auditoria pedida
 * na seção 6 do pedido sobre `acquireBrainTurnLock`/`releaseBrainTurnLock`:
 *
 *   11. Lock expirado — uma segunda execução consegue adquirir.
 *   12. Execução antiga tentando liberar lock novo — NUNCA apaga o lock
 *       que já foi legitimamente roubado por outra execução.
 *   13. Execução antiga tentando persistir resultado — o rastro do turno
 *       (`BrainTurnTrace.lockStillOwnedAtEnd`) reflete corretamente que a
 *       posse foi perdida, nunca fingindo que a execução ainda era dona.
 *   14. Interrupção inesperada — simulada por NUNCA chamar
 *       `releaseBrainTurnLock` (equivalente a um crash do processo) — o
 *       lock permanece até o TTL expirar, nunca um deadlock permanente.
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_brain_shadow_lock_fencing_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

jest.mock("../meta_brain_tools", () => ({
  executeTool: jest.fn(),
  listToolSchemas: jest.fn(() => []),
}));

jest.mock("../meta_conversation_adapter", () => ({
  getRecentHomologMessages: jest.fn(async () => []),
  trimToActiveSession: jest.fn((msgs: unknown[]) => msgs),
}));

d("fencing do lock de turno — Firestore Emulator real (cenários 11-14 da Fase 3.3)", () => {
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

  async function forceStale(conversationKey: string, col: string): Promise<void> {
    // Simula o TTL expirado sem esperar 60s de verdade — manipula
    // diretamente o `acquiredAt` já persistido no Firestore Emulator real.
    await admin.firestore().collection(col).doc(conversationKey).set({ acquiredAt: Date.now() - 61_000 }, { merge: true });
  }

  test("cenário 11 — lock expirado: uma segunda execução consegue adquirir (rouba a posse)", async () => {
    const { acquireBrainTurnLock, BRAIN_TURN_LOCKS_COL } = require("../meta_idempotency");
    const key = uniq("conv_stale");
    const first = await acquireBrainTurnLock(key);
    expect(first.acquired).toBe(true);

    await forceStale(key, BRAIN_TURN_LOCKS_COL);

    const second = await acquireBrainTurnLock(key);
    expect(second.acquired).toBe(true);
    if (first.acquired && second.acquired) expect(second.token).not.toBe(first.token);
  });

  test("cenário 12 — execução antiga tenta liberar o lock novo: NUNCA apaga o lock que já foi roubado por outra execução", async () => {
    const { acquireBrainTurnLock, releaseBrainTurnLock, BRAIN_TURN_LOCKS_COL } = require("../meta_idempotency");
    const key = uniq("conv_old_release");
    const first = await acquireBrainTurnLock(key);
    if (!first.acquired) throw new Error("esperava adquirir");

    await forceStale(key, BRAIN_TURN_LOCKS_COL);
    const second = await acquireBrainTurnLock(key); // "rouba" o lock expirado — processo novo, dono legítimo agora
    if (!second.acquired) throw new Error("esperava roubar o lock expirado");

    // A execução ANTIGA (primeira) finalmente "acorda" e tenta liberar com o token velho.
    const releaseByOld = await releaseBrainTurnLock(key, first.token);
    expect(releaseByOld.released).toBe(false);

    // O lock do dono NOVO continua intacto — uma terceira tentativa é rejeitada (não foi apagado).
    const third = await acquireBrainTurnLock(key);
    expect(third.acquired).toBe(false);

    // Só o dono legítimo (segundo) consegue liberar de verdade.
    const releaseByNew = await releaseBrainTurnLock(key, second.token);
    expect(releaseByNew.released).toBe(true);
  });

  test("cenário 13 — execução antiga tentando persistir resultado: handleInboundEventWithTrace reporta lockStillOwnedAtEnd:false quando o lock foi roubado durante o processamento", async () => {
    const { ValeriaLlmBrain } = require("../meta_brain_llm");
    const { acquireBrainTurnLock, BRAIN_TURN_LOCKS_COL } = require("../meta_idempotency");

    const from = uniq("conv_zombie");
    const phoneNumberId = "999";
    const conversationKey = `${phoneNumberId}__${from}`;

    // Provedor "lento" — dá tempo de simular o roubo do lock NO MEIO do processamento.
    const slowClient = {
      providerName: "scripted",
      chat: async () => {
        await forceStale(conversationKey, BRAIN_TURN_LOCKS_COL);
        await acquireBrainTurnLock(conversationKey); // uma segunda execução rouba o lock agora
        return { ok: true, text: "resposta tardia de uma execução já obsoleta", toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 }, model: "test", latencyMs: 1, errorCode: null, errorMessage: null };
      },
    };

    const brain = new ValeriaLlmBrain(slowClient, "test-model");
    const evt = {
      message: {
        kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId, wabaId: null,
        externalMessageId: uniq("wamid"), from, timestampMs: Date.now(), direction: "inbound",
        type: "text", text: "oi", mediaRef: null, contextMessageId: null, dedupeKey: uniq("d"), raw: {},
      },
      conversationState: { modoAtendimento: "ia", resolvido: false },
    };

    const { trace } = await brain.handleInboundEventWithTrace(evt);
    expect(trace.lockStillOwnedAtEnd).toBe(false); // a execução perdeu a posse antes de terminar — nunca finge que ainda era dona
  });

  test("cenário 14 — interrupção inesperada: lock nunca liberado (equivalente a um crash) permanece até o TTL, nunca um deadlock permanente", async () => {
    const { acquireBrainTurnLock, BRAIN_TURN_LOCKS_COL } = require("../meta_idempotency");
    const key = uniq("conv_crash");
    const first = await acquireBrainTurnLock(key);
    expect(first.acquired).toBe(true);

    // NUNCA chama releaseBrainTurnLock — simula o processo crashando no meio do turno.
    const immediateRetry = await acquireBrainTurnLock(key);
    expect(immediateRetry.acquired).toBe(false); // ainda dentro do TTL — corretamente travado

    await forceStale(key, BRAIN_TURN_LOCKS_COL);
    const afterTtl = await acquireBrainTurnLock(key);
    expect(afterTtl.acquired).toBe(true); // TTL expirado — nunca fica travado para sempre
  });
});
