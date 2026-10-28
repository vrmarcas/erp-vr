/**
 * meta_pilot_budget_guard.ts — rodada "piloto real restrito" (2026-10-28).
 *
 * Teto PERSISTENTE (Firestore, nunca memória de processo) para o primeiro
 * piloto supervisionado com GPT-5-mini real no webhook Meta. Achado da
 * rodada anterior: `CostGuardedLlmClient`/`DEFAULT_COST_GUARD_LIMITS`
 * (meta_brain_cost_guard.ts) são um teto REAL por execução (US$0,05,
 * tecnicamente bloqueado antes de cada chamada — nunca um aviso
 * meramente informativo), mas o teto de SESSÃO (US$1,00) vive só em
 * `CostGuardSessionState`, uma variável de módulo de `meta_webhook.ts`
 * que NUNCA sobrevive a cold start nem é compartilhada entre instâncias
 * concorrentes de Cloud Functions — inútil como teto ABSOLUTO do piloto
 * inteiro. Este módulo resolve exatamente essa lacuna, e só essa: nunca
 * reimplementa o motor de conversação, nunca decide SE o cérebro deve
 * ser chamado (isso continua inteiramente em meta_brain_wiring.ts) — só
 * decide se HÁ ORÇAMENTO/COTA para a chamada que o chamador já decidiu
 * fazer.
 *
 * Modelo de reserva (sempre em transação atômica real do Firestore —
 * nunca `FieldValue.increment`, que não é lido dentro da MESMA
 * transação que decide se a chamada cabe; leitura e escrita do agregado
 * sempre na MESMA transação, provado sob concorrência real em
 * meta_pilot_budget_guard_firestore_emulator.test.ts):
 *
 *  1. `reservePilotBudgetForMessage` — chave de reserva = `dedupeKey` da
 *     Meta, o MESMO identificador já usado por meta_idempotency.ts para
 *     dedupe de evento (nunca um segundo conceito de identidade). Se a
 *     reserva já existe (reenvio/retry/evento duplicado), devolve a
 *     MESMA decisão já tomada antes, sem contar de novo.
 *  2. Se não existe ainda: bloqueia (gravando a reserva como "blocked",
 *     pela mesma idempotência) quando o remetente não é o autorizado do
 *     piloto, OU quando `messagesCount` já atingiu o teto, OU quando o
 *     orçamento já reservado + o pior caso desta chamada excederia o
 *     teto total do piloto. Senão, reserva o PIOR CASO
 *     (`perMessageReserveUsd`, o MESMO teto por execução já real em
 *     meta_brain_cost_guard.ts — nunca um número novo e desalinhado) e
 *     incrementa `messagesCount` PERMANENTEMENTE — esse contador nunca é
 *     decrementado por reconciliação; é o teto de "3 mensagens", não de
 *     custo, e por isso sobrevive a qualquer reconciliação futura.
 *  3. `reconcilePilotBudgetAfterCall` só deve ser chamada DEPOIS que a
 *     chamada real termina COM SUCESSO — nunca no caminho de
 *     erro/timeout (requisito explícito: "não liberar automaticamente a
 *     reserva como se a chamada não tivesse ocorrido"). Substitui o
 *     valor reservado (pior caso) pelo custo estimado REAL (telemetria
 *     de `CostGuardedLlmClient`) — só reduz o total reservado, nunca
 *     aumenta além do que a reserva original já havia bloqueado.
 */
import * as admin from "firebase-admin";

const AGGREGATE_COL = "valeria_meta_pilot_budget";
const AGGREGATE_DOC_ID = "default";
const RESERVATIONS_COL = "valeria_meta_pilot_budget_reservations";

export interface PilotBudgetConfig {
  authorizedNumber: string;
  maxMessages: number;
  maxCostUsdTotal: number;
  /** Pior caso reservado por mensagem ANTES de saber o custo real — reaproveita de propósito o mesmo teto por execução já tecnicamente garantido em meta_brain_cost_guard.ts (DEFAULT_COST_GUARD_LIMITS.maxCostUsdPerExecution), nunca um valor novo e desalinhado do que já é real alhures. */
  perMessageReserveUsd: number;
}

