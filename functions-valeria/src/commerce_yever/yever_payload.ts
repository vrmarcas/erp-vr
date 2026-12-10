/**
 * commerce_yever/yever_payload.ts — validação ESTRITA dos webhooks oficiais da Yever (PURO, sem I/O).
 *
 * Fonte: https://docs.yever.com.br/developers/index.html (seções "Webhook", "Pedidos", "Carrinho abandonado").
 *  - Envelope: token ([a-zA-Z0-9]{64}, "usado para validar que a requisição veio da Yever"), event_type, event_id (uuid,
 *    igual em todas as tentativas de reenvio — chave de deduplicação).
 *  - Pedido: order_created | order_updated | order_paid | order_sent; status pending_payment | paid | refunded |
 *    charged_back | canceled. "Faça upsert por reference … a ordem de chegada não é garantida."
 *  - Carrinho: cart_abandoned (só com nome do cliente preenchido); last_step client|delivery|shipment|payment|card_refused|order.
 *
 * MINIMIZAÇÃO: o resultado NUNCA contém cliente, documento, telefone, e-mail, endereço, rastreio, códigos/URLs de Pix,
 * boleto, pagamento ou checkout. Só o necessário para estado financeiro e atribuição. O token é devolvido à parte
 * (para comparação) e nunca é gravado.
 */

export const ORDER_EVENTS = ["order_created", "order_updated", "order_paid", "order_sent"] as const;
export const CART_EVENTS = ["cart_abandoned"] as const;
export const ORDER_STATUSES = ["pending_payment", "paid", "refunded", "charged_back", "canceled"] as const;
export const CART_STEPS = ["client", "delivery", "shipment", "payment", "card_refused", "order"] as const;
export type OrderEvent = (typeof ORDER_EVENTS)[number];
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type CartStep = (typeof CART_STEPS)[number];

/** Limite de corpo aceito pelo endpoint (pedido com muitos itens cabe com folga). */
export const MAX_BODY_BYTES = 256 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9]{64}$/;
const ORDER_REF = /^\d{10}$/; // doc: [0-9]{10}
const ID_NUM = /^\d{1,20}$/;

export interface Envelope { token: string; eventType: string; eventId: string }

export interface YeverOrderItem { productId: string | null; variantId: string; quantity: number; unitCents: number; lineCents: number; isOrderBump: boolean; valeriaTags: string[] }
export interface YeverOrder {
  reference: string;
  cartReference: string | null;
  status: OrderStatus;
  paymentMethod: "pix" | "billet" | "credit_card" | null;
  installments: number | null;
  items: YeverItemsSummary;
  amounts: { productsCents: number; discountsCents: number; shippingCents: number; shippingDiscountCents: number; totalCents: number };
  createdAtMs: number | null;
  updatedAtMs: number | null;
  utms: Record<string, string>;
  /** sha256 do ga_client_id — só como indício complementar ("possível"), nunca prova. */
  gaClientIdHash: string | null;
  hasRecoveryUrl: boolean;
}
export type YeverItemsSummary = YeverOrderItem[];

export interface YeverCart {
  reference: string;
  lastStep: CartStep | null;
  orderStatus: OrderStatus | null;
  totalCents: number | null;
  variantIds: string[];
  abandonedAtMs: number | null;
  hasRecoveryUrl: boolean;
  utms: Record<string, string>;
}

export type Parsed =
  | { ok: true; envelope: Envelope; kind: "order"; eventType: OrderEvent; order: YeverOrder }
  | { ok: true; envelope: Envelope; kind: "cart"; eventType: "cart_abandoned"; cart: YeverCart }
  | { ok: false; code: "INVALID_ENVELOPE" | "UNSUPPORTED_EVENT" | "INVALID_ORDER" | "INVALID_CART" };

export function parseEnvelope(raw: unknown): Envelope | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.token !== "string" || !TOKEN.test(o.token)) return null;
  if (typeof o.event_type !== "string" || o.event_type.length > 40) return null;
  if (typeof o.event_id !== "string" || !UUID.test(o.event_id)) return null;
  return { token: o.token, eventType: o.event_type, eventId: o.event_id.toLowerCase() };
}

export function parseWebhook(raw: unknown): Parsed {
  const envelope = parseEnvelope(raw);
  if (!envelope) return { ok: false, code: "INVALID_ENVELOPE" };
  const o = raw as Record<string, unknown>;
  if ((ORDER_EVENTS as readonly string[]).includes(envelope.eventType)) {
    const order = parseOrder(o);
    return order ? { ok: true, envelope, kind: "order", eventType: envelope.eventType as OrderEvent, order } : { ok: false, code: "INVALID_ORDER" };
  }
  if (envelope.eventType === "cart_abandoned") {
    const cart = parseCart(o);
    return cart ? { ok: true, envelope, kind: "cart", eventType: "cart_abandoned", cart } : { ok: false, code: "INVALID_CART" };
  }
  return { ok: false, code: "UNSUPPORTED_EVENT" }; // cashback/assinatura: fora do escopo (ignorados com 2xx)
}

/** Reais (número com até 2 casas) → centavos inteiros. Inválido → null. */
export function toCents(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 10_000_000) return null;
  return Math.round(v * 100);
}
const cents0 = (v: unknown): number => (v == null ? 0 : toCents(v) ?? NaN);

