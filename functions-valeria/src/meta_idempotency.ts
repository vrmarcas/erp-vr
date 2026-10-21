/**
 * meta_idempotency.ts — Fase 2 (2026-10-21): deduplicação persistente para
 * o canal Meta WhatsApp Cloud API.
 *
 * Duas responsabilidades independentes, nenhuma delas guarda estado em
 * memória de processo (requisito explícito: "não depender exclusivamente
 * de variáveis em memória" — precisa sobreviver a múltiplas instâncias de
 * Cloud Functions e a reinícios):
 *
 * 1. Dedup de EVENTOS recebidos (`reserveInboundEvent`) — reserva atômica
 *    via `.create()` (mesmo padrão de idempotency.ts: só a primeira
 *    chamada concorrente cria o documento; chamadas concorrentes para a
 *    MESMA chave recebem `ALREADY_EXISTS` do próprio Firestore, nunca uma
 *    race condition de leitura-antes-de-escrita). Cobre tanto "a Meta
 *    reenviou o mesmo webhook" quanto "dois workers processando o mesmo
 *    evento simultaneamente".
 *
 * 2. Ledger de ENVIOS (`reserveOutboundSend`/`markOutboundSent`/
 *    `markOutboundFailed`) — mesma ideia aplicada ao envio: garante que um
 *    retry (de rede ou de um worker duplicado) nunca produz um segundo
 *    envio real para a mesma `idempotencyKey` de negócio.
 */
import * as admin from "firebase-admin";

const EVENTS_COL = "valeria_meta_webhook_events";
const SENDS_COL = "valeria_meta_sends";

export type InboundReserveResult = { reserved: true } | { reserved: false; reason: "DUPLICATE_EVENT" };

/**
 * Reserva atômica de um evento inbound (mensagem OU status) pela
 * `dedupeKey` canônica. Retorna `reserved:false` se o evento já tinha sido
 * processado antes — o chamador deve então pular todo processamento
 * adicional (nunca reprocessar como se fosse novo).
 */
export async function reserveInboundEvent(dedupeKey: string, meta: { kind: string; phoneNumberId: string }): Promise<InboundReserveResult> {
  const ref = admin.firestore().collection(EVENTS_COL).doc(sanitizeDocId(dedupeKey));
  try {
    await ref.create({
      dedupeKey,
      kind: meta.kind,
      phoneNumberId: meta.phoneNumberId,
      createdAt: Date.now(),
    });
    return { reserved: true };
  } catch {
    // ALREADY_EXISTS (ou qualquer outro erro de criação) — tratado sempre
    // como duplicado, nunca como "processa de novo por garantia": reprocessar
    // um evento já reservado é exatamente o cenário que esta função existe
    // para impedir.
    return { reserved: false, reason: "DUPLICATE_EVENT" };
  }
}

/**
 * Libera a reserva de um evento que falhou DURANTE o processamento (depois
 * de reservado, antes de concluído com sucesso) — Fase 2B, achado da
 * auditoria da seção 7: sem isto, uma falha de I/O depois da reserva
 * (ex.: Firestore indisponível no meio do processamento) faria o webhook
 * responder 500 (pedindo retry da Meta, corretamente) mas o PRÓPRIO
 * retry da Meta reenviaria o MESMO evento (mesmo `dedupeKey`), que seria
 * then descartado como "duplicado" — nunca reprocessado de verdade.
 * Chamar esta função garante que só um evento que terminou de processar
 * COM SUCESSO fica permanentemente marcado como dedupe — nunca um que
 * falhou no meio do caminho.
 */
export async function releaseInboundEventReservation(dedupeKey: string): Promise<void> {
  await admin
    .firestore()
    .collection(EVENTS_COL)
    .doc(sanitizeDocId(dedupeKey))
    .delete()
    .catch(() => undefined); // liberar é best-effort — se falhar, o pior caso é um evento não reprocessado (mesmo comportamento de antes desta correção), nunca um crash novo.
}

