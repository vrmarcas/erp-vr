/**
 * commerce_yever/yever_state.ts — estado do pedido (PURO). Upsert por `reference`, tolerante a eventos repetidos e
 * fora de ordem, conforme a doc oficial ("faça upsert por reference … a ordem de chegada não é garantida").
 *
 * Regras:
 *  - O snapshot só substitui o anterior se `updated_at` for MAIS NOVO (ou, se igual/ausente, se o status for de
 *    estágio posterior). Evento antigo que chega depois nunca reverte o estado.
 *  - "Pedido criado" ≠ compra paga. Webhook dizendo "paid" vira `everPaidClaimed` (alegado); só a confirmação pela API
 *    autenticada da Yever (`applyVerification`) torna `everPaid=true`, que é o que entra em receita.
 *  - refunded = reembolso INTEGRAL (a doc da Yever não descreve reembolso parcial; parcial só por fonte complementar).
 *  - charged_back = chargeback; canceled após pago = estorno total; canceled sem pagamento = pedido cancelado.
 */
import type { OrderStatus, YeverOrder, YeverOrderItem } from "./yever_payload";

export type Situacao =
  | "pedido_criado" | "pagamento_pendente" | "pagamento_informado_nao_verificado" | "pagamento_confirmado" | "pedido_cancelado"
  | "reembolso_integral" | "reembolso_parcial" | "chargeback";

export type VerificationState = "pendente" | "confirmado" | "divergente" | "indisponivel";

export interface OrderDoc {
  source: "yever";
  reference: string;
  cartReference: string | null;
  status: OrderStatus;
  situacao: Situacao;
  statusUpdatedAtMs: number | null;
  createdAtYever: number | null;
  paymentMethod: string | null;
  installments: number | null;
  items: YeverOrderItem[];
  amounts: YeverOrder["amounts"];
  utms: Record<string, string>;
  gaClientIdHash: string | null;
  hasRecoveryUrl: boolean;
  /** webhook disse "pago" alguma vez (NÃO é prova). */
  everPaidClaimed: boolean;
  /** pagamento confirmado pela API autenticada (é o que vale para receita). */
  everPaid: boolean;
  paidAtMs: number | null;
  refundedCents: number;
  chargebackCents: number;
  verification: { state: VerificationState; apiStatus: OrderStatus | null; checkedAtMs: number | null; attempts: number; reason: string | null };
  eventTypes: string[];
  firstSeenAtMs: number;
  lastEventAtMs: number;
}

const RANK: Record<OrderStatus, number> = { pending_payment: 0, paid: 1, refunded: 2, charged_back: 2, canceled: 2 };

export function situacaoOf(status: OrderStatus, everPaid: boolean): Situacao {
  switch (status) {
    case "pending_payment": return "pagamento_pendente";
    case "paid": return everPaid ? "pagamento_confirmado" : "pagamento_informado_nao_verificado"; // webhook não é prova
    case "refunded": return "reembolso_integral";
    case "charged_back": return "chargeback";
    case "canceled": return "pedido_cancelado";
  }
}

/** O snapshot recebido é mais novo do que o guardado? */
export function isNewer(prev: Pick<OrderDoc, "status" | "statusUpdatedAtMs"> | null, next: YeverOrder): boolean {
  if (!prev) return true;
  if (prev.statusUpdatedAtMs != null && next.updatedAtMs != null) {
    if (next.updatedAtMs !== prev.statusUpdatedAtMs) return next.updatedAtMs > prev.statusUpdatedAtMs;
  }
  return RANK[next.status] > RANK[prev.status];
}