/** "2022-12-09 05:46:59" — a doc não informa fuso; tratado como horário de Brasília (UTC-3). Ver PENDÊNCIAS Yever. */
export function parseYeverDate(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}-03:00`);
  return Number.isFinite(ms) ? ms : null;
}

function parseUtms(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const k of ["source", "campaign", "medium", "content", "term"]) {
    const x = (v as Record<string, unknown>)[k];
    if (typeof x === "string" && x.trim()) out[k] = x.trim().slice(0, 200);
  }
  return out;
}

function sha256Hex(s: string): string {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require("crypto").createHash("sha256").update(s).digest("hex");
}

/**
 * Marca `_valeria` em um item do pedido. A documentação da Yever NÃO descreve propriedades de item — este adaptador só
 * lê campos que existirem (`properties` como objeto ou lista {name,value}); enquanto a Yever não confirmar, retorna [].
 * Ver PENDÊNCIAS Yever (preservação das propriedades dos itens da Shopify).
 */
export function extractValeriaTags(item: Record<string, unknown>): string[] {
  const tags = new Set<string>();
  const ok = (v: unknown) => typeof v === "string" && /^vlr_[a-f0-9]{16}$/.test(v);
  const props = item.properties;
  if (props && typeof props === "object" && !Array.isArray(props)) {
    const v = (props as Record<string, unknown>)._valeria;
    if (ok(v)) tags.add(v as string);
  } else if (Array.isArray(props)) {
    for (const p of props.slice(0, 30)) {
      const o = p as Record<string, unknown> | null;
      if (o && o.name === "_valeria" && ok(o.value)) tags.add(o.value as string);
    }
  }
  return [...tags];
}

export function parseOrder(o: Record<string, unknown>): YeverOrder | null {
  const reference = typeof o.reference === "string" ? o.reference : typeof o.reference === "number" ? String(o.reference) : "";
  if (!ORDER_REF.test(reference)) return null;
  if (typeof o.status !== "string" || !(ORDER_STATUSES as readonly string[]).includes(o.status)) return null;
  const cartReference = typeof o.cart_reference === "string" && UUID.test(o.cart_reference) ? o.cart_reference.toLowerCase() : null;
  if (!Array.isArray(o.products) || o.products.length === 0 || o.products.length > 200) return null;
  const items: YeverOrderItem[] = [];
  for (const p of o.products) {
    const it = p as Record<string, unknown> | null;
    if (!it || typeof it !== "object") return null;
    const variantId = it.variant_id == null ? "" : String(it.variant_id);
    const qty = typeof it.quantity === "number" ? it.quantity : NaN;
    const unit = toCents(it.price);
    if (!ID_NUM.test(variantId) || !Number.isInteger(qty) || qty < 1 || qty > 9999 || unit === null) return null;
    const productId = it.product_id == null ? null : ID_NUM.test(String(it.product_id)) ? String(it.product_id) : null;
    items.push({ productId, variantId, quantity: qty, unitCents: unit, lineCents: unit * qty, isOrderBump: it.is_order_bump === 1 || it.is_order_bump === true, valeriaTags: extractValeriaTags(it) });
  }
  const productsCents = cents0(o.price_subtotal);
  const shippingCents = cents0(o.price_shipment);
  const shippingDiscountCents = cents0(o.price_shipment_discount);
  const discountsCents = cents0(o.price_coupon_discount) + cents0(o.price_offer_discount) + cents0(o.price_bxgy_discount) + cents0(o.price_payment_discount);
  const totalCents = toCents(o.price_total);
  if ([productsCents, shippingCents, shippingDiscountCents, discountsCents].some((x) => !Number.isFinite(x)) || totalCents === null) return null;
  const pm = o.payment_method === "pix" || o.payment_method === "billet" || o.payment_method === "credit_card" ? o.payment_method : null;
  const inst = typeof o.installments === "number" && Number.isInteger(o.installments) && o.installments >= 1 && o.installments <= 24 ? o.installments : null;
  const mt = o.marketing_tracking && typeof o.marketing_tracking === "object" && !Array.isArray(o.marketing_tracking) ? (o.marketing_tracking as Record<string, unknown>) : {};
  // 2026-12-10 (decisão): identificadores do Google Analytics DESATIVADOS — nem o hash é guardado (sem atribuição
  // probabilística). O campo marketing_tracking é ignorado por inteiro.
  void mt; void sha256Hex;
  const ga: string | null = null;
  return {
    reference, cartReference, status: o.status as OrderStatus, paymentMethod: pm, installments: inst, items,
    amounts: { productsCents, discountsCents, shippingCents, shippingDiscountCents, totalCents },
    createdAtMs: parseYeverDate(o.created_at), updatedAtMs: parseYeverDate(o.updated_at),
    utms: parseUtms(o.utms), gaClientIdHash: ga,
    hasRecoveryUrl: typeof o.checkout_url === "string" && o.checkout_url.length > 0,
  };
}

export function parseCart(o: Record<string, unknown>): YeverCart | null {
  const reference = typeof o.reference === "string" && UUID.test(o.reference) ? o.reference.toLowerCase() : null;
  if (!reference) return null;
  const lastStep = typeof o.last_step === "string" && (CART_STEPS as readonly string[]).includes(o.last_step) ? (o.last_step as CartStep) : null;
  const orderStatus = typeof o.order_status === "string" && (ORDER_STATUSES as readonly string[]).includes(o.order_status) ? (o.order_status as OrderStatus) : null;
  const variantIds: string[] = [];
  if (Array.isArray(o.products)) for (const p of o.products.slice(0, 200)) {
    const v = p && typeof p === "object" ? (p as Record<string, unknown>).variant_id : null;
    if (v != null && ID_NUM.test(String(v))) variantIds.push(String(v));
  }
  return {
    reference, lastStep, orderStatus, totalCents: toCents(o.price_total), variantIds,
    abandonedAtMs: parseYeverDate(o.abandoned_at), hasRecoveryUrl: typeof o.checkout_url === "string" && o.checkout_url.length > 0,
    utms: parseUtms(o.utms),
  };
}
