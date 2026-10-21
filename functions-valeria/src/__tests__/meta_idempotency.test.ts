/**
 * meta_idempotency.test.ts — Fase 2. Cobre cenários 14, 15, 16, 21, 26
 * (evento duplicado, dois eventos idênticos simultâneos, eventos fora de
 * ordem, retry seguro de envio, reenvio de mensagem já enviada).
 *
 * Mocka firebase-admin com um Firestore falso que reproduz a semântica
 * ATÔMICA real de `.create()` (rejeita se o doc já existir) — é essa
 * atomicidade que prova a proteção contra concorrência, não um detalhe de
 * implementação do mock.
 */
const _store: Record<string, Record<string, unknown>> = {};

function ensureCol(col: string) {
  if (!_store[col]) _store[col] = {};
  return _store[col];
}

jest.mock("firebase-admin", () => ({
  firestore: () => ({
    collection: (col: string) => ({
      doc: (id: string) => ({
        create: jest.fn(async (data: unknown) => {
          const c = ensureCol(col);
          if (Object.prototype.hasOwnProperty.call(c, id)) {
            const err = new Error("ALREADY_EXISTS");
            (err as unknown as { code: number }).code = 6;
            throw err;
          }
          c[id] = data;
        }),
        get: jest.fn(async () => {
          const c = ensureCol(col);
          return { exists: Object.prototype.hasOwnProperty.call(c, id), data: () => c[id] };
        }),
        set: jest.fn(async (data: unknown, opts?: { merge?: boolean }) => {
          const c = ensureCol(col);
          c[id] = opts?.merge ? { ...(c[id] as object ?? {}), ...(data as object) } : data;
        }),
        delete: jest.fn(async () => {
          const c = ensureCol(col);
          delete c[id];
        }),
      }),
    }),
  }),
}));

import {
  reserveInboundEvent,
  releaseInboundEventReservation,
  reserveOutboundSend,
  markOutboundSent,
  markOutboundFailed,
  shouldApplyStatusTransition,
  acquireBrainTurnLock,
  releaseBrainTurnLock,
} from "../meta_idempotency";

describe("reserveInboundEvent — dedupe de evento recebido", () => {
  test("primeira chamada reserva com sucesso", async () => {
    const r = await reserveInboundEvent("wamid.UNICO1", { kind: "inbound_message", phoneNumberId: "123" });
    expect(r.reserved).toBe(true);
  });

  test("evento duplicado (mesma dedupeKey) é rejeitado na segunda chamada — cenário 14", async () => {
    await reserveInboundEvent("wamid.DUP1", { kind: "inbound_message", phoneNumberId: "123" });
    const second = await reserveInboundEvent("wamid.DUP1", { kind: "inbound_message", phoneNumberId: "123" });
    expect(second.reserved).toBe(false);
    if (!second.reserved) expect(second.reason).toBe("DUPLICATE_EVENT");
  });

  test("releaseInboundEventReservation libera a chave — um evento liberado pode ser reservado de novo (retry seguro após falha de processamento, achado da Fase 2B)", async () => {
    const first = await reserveInboundEvent("wamid.RELEASE1", { kind: "inbound_message", phoneNumberId: "123" });
    expect(first.reserved).toBe(true);
    await releaseInboundEventReservation("wamid.RELEASE1");
    const second = await reserveInboundEvent("wamid.RELEASE1", { kind: "inbound_message", phoneNumberId: "123" });
    expect(second.reserved).toBe(true); // reprocessado, não tratado como duplicado
  });

  test("dois eventos idênticos simultâneos (race condition) — só um reserva, o outro é tratado como duplicado — cenário 15", async () => {
    const results = await Promise.all([
      reserveInboundEvent("wamid.RACE1", { kind: "inbound_message", phoneNumberId: "123" }),
      reserveInboundEvent("wamid.RACE1", { kind: "inbound_message", phoneNumberId: "123" }),
    ]);
    const reservedCount = results.filter((r) => r.reserved).length;
    expect(reservedCount).toBe(1); // exatamente um dos dois venceu a corrida — nunca os dois, nunca nenhum
  });
});

