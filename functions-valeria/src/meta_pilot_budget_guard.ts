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
/** Id do piloto original — NUNCA renomeado, mesmo doc desde a rodada "piloto real restrito" (2026-10-28). Qualquer config sem `pilotId` continua apontando exatamente aqui, retrocompatível. */
const DEFAULT_PILOT_ID = "default";
const RESERVATIONS_COL = "valeria_meta_pilot_budget_reservations";

export interface PilotBudgetConfig {
  authorizedNumber: string;
  maxMessages: number;
  maxCostUsdTotal: number;
  /** Pior caso reservado por mensagem ANTES de saber o custo real — reaproveita de propósito o mesmo teto por execução já tecnicamente garantido em meta_brain_cost_guard.ts (DEFAULT_COST_GUARD_LIMITS.maxCostUsdPerExecution), nunca um valor novo e desalinhado do que já é real alhures. */
  perMessageReserveUsd: number;
  /**
   * Rodada "segundo piloto isolado" (2026-10-28) — identifica QUAL piloto
   * esta config controla, isolando o documento agregado
   * (`valeria_meta_pilot_budget/{pilotId}`) e os documentos de reserva
   * (prefixados por `pilotId` — ver `reservationDocId`) entre pilotos
   * diferentes, sem nunca misturar contador/custo de um com o outro.
   * Omitido (undefined) = `DEFAULT_PILOT_ID` ("default") — o piloto
   * original, mesmo documento/caminho de sempre, nunca alterado por esta
   * mudança (retrocompatibilidade explícita).
   */
  pilotId?: string;
}

/** Só letras/números/"_"/"-", 1-200 caracteres — nunca aceita "/" (quebraria o caminho do documento), string vazia, nem tamanho arbitrário. Lança (nunca silencia) para um pilotId inválido — more seguro que sanitizar: um erro de digitação nunca deve silenciosamente cair num documento errado. */
function assertValidPilotId(pilotId: string): void {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(pilotId)) {
    throw new Error(`[meta_pilot_budget_guard] pilotId inválido: "${pilotId}" — só letras, números, "_" e "-", 1-200 caracteres (nunca "/" nem vazio).`);
  }
}

function resolvePilotId(config: PilotBudgetConfig): string {
  const pilotId = config.pilotId ?? DEFAULT_PILOT_ID;
  assertValidPilotId(pilotId);
  return pilotId;
}