function sanitizeDocId(key: string): string {
  // Ids de documento Firestore não podem conter "/" nem ficar vazios.
  const cleaned = key.replace(/\//g, "_");
  return cleaned.length > 0 ? cleaned.slice(0, 1500) : "empty_key";
}

export type SendReserveResult =
  | { status: "reserved" }
  | { status: "already_sent"; externalMessageId: string | null }
  | { status: "already_in_flight" };

/**
 * Reserva atômica de um envio pela `idempotencyKey` de negócio (fornecida
 * pelo chamador — ex.: `atendimentoId + hash(texto) + versão da resposta`).
 * Só retorna "reserved" para o primeiro chamador; chamadas concorrentes ou
 * retries subsequentes recebem o estado já registrado, nunca disparam uma
 * segunda chamada HTTP real à Graph API.
 */
export async function reserveOutboundSend(idempotencyKey: string): Promise<SendReserveResult> {
  const ref = admin.firestore().collection(SENDS_COL).doc(sanitizeDocId(idempotencyKey));
  const now = Date.now();
  try {
    await ref.create({
      idempotencyKey,
      status: "PENDING",
      externalMessageId: null,
      reason: null,
      createdAt: now,
      updatedAt: now,
    });
    return { status: "reserved" };
  } catch {
    const snap = await ref.get();
    const data = snap.data() as { status?: string; externalMessageId?: string | null } | undefined;
    if (data?.status === "SENT") {
      return { status: "already_sent", externalMessageId: data.externalMessageId ?? null };
    }
    // PENDING de outra execução concorrente, ou FAILED de uma tentativa
    // anterior — em ambos os casos, esta chamada NÃO tenta enviar de novo
    // sozinha; quem quiser repetir um FAILED precisa de uma nova
    // idempotencyKey explícita (decisão deliberada, nunca retry automático
    // silencioso sobre uma falha antiga).
    return { status: "already_in_flight" };
  }
}

export async function markOutboundSent(idempotencyKey: string, externalMessageId: string): Promise<void> {
  await admin
    .firestore()
    .collection(SENDS_COL)
    .doc(sanitizeDocId(idempotencyKey))
    .set({ status: "SENT", externalMessageId, reason: null, updatedAt: Date.now() }, { merge: true });
}

export async function markOutboundFailed(idempotencyKey: string, reason: string): Promise<void> {
  await admin
    .firestore()
    .collection(SENDS_COL)
    .doc(sanitizeDocId(idempotencyKey))
    .set({ status: "FAILED", externalMessageId: null, reason, updatedAt: Date.now() }, { merge: true });
}

// ── Lock de turno do cérebro — Fase 3.2 ────────────────────────────────────

const BRAIN_TURN_LOCKS_COL = "valeria_meta_brain_turn_locks";
/** Lock "travado" por mais tempo que isso é tratado como abandonado (crash/timeout do processo anterior) — nunca um deadlock permanente. */
const BRAIN_TURN_LOCK_STALE_MS = 60_000;

export type BrainTurnLockResult = { acquired: true } | { acquired: false; reason: "ALREADY_PROCESSING" };

/**
 * Lock otimista por conversa — garante que duas mensagens quase
 * simultâneas na MESMA conversa nunca disparam duas chamadas de IA
 * concorrentes (que poderiam gerar duas respostas conflitantes, ou duas
 * ferramentas de efeito disputando o mesmo estado). Reserva atômica via
 * `.create()` (mesmo padrão do resto deste arquivo) — nunca depende de
 * variável em memória, sobrevive a múltiplas instâncias.
 *
 * Conversas DIFERENTES nunca se bloqueiam entre si (chave é só a
 * conversa) — este lock não serializa o sistema inteiro, só uma conversa
 * de cada vez contra ela mesma.
 */
export async function acquireBrainTurnLock(conversationKey: string): Promise<BrainTurnLockResult> {
  const ref = admin.firestore().collection(BRAIN_TURN_LOCKS_COL).doc(sanitizeDocId(conversationKey));
  const now = Date.now();
  try {
    await ref.create({ conversationKey, acquiredAt: now });
    return { acquired: true };
  } catch {
    const snap = await ref.get();
    const data = snap.data() as { acquiredAt?: number } | undefined;
    if (data?.acquiredAt && now - data.acquiredAt > BRAIN_TURN_LOCK_STALE_MS) {
      // Lock abandonado (processo anterior crashou/travou) — libera e tenta de novo, uma única vez.
      await ref.delete().catch(() => undefined);
      try {
        await ref.create({ conversationKey, acquiredAt: now });
        return { acquired: true };
      } catch {
        return { acquired: false, reason: "ALREADY_PROCESSING" };
      }
    }
    return { acquired: false, reason: "ALREADY_PROCESSING" };
  }
}

export async function releaseBrainTurnLock(conversationKey: string): Promise<void> {
  await admin
    .firestore()
    .collection(BRAIN_TURN_LOCKS_COL)
    .doc(sanitizeDocId(conversationKey))
    .delete()
    .catch(() => undefined); // liberar é best-effort — se falhar, o lock expira sozinho via BRAIN_TURN_LOCK_STALE_MS.
}

/** Ordem de prioridade para nunca deixar um status fora de ordem regredir o estado já conhecido (ex.: "read" chegando antes de "delivered" por reordenação de rede). */
const STATUS_RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };

/** Decisão pura: dado o status já registrado e o status que acabou de chegar, decide se deve sobrescrever. `failed` é terminal e nunca é sobrescrito por um status "mais cedo". */
export function shouldApplyStatusTransition(currentStatus: string | null, incomingStatus: string): boolean {
  if (!currentStatus) return true;
  if (currentStatus === "failed") return false;
  const currentRank = STATUS_RANK[currentStatus] ?? 0;
  const incomingRank = STATUS_RANK[incomingStatus] ?? 0;
  return incomingRank >= currentRank;
}