describe("meta_idempotency — ledger de envio (retry seguro)", () => {
  test("primeira reserva de envio é concedida", async () => {
    const r = await reserveOutboundSend("key_send_1");
    expect(r.status).toBe("reserved");
  });

  test("retry com a MESMA idempotencyKey enquanto ainda PENDING → already_in_flight, nunca uma segunda reserva — cenário 21", async () => {
    await reserveOutboundSend("key_send_2");
    const retry = await reserveOutboundSend("key_send_2");
    expect(retry.status).toBe("already_in_flight");
  });

  test("após markOutboundSent, uma nova tentativa com a mesma chave retorna already_sent com o mesmo externalMessageId — nunca reenvia — cenário 26", async () => {
    await reserveOutboundSend("key_send_3");
    await markOutboundSent("key_send_3", "wamid.ENVIADO1");
    const retry = await reserveOutboundSend("key_send_3");
    expect(retry.status).toBe("already_sent");
    if (retry.status === "already_sent") expect(retry.externalMessageId).toBe("wamid.ENVIADO1");
  });

  test("markOutboundFailed registra falha sem externalMessageId", async () => {
    await reserveOutboundSend("key_send_4");
    await markOutboundFailed("key_send_4", "META_TIMEOUT");
    // uma chamada concorrente logo em seguida ainda vê PENDING/FAILED como "already_in_flight" —
    // retry automático de uma falha exige uma NOVA idempotencyKey, nunca implícito.
    const retry = await reserveOutboundSend("key_send_4");
    expect(retry.status).toBe("already_in_flight");
  });
});

describe("shouldApplyStatusTransition — eventos de status fora de ordem", () => {
  test("sem status anterior → sempre aplica", () => {
    expect(shouldApplyStatusTransition(null, "sent")).toBe(true);
  });

  test("'read' chegando depois de 'delivered' → aplica (ordem normal)", () => {
    expect(shouldApplyStatusTransition("delivered", "read")).toBe(true);
  });

  test("'sent' chegando DEPOIS de 'read' (fora de ordem) → NÃO regride — cenário 16", () => {
    expect(shouldApplyStatusTransition("read", "sent")).toBe(false);
  });

  test("'delivered' chegando depois de 'failed' → nunca sobrescreve um estado terminal", () => {
    expect(shouldApplyStatusTransition("failed", "delivered")).toBe(false);
  });

  test("mesmo status repetido → aplica (idempotente, sem efeito observável)", () => {
    expect(shouldApplyStatusTransition("delivered", "delivered")).toBe(true);
  });
});

describe("acquireBrainTurnLock / releaseBrainTurnLock — Fase 3.2 (concorrência por conversa)", () => {
  test("primeira chamada adquire o lock", async () => {
    const r = await acquireBrainTurnLock("conv_lock_1");
    expect(r.acquired).toBe(true);
  });

  test("segunda chamada concorrente para a MESMA conversa é rejeitada — cenário 22 (duas mensagens quase simultâneas)", async () => {
    await acquireBrainTurnLock("conv_lock_2");
    const second = await acquireBrainTurnLock("conv_lock_2");
    expect(second.acquired).toBe(false);
    if (!second.acquired) expect(second.reason).toBe("ALREADY_PROCESSING");
  });

  test("conversas DIFERENTES nunca se bloqueiam entre si", async () => {
    const a = await acquireBrainTurnLock("conv_lock_3a");
    const b = await acquireBrainTurnLock("conv_lock_3b");
    expect(a.acquired).toBe(true);
    expect(b.acquired).toBe(true);
  });

  test("após releaseBrainTurnLock, uma nova chamada para a mesma conversa consegue adquirir de novo", async () => {
    await acquireBrainTurnLock("conv_lock_4");
    await releaseBrainTurnLock("conv_lock_4");
    const retry = await acquireBrainTurnLock("conv_lock_4");
    expect(retry.acquired).toBe(true);
  });

  test("10 tentativas concorrentes na MESMA conversa — exatamente uma vence, nunca duas nem zero", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => acquireBrainTurnLock("conv_lock_race")));
    expect(results.filter((r) => r.acquired).length).toBe(1);
  });
});
