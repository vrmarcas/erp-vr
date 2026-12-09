/**
 * valeria_core/channel_budget_guard.ts — ValerIA Core (2026-12-08).
 *
 * Teto DIÁRIO de consumo de IA por canal, persistido no Firestore. Mesmo
 * modelo de reserva atômica de `meta_pilot_budget_guard.ts` (branch Meta @
 * c7d39a2), generalizado de "piloto com 1 número autorizado" para "canal
 * com teto por dia":
 *
 *  1. `reserveChannelBudget` — dentro de UMA transação lê o agregado do dia
 *     e grava a reserva do PIOR CASO da chamada. Se o reservado + pior caso
 *     excede o teto, bloqueia. Idempotente por `reservationKey` (retry da
 *     mesma mensagem nunca conta duas vezes).
 *  2. `reconcileChannelBudget` — SÓ depois de a chamada terminar sem erro,
 *     troca o pior caso pelo custo real (só reduz). Em erro/timeout a
 *     reserva fica como se a chamada tivesse ocorrido (nunca devolvida
 *     automaticamente — mesma regra do piloto Meta).
 *
 * Chamadas concorrentes: a transação do Firestore garante que duas
 * reservas simultâneas nunca leem o mesmo agregado e ultrapassam o teto
 * juntas (provado no E2E do Emulator).
 */
import * as admin from "firebase-admin";

export interface ChannelBudgetConfig {
  channelId: string;
  maxCostUsdPerDay: number;
  perCallReserveUsd: number;
  /**
   * Opcional: período FIXO no lugar do dia (ex.: "homolog-2026-12-08"). Com
   * ele o teto vale para o período inteiro, nunca reinicia à meia-noite — usado
   * para o orçamento total de uma rodada de homologação.
   */
  periodKey?: string | null;
}

function periodOf(config: ChannelBudgetConfig, now: number): string {
  return config.periodKey ? String(config.periodKey).replace(/[^A-Za-z0-9_\-.]/g, "_").slice(0, 60) : budgetDayKey(now);
}

export type ChannelBudgetReserveResult =
  | { allowed: true; alreadyReserved: boolean; dayKey: string }
  | { allowed: false; alreadyReserved: boolean; dayKey: string; reason: "DAILY_BUDGET_EXHAUSTED" };

export const CHANNEL_BUDGET_COL = "valeria_channel_budget";
export const CHANNEL_BUDGET_RESERVATIONS_COL = "valeria_channel_budget_reservations";

/** Dia contábil em America/Sao_Paulo (UTC-3, sem horário de verão desde 2019). */
export function budgetDayKey(now = Date.now()): string {
  return new Date(now - 3 * 3600_000).toISOString().slice(0, 10);
}

function aggregateId(channelId: string, dayKey: string): string {
  return `${channelId}__${dayKey}`;
}
function reservationId(channelId: string, key: string): string {
  return `${channelId}__${key}`.replace(/[^A-Za-z0-9_\-.]/g, "_").slice(0, 400);
}

export async function reserveChannelBudget(config: ChannelBudgetConfig, reservationKey: string, now = Date.now()): Promise<ChannelBudgetReserveResult> {
  const db = admin.firestore();
  const dayKey = periodOf(config, now);
  const aggRef = db.collection(CHANNEL_BUDGET_COL).doc(aggregateId(config.channelId, dayKey));
  const resRef = db.collection(CHANNEL_BUDGET_RESERVATIONS_COL).doc(reservationId(config.channelId, reservationKey));

  return db.runTransaction(async (tx): Promise<ChannelBudgetReserveResult> => {
    const resSnap = await tx.get(resRef);
    const aggSnap = await tx.get(aggRef);
    if (resSnap.exists) {
      const st = (resSnap.data() as { status?: string }).status;
      return st === "blocked"
        ? { allowed: false, alreadyReserved: true, dayKey, reason: "DAILY_BUDGET_EXHAUSTED" }
        : { allowed: true, alreadyReserved: true, dayKey };
    }
    const agg = (aggSnap.data() ?? {}) as { costUsdReserved?: number; calls?: number; blockedCalls?: number };
    const reserved = typeof agg.costUsdReserved === "number" ? agg.costUsdReserved : 0;
    const next = reserved + config.perCallReserveUsd;
    if (config.maxCostUsdPerDay <= 0 || next > config.maxCostUsdPerDay) {
      tx.set(resRef, { channelId: config.channelId, dayKey, status: "blocked", reason: "DAILY_BUDGET_EXHAUSTED", createdAt: now });
      tx.set(aggRef, { channelId: config.channelId, dayKey, blockedCalls: (agg.blockedCalls ?? 0) + 1, maxCostUsdPerDay: config.maxCostUsdPerDay, updatedAt: now }, { merge: true });
      return { allowed: false, alreadyReserved: false, dayKey, reason: "DAILY_BUDGET_EXHAUSTED" };
    }
    tx.set(resRef, { channelId: config.channelId, dayKey, status: "reserved", reservedUsd: config.perCallReserveUsd, reservationKey, createdAt: now });
    tx.set(aggRef, {
      channelId: config.channelId, dayKey,
      costUsdReserved: next,
      calls: (agg.calls ?? 0) + 1,
      maxCostUsdPerDay: config.maxCostUsdPerDay,
      updatedAt: now,
    }, { merge: true });
    return { allowed: true, alreadyReserved: false, dayKey };
  });
}