/**
 * Piloto autorizado explicitamente (rodada "AUTORIZAÇÃO PARA PILOTO REAL
 * RESTRITO", 2026-10-28): um único número, 3 mensagens, US$0,25 no
 * total. 0,05 × 3 = US$0,15 reservado no pior caso — cabe com folga nos
 * US$0,25, e o custo real observado em pilotos anteriores (comentário de
 * meta_brain_cost_guard.ts) é de ~US$0,003–0,006 por turno, muito abaixo
 * do pior caso reservado.
 */
export const PILOT_BUDGET_CONFIG: PilotBudgetConfig = {
  authorizedNumber: "556299396135",
  maxMessages: 3,
  maxCostUsdTotal: 0.25,
  perMessageReserveUsd: 0.05,
};

export type PilotBudgetBlockReason = "NUMBER_NOT_IN_PILOT" | "MAX_MESSAGES_REACHED" | "BUDGET_INSUFFICIENT";

export type PilotBudgetReserveResult =
  | { allowed: true; alreadyReserved: boolean }
  | { allowed: false; alreadyReserved: boolean; reason: PilotBudgetBlockReason };

export interface PilotBudgetAggregate {
  messagesCount: number;
  costUsdReserved: number;
}

export interface PilotBudgetStatus extends PilotBudgetAggregate {
  messagesRemaining: number;
  costUsdRemaining: number;
}

