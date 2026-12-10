/**
 * commerce_yever/shopify_reconcile.ts — Shopify como fonte COMPLEMENTAR de reconciliação (PURO; não conectado).
 *
 * Observado na loja (somente leitura, 2026-12-10): pedidos pagos na Yever entram na Shopify pelo app custom
 * "Vitre - Yever", com status de pagamento (Pago / Pagamento pendente), cancelamento, atributos de nota (UTMs,
 * referring_site, installments) e tags com um número de 10 dígitos rotulado "Yever ID" no cliente.
 * NÃO comprovado: que esse número seja o `reference` do pedido Yever (pode ser id de cliente). Por isso o vínculo
 * só é aceito quando o número coincide EXATAMENTE com um `reference` já recebido da Yever E os itens (variant_id e
 * quantidade) batem — e mesmo assim só complementa o MESMO documento yv_<reference> (nunca cria um segundo pedido).
 *
 * Uso previsto: confirmar reembolso PARCIAL (que a doc da Yever não descreve) e divergências de status.
 * Sem permissão nova: requer read_orders num app já existente/autorizado — decisão pendente do lojista.
 */
import type { OrderDoc } from "./yever_state";

export interface ShopifyOrderLite {
  id: string; // gid ou id numérico
  tags: string[];
  displayFinancialStatus: "PENDING" | "AUTHORIZED" | "PARTIALLY_PAID" | "PAID" | "PARTIALLY_REFUNDED" | "REFUNDED" | "VOIDED" | "EXPIRED" | string;
  cancelledAt: string | null;
  totalRefundedCents: number;
  lines: Array<{ variantId: string; quantity: number }>;
}

export interface ShopifyMatch { reference: string; shopifyOrderId: string; financialStatus: string; cancelled: boolean; refundedCents: number; partialRefund: boolean }

export function matchShopifyOrder(s: ShopifyOrderLite, yever: Pick<OrderDoc, "reference" | "items">[]): ShopifyMatch | null {
  const refs = new Set(s.tags.map((t) => t.trim()).filter((t) => /^\d{10}$/.test(t)));
  for (const y of yever) {
    if (!refs.has(y.reference)) continue;
    const key = (l: { variantId: string; quantity: number }[]) => l.map((x) => `${x.variantId}:${x.quantity}`).sort().join(",");
    if (key(s.lines) !== key(y.items.map((i) => ({ variantId: i.variantId, quantity: i.quantity })))) continue;
    return {
      reference: y.reference, shopifyOrderId: s.id, financialStatus: s.displayFinancialStatus, cancelled: !!s.cancelledAt,
      refundedCents: Math.max(0, Math.round(s.totalRefundedCents || 0)),
      partialRefund: s.displayFinancialStatus === "PARTIALLY_REFUNDED",
    };
  }
  return null;
}