export async function reconcileChannelBudget(
  config: ChannelBudgetConfig,
  reservationKey: string,
  actual: { costUsd: number; inputTokens: number; outputTokens: number; estimated?: boolean }
): Promise<void> {
  const db = admin.firestore();
  const resRef = db.collection(CHANNEL_BUDGET_RESERVATIONS_COL).doc(reservationId(config.channelId, reservationKey));
  await db.runTransaction(async (tx) => {
    const resSnap = await tx.get(resRef);
    if (!resSnap.exists) return;
    const data = resSnap.data() as { status?: string; reservedUsd?: number; dayKey?: string };
    if (data.status !== "reserved" || !data.dayKey) return;
    const aggRef = db.collection(CHANNEL_BUDGET_COL).doc(aggregateId(config.channelId, data.dayKey));
    const aggSnap = await tx.get(aggRef);
    const agg = (aggSnap.data() ?? {}) as { costUsdReserved?: number; costUsdActual?: number; inputTokens?: number; outputTokens?: number };
    const reservedUsd = typeof data.reservedUsd === "number" ? data.reservedUsd : 0;
    // Registra o custo REAL (nunca truncado na reserva — o chamador garante que o
    // teto por turno cabe dentro da reserva; se um dia não couber, o excedente
    // aparece no agregado e bloqueia as próximas reservas, nunca some).
    const actualUsd = Math.max(0, actual.costUsd);
    tx.set(aggRef, {
      costUsdReserved: Math.max(0, (agg.costUsdReserved ?? 0) - reservedUsd + actualUsd),
      costUsdActual: (agg.costUsdActual ?? 0) + actual.costUsd,
      inputTokens: (agg.inputTokens ?? 0) + actual.inputTokens,
      outputTokens: (agg.outputTokens ?? 0) + actual.outputTokens,
      updatedAt: Date.now(),
    }, { merge: true });
    tx.set(resRef, { status: "committed", actualCostUsd: actual.costUsd, ...(actual.estimated ? { estimated: true } : {}), reconciledAt: Date.now() }, { merge: true });
  });
}

export async function getChannelBudgetStatus(config: ChannelBudgetConfig, now = Date.now()) {
  const dayKey = periodOf(config, now);
  const snap = await admin.firestore().collection(CHANNEL_BUDGET_COL).doc(aggregateId(config.channelId, dayKey)).get();
  const d = (snap.data() ?? {}) as { costUsdReserved?: number; costUsdActual?: number; calls?: number; blockedCalls?: number };
  return {
    dayKey,
    costUsdReserved: d.costUsdReserved ?? 0,
    costUsdActual: d.costUsdActual ?? 0,
    calls: d.calls ?? 0,
    blockedCalls: d.blockedCalls ?? 0,
    maxCostUsdPerDay: config.maxCostUsdPerDay,
  };
}

/**
 * Reservas INTERROMPIDAS (erro de provedor, timeout, queda da Function, turno recusado depois de reservar) ficavam "reserved" para sempre
 * — o orçamento encolhia sem registro de consumo. Reconciliação segura:
 *  - só toca reservas mais antigas que `ttlMs` (> tempo máximo de um turno), nunca uma operação ainda em execução;
 *  - se o consumo real é conhecido (rastro do turno), registra o custo REAL;
 *  - se NÃO é conhecido (ex.: timeout, que o provedor pode ter cobrado), registra o PIOR CASO como consumo estimado
 *    (`estimated: true`): sai de "em andamento", entra no consumo — nunca libera orçamento sem prova.
 */
export async function reconcileStaleReservations(
  config: ChannelBudgetConfig,
  now: number,
  opts: { ttlMs: number; limit?: number; resolveActual: (reservationKey: string) => Promise<{ costUsd: number; inputTokens: number; outputTokens: number } | null> }
): Promise<number> {
  const db = admin.firestore();
  // Só igualdade de campo único (sem índice composto): filtra canal e idade em memória.
  const q = await db.collection(CHANNEL_BUDGET_RESERVATIONS_COL).where("status", "==", "reserved").limit(200).get();
  const stale = q.docs.filter((d) => { const x = d.data() as { channelId?: string; createdAt?: number }; return x.channelId === config.channelId && typeof x.createdAt === "number" && x.createdAt < now - opts.ttlMs; }).slice(0, opts.limit ?? 20);
  let n = 0;
  for (const d of stale) {
    const data = d.data() as { reservedUsd?: number; reservationKey?: string };
    const key = data.reservationKey ?? d.id.slice(config.channelId.length + 2);
    let actual: { costUsd: number; inputTokens: number; outputTokens: number; estimated?: boolean } | null = null;
    try { actual = await opts.resolveActual(key); } catch { actual = null; }
    if (!actual) actual = { costUsd: typeof data.reservedUsd === "number" ? data.reservedUsd : 0, inputTokens: 0, outputTokens: 0, estimated: true };
    try { await reconcileChannelBudget(config, key, actual); n++; } catch { /* tenta de novo na próxima varredura */ }
  }
  return n;
}