/** Aplica um evento de pedido (webhook OU resposta da API) ao documento. Idempotente. */
export function applyOrderSnapshot(prev: OrderDoc | null, o: YeverOrder, eventType: string, now: number): OrderDoc {
  const base: OrderDoc = prev ?? {
    source: "yever", reference: o.reference, cartReference: o.cartReference, status: o.status, situacao: "pedido_criado",
    statusUpdatedAtMs: null, createdAtYever: o.createdAtMs, paymentMethod: o.paymentMethod, installments: o.installments,
    items: o.items, amounts: o.amounts, utms: o.utms, gaClientIdHash: o.gaClientIdHash, hasRecoveryUrl: o.hasRecoveryUrl,
    everPaidClaimed: false, everPaid: false, paidAtMs: null, refundedCents: 0, chargebackCents: 0,
    verification: { state: "pendente", apiStatus: null, checkedAtMs: null, attempts: 0, reason: null },
    eventTypes: [], firstSeenAtMs: now, lastEventAtMs: now,
  };
  const doc: OrderDoc = { ...base, eventTypes: Array.from(new Set([...base.eventTypes, eventType])).slice(0, 10), lastEventAtMs: now };
  if (o.status === "paid" || eventType === "order_paid") doc.everPaidClaimed = true;
  if (!prev || isNewer(prev, o)) {
    doc.status = o.status;
    doc.statusUpdatedAtMs = o.updatedAtMs ?? doc.statusUpdatedAtMs;
    doc.items = o.items; doc.amounts = o.amounts; doc.paymentMethod = o.paymentMethod; doc.installments = o.installments;
    doc.cartReference = o.cartReference ?? doc.cartReference;
    doc.createdAtYever = doc.createdAtYever ?? o.createdAtMs;
    doc.utms = Object.keys(o.utms).length ? o.utms : doc.utms;
    doc.gaClientIdHash = o.gaClientIdHash ?? doc.gaClientIdHash;
    // Novo snapshot muda o estado → precisa ser (re)confirmado pela API antes de valer financeiramente.
    if (prev && prev.status !== o.status && doc.verification.state === "confirmado") doc.verification = { ...doc.verification, state: "pendente", reason: "status_mudou" };
  }
  return finalize(doc);
}

/**
 * Resultado da consulta autenticada `GET /order/list?reference=` (fonte de verdade).
 * - api null (sem credencial/flag)     → "indisponivel": o pedido fica pendente de verificação (não entra em receita).
 * - pedido não encontrado na API        → "divergente".
 * - encontrado                          → o snapshot da API é aplicado e vira o estado confirmado.
 */
export function applyVerification(doc: OrderDoc, api: { available: false; reason: string } | { available: true; order: YeverOrder | null }, now: number): OrderDoc {
  const attempts = doc.verification.attempts + 1;
  if (!api.available) return finalize({ ...doc, verification: { state: "indisponivel", apiStatus: null, checkedAtMs: now, attempts, reason: api.reason } });
  if (!api.order || api.order.reference !== doc.reference) return finalize({ ...doc, verification: { state: "divergente", apiStatus: null, checkedAtMs: now, attempts, reason: "nao_encontrado_na_api" } });
  const merged = applyOrderSnapshot(doc, api.order, "api_check", now);
  // A API é a autoridade: seu status prevalece mesmo que o webhook tenha alegado outro.
  merged.status = api.order.status;
  merged.statusUpdatedAtMs = api.order.updatedAtMs ?? merged.statusUpdatedAtMs;
  merged.amounts = api.order.amounts; merged.items = api.order.items;
  const pagoNaApi = ["paid", "refunded", "charged_back"].includes(api.order.status);
  if (pagoNaApi && !merged.everPaid) { merged.everPaid = true; merged.paidAtMs = merged.paidAtMs ?? now; }
  merged.verification = { state: "confirmado", apiStatus: api.order.status, checkedAtMs: now, attempts, reason: null };
  return finalize(merged);
}

function finalize(d: OrderDoc): OrderDoc {
  const total = d.amounts.totalCents || 0;
  d.refundedCents = d.status === "refunded" && d.everPaid ? total : 0;
  d.chargebackCents = d.status === "charged_back" && d.everPaid ? total : 0;
  d.situacao = d.status === "canceled" && d.everPaid ? "reembolso_integral" : situacaoOf(d.status, d.everPaid);
  // Cartão "em análise" nasce pendente: é pedido criado, não Pix/boleto aguardando pagamento.
  if (d.status === "pending_payment" && d.paymentMethod === "credit_card") d.situacao = "pedido_criado";
  return d;
}

/** Receita líquida confirmada do pedido (centavos): só pedidos com pagamento confirmado pela API. */
export function netPaidCents(d: OrderDoc): number {
  if (!d.everPaid || d.verification.state !== "confirmado") return 0;
  if (d.status === "canceled") return 0;
  return Math.max(0, (d.amounts.totalCents || 0) - d.refundedCents - d.chargebackCents);
}
