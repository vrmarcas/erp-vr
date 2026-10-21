/**
 * meta_human_message_flow.ts — Fase 3.6C (2026-10-21).
 *
 * Orquestração SIMULADA (nunca chama `meta_message_sender.ts`/Graph API
 * real, nunca é invocada pelo `meta_webhook.ts` publicado nesta fase) que
 * une a ponte de identidade (Fase 3.6B) com o controle humano
 * (`meta_human_control.ts`) e o histórico real (`atendimentos/{id}/mensagens`)
 * — prova, com Firestore Emulator, que o contrato funciona ponta a ponta
 * antes de qualquer wiring real no webhook.
 *
 * DOIS FLUXOS, estruturalmente separados (nunca um caminho de código
 * compartilhado entre eles — a resposta humana NUNCA pode ser disparada
 * pelo mecanismo automático da IA, e vice-versa):
 *  - `processInboundMetaMessageSimulated` — mensagem do CLIENTE chega →
 *    talvez a IA responda (se `modoAtendimento==="valeria"` no momento
 *    exato do envio, não só no início do processamento).
 *  - `recordHumanReplyFromErp` — funcionário responde pelo ERP → exige
 *    `modoAtendimento==="humano"` (mesma pré-condição de
 *    `atdEnviarMensagemHumano` no Chatvolt), idempotente por `requestId`.
 */
import { resolveOrCreateIdentity, recordInboundMessageOnRealAtendimento, recordOutboundMessageOnRealAtendimento, markOutboundMessageDeliveryStatus, ATENDIMENTOS_COL } from "./meta_identity_bridge";
import { computeEffectiveControlMode, authorizeAutomaticSend, type Funcionario } from "./meta_human_control";
import { reserveInboundEvent, acquireBrainTurnLock, releaseBrainTurnLock, reserveOutboundSend, markOutboundSent, markOutboundFailed } from "./meta_idempotency";
import type { TrustedExecutionContext } from "./meta_brain_execution_context";
import * as admin from "firebase-admin";

export interface SimulatedInboundEvent {
  context: TrustedExecutionContext;
  externalMessageId: string;
  text: string | null;
  attachments?: Array<Record<string, unknown>>;
  timestampMs: number;
}

export interface GeneratedReply {
  text: string;
}

export type GenerateReplyFn = (evt: SimulatedInboundEvent) => Promise<GeneratedReply | null>;

export interface SimulatedProviderSendResult {
  accepted: boolean;
  providerMessageId: string | null;
}

/** Nunca a Graph API real — injetado só para que os cenários de "falha de envio"/"confirmação tardia" sejam testáveis sem rede. */
export type SimulatedSenderFn = (opts: { to: string; text: string }) => Promise<SimulatedProviderSendResult>;

export interface ProcessInboundDeps {
  generateReply: GenerateReplyFn;
  simulatedSender: SimulatedSenderFn;
}

export type ProcessInboundOutcome =
  | { outcome: "duplicate_event" }
  | { outcome: "skipped_human_in_control" }
  | { outcome: "skipped_concurrent_turn" }
  | { outcome: "no_reply" }
  | { outcome: "discarded_human_took_over"; reason: string }
  | { outcome: "sent"; messageDocId: string; providerMessageId: string | null }
  | { outcome: "send_failed"; messageDocId: string }
  | { outcome: "identity_unresolved" };

/**
 * Processa UMA mensagem inbound simulada ponta a ponta. A checagem de
 * `modoAtendimento` acontece DUAS vezes, nunca uma só: (1) logo depois de
 * resolver a identidade, para nem começar a gerar uma resposta se o
 * humano já estiver no controle; (2) via `authorizeAutomaticSend`,
 * IMEDIATAMENTE antes do envio simulado — a única checagem que realmente
 * importa para a seção 3 do pedido ("não confie apenas numa checagem
 * feita no começo"), porque entre (1) e o envio pode ter passado tempo
 * suficiente para um funcionário assumir a conversa.
 */