/** Id do documento de reserva — para o piloto DEFAULT, exatamente o mesmo esquema de sempre (dedupeKey sanitizada, sem prefixo nenhum — nunca muda o caminho dos documentos JÁ GRAVADOS do piloto original). Para qualquer outro pilotId, prefixado por ele — garante que a MESMA dedupeKey usada por dois pilotos diferentes (cenário real: reenviar a mesma mensagem de teste em pilotos distintos) nunca colide no mesmo documento. */
function reservationDocId(pilotId: string, dedupeKey: string): string {
  const safeDedupe = sanitizeDocId(dedupeKey);
  return pilotId === DEFAULT_PILOT_ID ? safeDedupe : `${pilotId}__${safeDedupe}`;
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

/**
 * Segundo piloto, ISOLADO do original (rodada "segundo piloto isolado",
 * 2026-10-28) — `pilotId` próprio garante documento agregado
 * (`valeria_meta_pilot_budget/pilot_2_resposta_whatsapp`) e reservas
 * (`{pilotId}__{dedupeKey}`) totalmente separados do piloto original
 * (`valeria_meta_pilot_budget/default`), nunca lendo/escrevendo nele.
 * Mesmo número autorizado do piloto original (único número de teste já
 * liberado), mas com cota e orçamento próprios: 1 mensagem, US$0,05 —
 * `perMessageReserveUsd === maxCostUsdTotal` reforça o limite de 1
 * mensagem por natureza (a 2ª nunca caberia no orçamento, mesmo que
 * `maxMessages` sozinho falhasse por algum motivo).
 */
export const PILOT_2_BUDGET_CONFIG: PilotBudgetConfig = {
  pilotId: "pilot_2_resposta_whatsapp",
  authorizedNumber: "556299396135",
  maxMessages: 1,
  maxCostUsdTotal: 0.05,
  perMessageReserveUsd: 0.05,
};

/**
 * Terceiro piloto, ISOLADO dos dois anteriores (rodada "piloto 3 final,
 * com correção de latência", 2026-10-28) — mesmo esquema de isolamento
 * do piloto 2: `pilotId` próprio garante documento agregado
 * (`valeria_meta_pilot_budget/pilot_3_resposta_integrada`) e reservas
 * (`{pilotId}__{dedupeKey}`) totalmente separados de `default` e de
 * `pilot_2_resposta_whatsapp` — nunca lê/escreve em nenhum dos dois.
 * Mesmo número autorizado, mesma cota de 1 mensagem/US$0,05 do piloto 2
 * — desta vez com `maxWallClockMs=35.000ms` (commit bb5654f) já
 * vigente no caminho real do webhook, corrigindo a causa que encerrou o
 * piloto 2 sem resposta.
 */
export const PILOT_3_BUDGET_CONFIG: PilotBudgetConfig = {
  pilotId: "pilot_3_resposta_integrada",
  authorizedNumber: "556299396135",
  maxMessages: 1,
  maxCostUsdTotal: 0.05,
  perMessageReserveUsd: 0.05,
};

/**
 * Rodada "primeira análise visual real" (2026-10-29) — cota ISOLADA e
 * dedicada à ÚNICA chamada multimodal de teste (run_real_vision_analysis_cli.ts),
 * nunca misturada com os pilotos 1/2/3 (documento agregado próprio,
 * `pilotId` nunca reaproveitado). `maxMessages:1`/`maxCostUsdTotal:0.05`
 * — nunca mais que uma análise, nunca mais que US$0,05 no total. Mesmo
 * número de teste autorizado de sempre (nunca um novo número/canal).
 */
export const PILOT_VISION_TEST_BUDGET_CONFIG: PilotBudgetConfig = {
  pilotId: "vision_analise_unica_2026-10-29",
  authorizedNumber: "556299396135",
  maxMessages: 1,
  maxCostUsdTotal: 0.05,
  perMessageReserveUsd: 0.05,
};

/**
 * Rodada "corrigir análise visual sem texto" (2026-10-29) — a primeira
 * chamada real (`vision_analise_unica_2026-10-29`) já consumiu sua
 * única mensagem (`finish_reason="length"`, sem texto) — aquele
 * documento NUNCA é apagado nem reaproveitado (resultado incerto já
 * commitado permanece como histórico). Esta é uma SEGUNDA cota
 * totalmente isolada, para uma nova tentativa com `maxOutputTokens`
 * corrigido — mesmos limites de sempre (1 mensagem, US$0,05).
 */
export const PILOT_VISION_TEST_2_BUDGET_CONFIG: PilotBudgetConfig = {
  pilotId: "vision_analise_unica_2_2026-10-29",
  authorizedNumber: "556299396135",
  maxMessages: 1,
  maxCostUsdTotal: 0.05,
  perMessageReserveUsd: 0.05,
};

/**
 * Quarto piloto, ISOLADO de todos os anteriores (rodada "retomada
 * urgente para teste comercial", 2026-12-03) — primeira cota desde a
 * pausa de várias semanas; `pilotId` com a data embutida, NUNCA
 * reaproveitado (mesmo padrão dos pilotos 1-3 e das duas cotas de
 * visão). Documento agregado próprio
 * (`valeria_meta_pilot_budget/pilot_4_retomada_dezembro_2026-12-03`) e
 * reservas (`{pilotId}__{dedupeKey}`) totalmente separados — nunca lê/
 * escreve em nenhum piloto anterior, nenhum deles é resetado por esta
 * config.
 *
 * Números exatos autorizados nesta rodada: até 10 chamadas pagas,
 * US$0,50 no total, US$0,05 reservado por chamada (10 × 0,05 = 0,50 —
 * o teto de mensagens e o de custo se reforçam mutuamente, igual ao
 * desenho dos pilotos anteriores). Mesmo número de teste pessoal já
 * autorizado em rodadas anteriores (nunca um novo número/canal). Cobre
 * o turno INTEIRO por mensagem (texto e/ou imagem) — a mesma reserva
 * gate tanto uma resposta de texto quanto uma análise visual, porque
 * ambas passam pela MESMA chamada a reservePilotBudgetForMessage em
 * meta_webhook.ts antes de qualquer chamada real à OpenAI, texto ou
 * multimodal.
 */
export const PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG: PilotBudgetConfig = {
  pilotId: "pilot_4_retomada_dezembro_2026-12-03",
  authorizedNumber: "556299396135",
  maxMessages: 10,
  maxCostUsdTotal: 0.5,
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
  const pilotId = resolvePilotId(config);
  const db = admin.firestore();
  const reservationRef = db.collection(RESERVATIONS_COL).doc(reservationDocId(pilotId, dedupeKey));
  const aggregateRef = db.collection(AGGREGATE_COL).doc(pilotId);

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
export async function reconcilePilotBudgetAfterCall(
  dedupeKey: string,
  actualCostUsd: number,
  config: PilotBudgetConfig = PILOT_BUDGET_CONFIG
): Promise<void> {
  const pilotId = resolvePilotId(config);
  const db = admin.firestore();
  const reservationRef = db.collection(RESERVATIONS_COL).doc(reservationDocId(pilotId, dedupeKey));
  const aggregateRef = db.collection(AGGREGATE_COL).doc(pilotId);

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
  const pilotId = resolvePilotId(config);
  const snap = await admin.firestore().collection(AGGREGATE_COL).doc(pilotId).get();
  const aggregate = loadAggregateOrDefault(snap.data());
  return {
    ...aggregate,
    messagesRemaining: Math.max(0, config.maxMessages - aggregate.messagesCount),
    costUsdRemaining: Math.max(0, config.maxCostUsdTotal - aggregate.costUsdReserved),
  };
}