function sanitizeDocId(key: string): string {
  // Ids de documento Firestore não podem conter "/" nem ficar vazios — mesmo padrão de meta_idempotency.ts.
  const cleaned = key.replace(/\//g, "_");
  return cleaned.length > 0 ? cleaned.slice(0, 1500) : "empty_key";
}

function loadAggregateOrDefault(data: FirebaseFirestore.DocumentData | undefined): PilotBudgetAggregate {
  return {
    messagesCount: typeof data?.messagesCount === "number" ? data.messagesCount : 0,
    costUsdReserved: typeof data?.costUsdReserved === "number" ? data.costUsdReserved : 0,
  };
}

/**
 * Reserva atômica do orçamento/cota do piloto para UMA mensagem (chave =
 * `dedupeKey` da Meta). Nunca chama a OpenAI — só decide, com o
 * Firestore real como ÚNICA fonte de verdade (nunca memória de
 * processo), se a chamada que o CHAMADOR está prestes a fazer cabe no
 * piloto. Idempotente sob retry/evento duplicado/concorrência real —
 * provado em meta_pilot_budget_guard_firestore_emulator.test.ts.
 */
export async function reservePilotBudgetForMessage(
  dedupeKey: string,
  fromNumber: string,
  config: PilotBudgetConfig = PILOT_BUDGET_CONFIG
): Promise<PilotBudgetReserveResult> {
  const db = admin.firestore();
  const reservationRef = db.collection(RESERVATIONS_COL).doc(sanitizeDocId(dedupeKey));
  const aggregateRef = db.collection(AGGREGATE_COL).doc(AGGREGATE_DOC_ID);

  return db.runTransaction(async (tx): Promise<PilotBudgetReserveResult> => {
    const reservationSnap = await tx.get(reservationRef);
    if (reservationSnap.exists) {
      // Retry/reenvio/evento duplicado da MESMA mensagem — devolve a
      // decisão JÁ TOMADA, nunca conta de novo (nem mensagens nem
      // custo). Cobre explicitamente o cenário "falha entre reserva e
      // reconciliação": mesmo que a chamada anterior nunca tenha
      // reconciliado (status continua "reserved"), uma nova tentativa
      // para a MESMA dedupeKey NUNCA cria uma segunda reserva.
      const data = reservationSnap.data() as { status?: string; reason?: PilotBudgetBlockReason } | undefined;
      if (data?.status === "blocked") {
        return { allowed: false, alreadyReserved: true, reason: data.reason ?? "MAX_MESSAGES_REACHED" };
      }
      return { allowed: true, alreadyReserved: true };
    }

    if (fromNumber !== config.authorizedNumber) {
      tx.set(reservationRef, { dedupeKey, fromNumber, status: "blocked", reason: "NUMBER_NOT_IN_PILOT", createdAt: Date.now() });
      return { allowed: false, alreadyReserved: false, reason: "NUMBER_NOT_IN_PILOT" };
    }

    const aggregateSnap = await tx.get(aggregateRef);
    const aggregate = loadAggregateOrDefault(aggregateSnap.data());

    if (aggregate.messagesCount >= config.maxMessages) {
      tx.set(reservationRef, { dedupeKey, fromNumber, status: "blocked", reason: "MAX_MESSAGES_REACHED", createdAt: Date.now() });
      return { allowed: false, alreadyReserved: false, reason: "MAX_MESSAGES_REACHED" };
    }

    const nextReserved = aggregate.costUsdReserved + config.perMessageReserveUsd;
    if (nextReserved > config.maxCostUsdTotal) {
      tx.set(reservationRef, { dedupeKey, fromNumber, status: "blocked", reason: "BUDGET_INSUFFICIENT", createdAt: Date.now() });
      return { allowed: false, alreadyReserved: false, reason: "BUDGET_INSUFFICIENT" };
    }

    tx.set(reservationRef, {
      dedupeKey,
      fromNumber,
      status: "reserved",
      reservedUsd: config.perMessageReserveUsd,
      createdAt: Date.now(),
    });
    tx.set(
      aggregateRef,
      { messagesCount: aggregate.messagesCount + 1, costUsdReserved: nextReserved, updatedAt: Date.now() },
      { merge: true }
    );

    return { allowed: true, alreadyReserved: false };
  });
}

/**
 * Reconcilia a reserva (pior caso) pelo custo REAL — chamar SÓ depois
 * que a chamada termina com sucesso. NUNCA chamar no caminho de
 * erro/timeout/resultado incerto: requisito explícito do piloto é que
 * uma reserva incerta fica EXATAMENTE como se a chamada tivesse
 * ocorrido (nunca devolvida automaticamente) — é o chamador
 * (meta_webhook.ts) que decide, pela própria estrutura do código (esta
 * função só é alcançada depois de um `await` que não lançou), se é
 * seguro reconciliar. Idempotente: uma segunda chamada para a MESMA
 * dedupeKey já reconciliada não desconta de novo.
 */
export async function reconcilePilotBudgetAfterCall(dedupeKey: string, actualCostUsd: number): Promise<void> {
  const db = admin.firestore();
  const reservationRef = db.collection(RESERVATIONS_COL).doc(sanitizeDocId(dedupeKey));
  const aggregateRef = db.collection(AGGREGATE_COL).doc(AGGREGATE_DOC_ID);

  await db.runTransaction(async (tx) => {
    const reservationSnap = await tx.get(reservationRef);
    if (!reservationSnap.exists) return; // nunca reservado (ex.: NoOpBrain) — nada a reconciliar.
    const data = reservationSnap.data() as { status?: string; reservedUsd?: number } | undefined;
    if (data?.status !== "reserved") return; // já reconciliado ou bloqueado — idempotente, nunca desconta de novo.

    const aggregateSnap = await tx.get(aggregateRef);
    const aggregate = loadAggregateOrDefault(aggregateSnap.data());
    const reservedUsd = typeof data.reservedUsd === "number" ? data.reservedUsd : 0;
    const delta = actualCostUsd - reservedUsd; // negativo na prática — custo real observado é bem menor que o pior caso reservado.

    tx.set(
      aggregateRef,
      { messagesCount: aggregate.messagesCount, costUsdReserved: Math.max(0, aggregate.costUsdReserved + delta), updatedAt: Date.now() },
      { merge: true }
    );
    tx.set(reservationRef, { status: "committed", actualCostUsd, reconciledAt: Date.now() }, { merge: true });
  });
}

/** Leitura simples (fora de transação) para monitoramento/GO-NO-GO — nunca usada para decidir se uma reserva cabe (isso é sempre a transação acima). */
export async function getPilotBudgetStatus(config: PilotBudgetConfig = PILOT_BUDGET_CONFIG): Promise<PilotBudgetStatus> {
  const snap = await admin.firestore().collection(AGGREGATE_COL).doc(AGGREGATE_DOC_ID).get();
  const aggregate = loadAggregateOrDefault(snap.data());
  return {
    ...aggregate,
    messagesRemaining: Math.max(0, config.maxMessages - aggregate.messagesCount),
    costUsdRemaining: Math.max(0, config.maxCostUsdTotal - aggregate.costUsdReserved),
  };
}