export async function processInboundMetaMessageSimulated(evt: SimulatedInboundEvent, deps: ProcessInboundDeps): Promise<ProcessInboundOutcome> {
  const dedupeKey = `meta_human_flow_inbound:${evt.context.conversationId}:${evt.externalMessageId}`;
  const reserved = await reserveInboundEvent(dedupeKey, { kind: "inbound_message", phoneNumberId: evt.context.phoneNumberId });
  if (!reserved.reserved) return { outcome: "duplicate_event" };

  const identity = await resolveOrCreateIdentity(evt.context, { isInboundCustomerMessage: true });
  if (!identity.ok) return { outcome: "identity_unresolved" };
  const { atendimentoId, organizationId } = identity.record;

  await recordInboundMessageOnRealAtendimento(atendimentoId, {
    externalMessageId: evt.externalMessageId,
    text: evt.text,
    attachments: evt.attachments ?? [],
    timestampMs: evt.timestampMs,
  });

  const atdSnap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  const mode = computeEffectiveControlMode(atdSnap.data() ?? {});
  if (mode === "HUMANO_ASSUMIU") return { outcome: "skipped_human_in_control" };

  // Mesmo lock de turno (fencing) já usado pelo cérebro real — nunca duas
  // gerações concorrentes na MESMA conversa (dedup de "mensagens
  // simultâneas").
  const lock = await acquireBrainTurnLock(evt.context.conversationId);
  if (!lock.acquired) return { outcome: "skipped_concurrent_turn" };

  try {
    const generated = await deps.generateReply(evt);
    if (!generated || !generated.text.trim()) return { outcome: "no_reply" };

    // GATE FINAL — relê o atendimento FRESCO agora, nunca reaproveita
    // `atdSnap` de cima (que pode estar desatualizado pelo tempo gasto em
    // `generateReply`).
    const authorization = await authorizeAutomaticSend(atendimentoId);
    if (!authorization.authorized) {
      return { outcome: "discarded_human_took_over", reason: authorization.reason };
    }

    const { messageDocId } = await recordOutboundMessageOnRealAtendimento(atendimentoId, organizationId, {
      idempotencyKey: `${atendimentoId}_${evt.externalMessageId}_reply`,
      text: generated.text,
      origem: "valeria",
      deliveryStatus: "pending",
    });

    const sendResult = await deps.simulatedSender({ to: evt.context.from, text: generated.text });
    await markOutboundMessageDeliveryStatus(atendimentoId, messageDocId, {
      status: sendResult.accepted ? "sent" : "failed",
      providerMessageId: sendResult.providerMessageId,
      organizationId,
      text: generated.text,
    });

    return sendResult.accepted ? { outcome: "sent", messageDocId, providerMessageId: sendResult.providerMessageId } : { outcome: "send_failed", messageDocId };
  } finally {
    await releaseBrainTurnLock(evt.context.conversationId, lock.token);
  }
}

export type HumanReplyResult =
  | { ok: true; alreadyProcessed: boolean; messageDocId: string }
  | { ok: false; reason: "NOT_FOUND" | "NOT_IN_HUMAN_CONTROL" };

/**
 * Resposta de um funcionário pelo ERP — mesma pré-condição do
 * `atdEnviarMensagemHumano` real (Chatvolt): exige `modoAtendimento==="humano"`
 * (o funcionário precisa ter assumido antes). Idempotente pelo MESMO
 * ledger de envio (`valeria_meta_sends`) já usado pelo canal Meta — uma
 * segunda chamada com o mesmo `requestId` nunca duplica a mensagem.
 * Estruturalmente nunca pode ser disparada pelo mecanismo automático da
 * IA (nenhuma chamada a esta função existe em `processInboundMetaMessageSimulated`
 * nem em qualquer caminho do cérebro).
 */
export async function recordHumanReplyFromErp(atendimentoId: string, texto: string, funcionario: Funcionario, requestId: string, organizationId: string): Promise<HumanReplyResult> {
  const atdSnap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  if (!atdSnap.exists) return { ok: false, reason: "NOT_FOUND" };
  const mode = computeEffectiveControlMode(atdSnap.data() ?? {});
  if (mode !== "HUMANO_ASSUMIU") return { ok: false, reason: "NOT_IN_HUMAN_CONTROL" };

  const idempotencyKey = `meta_human_reply:${atendimentoId}:${requestId}`;
  const reserve = await reserveOutboundSend(idempotencyKey);
  if (reserve.status !== "reserved") return { ok: true, alreadyProcessed: true, messageDocId: `pending_${idempotencyKey}` };

  const { messageDocId } = await recordOutboundMessageOnRealAtendimento(atendimentoId, organizationId, {
    idempotencyKey,
    text: texto,
    origem: "humano",
    actorId: funcionario.uid,
    actorName: funcionario.nome,
    // Nesta fase o envio real à Meta nunca acontece (restrição explícita
    // da rodada) — a mensagem fica honestamente "pending", nunca "sent",
    // até que uma futura fase conecte o envio real e confirme.
    deliveryStatus: "pending",
  });
  await markOutboundSent(idempotencyKey, messageDocId);

  return { ok: true, alreadyProcessed: false, messageDocId };
}
