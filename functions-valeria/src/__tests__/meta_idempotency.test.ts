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

function makeDocRef(col: string, id: string) {
  return {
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
  };
}

// Fila serializando transações do mock — o Firestore real garante
// isolamento entre transações concorrentes (serializável, com retry
// automático em conflito); este mock em memória não tem lock nenhum por
// baixo, então sem serializar aqui duas chamadas concorrentes a
// `runTransaction` poderiam intercalar leitura/escrita entre si e quebrar
// a garantia de "exatamente uma vence" — a prova de isolamento REAL roda
// contra o Firestore Emulator de verdade (meta_brain_llm_firestore_emulator.test.ts).
let txChain: Promise<unknown> = Promise.resolve();

jest.mock("firebase-admin", () => ({
  firestore: () => ({
    collection: (col: string) => ({
      doc: (id: string) => makeDocRef(col, id),
    }),
    runTransaction: (fn: (tx: { get: (ref: ReturnType<typeof makeDocRef>) => Promise<{ exists: boolean; data: () => unknown }>; set: (ref: ReturnType<typeof makeDocRef>, data: unknown) => void; delete: (ref: ReturnType<typeof makeDocRef>) => void }) => Promise<unknown>) => {
      const tx = {
        get: async (ref: ReturnType<typeof makeDocRef>) => ref.get(),
        set: (ref: ReturnType<typeof makeDocRef>, data: unknown) => { ref.set(data); },
        delete: (ref: ReturnType<typeof makeDocRef>) => { ref.delete(); },
      };
      const run = txChain.then(() => fn(tx));
      txChain = run.catch(() => undefined);
      return run;
    },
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
  isBrainTurnLockOwnedBy,
  BRAIN_TURN_LOCK_STALE_MS,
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
  test("primeira chamada adquire o lock e recebe um token de posse", async () => {
    const r = await acquireBrainTurnLock("conv_lock_1");
    expect(r.acquired).toBe(true);
    if (r.acquired) expect(typeof r.token).toBe("string");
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

  test("após releaseBrainTurnLock com o token correto, uma nova chamada para a mesma conversa consegue adquirir de novo", async () => {
    const first = await acquireBrainTurnLock("conv_lock_4");
    if (!first.acquired) throw new Error("esperava adquirir");
    const released = await releaseBrainTurnLock("conv_lock_4", first.token);
    expect(released.released).toBe(true);
    const retry = await acquireBrainTurnLock("conv_lock_4");
    expect(retry.acquired).toBe(true);
  });

  test("10 tentativas concorrentes na MESMA conversa — exatamente uma vence, nunca duas nem zero", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => acquireBrainTurnLock("conv_lock_race")));
    expect(results.filter((r) => r.acquired).length).toBe(1);
  });
});

describe("Fase 3.3 — fencing por token de geração (seção 6 do pedido: execução obsoleta)", () => {
  test("release com token ERRADO (de uma execução que já perdeu a posse) NUNCA apaga o lock atual — cenário 'execução antiga tentando liberar lock novo'", async () => {
    const first = await acquireBrainTurnLock("conv_fence_1");
    if (!first.acquired) throw new Error("esperava adquirir");

    // Simula o TTL expirando (sem esperar 60s de verdade) manipulando
    // diretamente o relógio do lock já persistido — equivalente a "a
    // execução A ficou presa além do TTL".
    const store = _store["valeria_meta_brain_turn_locks"] as Record<string, { acquiredAt: number }>;
    store["conv_fence_1"].acquiredAt = Date.now() - BRAIN_TURN_LOCK_STALE_MS - 1000;

    const second = await acquireBrainTurnLock("conv_fence_1"); // "rouba" o lock expirado
    if (!second.acquired) throw new Error("esperava roubar o lock expirado");
    expect(second.token).not.toBe(first.token);

    // Execução A (obsoleta) finalmente tenta liberar com o token VELHO.
    const releaseByOld = await releaseBrainTurnLock("conv_fence_1", first.token);
    expect(releaseByOld.released).toBe(false); // nunca liberou o lock de B

    // O lock de B continua ativo — uma terceira tentativa é rejeitada.
    const third = await acquireBrainTurnLock("conv_fence_1");
    expect(third.acquired).toBe(false);

    // Só o dono atual (B) consegue liberar de verdade.
    const releaseByNew = await releaseBrainTurnLock("conv_fence_1", second.token);
    expect(releaseByNew.released).toBe(true);
  });

  test("release chamado quando o lock já não existe mais → released:false, nunca lança", async () => {
    const r = await releaseBrainTurnLock("conv_fence_never_existed", "qualquer-token");
    expect(r.released).toBe(false);
  });

  test("isBrainTurnLockOwnedBy reflete a posse real — true para o dono atual, false para um token antigo", async () => {
    const first = await acquireBrainTurnLock("conv_fence_2");
    if (!first.acquired) throw new Error("esperava adquirir");
    expect(await isBrainTurnLockOwnedBy("conv_fence_2", first.token)).toBe(true);
    expect(await isBrainTurnLockOwnedBy("conv_fence_2", "token-forjado")).toBe(false);
  });
});
