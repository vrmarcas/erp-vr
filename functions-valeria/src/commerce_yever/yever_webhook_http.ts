/**
 * commerce_yever/yever_webhook_http.ts — `valeriaYeverWebhook`: recebe, valida, registra e processa os webhooks
 * oficiais da Yever (pedido e carrinho abandonado). Fase 3.1 — DESLIGADO por padrão (flag `features.yeverEvents`).
 *
 * Segurança:
 *  - Autenticação oficial da Yever = campo `token` no corpo (sem HMAC). Comparação em tempo constante contra o
 *    secret YEVER_WEBHOOK_TOKEN (Secret Manager). Token nunca é logado, gravado nem devolvido.
 *  - Como não há assinatura, a notificação NUNCA basta para receita: com `paymentReconciliation` o estado é
 *    confirmado na API autenticada (GET /order/list?reference=); sem ela o pedido fica "pendente de verificação".
 *  - Corpo ≤ 256 KB, só POST JSON, rate limit por IP (e mais restrito para token inválido), validação estrita.
 *  - Idempotência por event_id (ledger `valeria_commerce_events`); reprocessa se a tentativa anterior falhou.
 *  - Fora de ordem: upsert por reference com comparação de updated_at (yever_state.ts).
 *  - Falhas registradas em `valeria_commerce_failures` (só código e ids técnicos; nunca o corpo).
 *  - Erro transitório (Firestore/API) → 503: a Yever reenvia (até 5 tentativas; doc oficial).
 *  - Nenhum dado pessoal do comprador é persistido (yever_payload.ts faz a minimização).
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import * as crypto from "crypto";
import { loadWebConfig } from "../web_channel/web_config";
import { hashIp, hitRateLimit } from "../web_channel/web_session";
import { ATENDIMENTOS_COL, recordCommerceEvent } from "../web_channel/web_atendimento_store";
import { MAX_BODY_BYTES, parseEnvelope, parseWebhook, type YeverCart, type YeverOrder } from "./yever_payload";
import { applyOrderSnapshot, applyVerification, type OrderDoc } from "./yever_state";
import { fetchOrderByReference, RetryableApiError, type FetchLike, type ApiResult } from "./yever_api";
import { attributeOrder, classifyRecovery, type Interacao, type AtendimentoRef } from "./attribution";

export const YEVER_WEBHOOK_SECRET = "YEVER_WEBHOOK_TOKEN";
export const YEVER_API_SECRET = "YEVER_API_TOKEN";
export const ORDERS_COL = "valeria_web_orders";
export const CARTS_COL = "valeria_commerce_carts";
export const LEDGER_COL = "valeria_commerce_events";
export const FAILURES_COL = "valeria_commerce_failures";
const LEDGER_RETENTION_MS = 90 * 86400_000;

type Req = functions.https.Request;
type Res = functions.Response;

export interface YeverDeps {
  now: () => number;
  webhookToken: () => string | undefined;
  apiToken: () => string | undefined;
  apiBaseUrl: () => string | undefined;
  fetchImpl?: FetchLike;
}

export const defaultDeps: YeverDeps = {
  now: () => Date.now(),
  webhookToken: () => process.env[YEVER_WEBHOOK_SECRET],
  apiToken: () => process.env[YEVER_API_SECRET],
  // URL alternativa SÓ no emulador (testes com API falsa); em produção é sempre a oficial.
  apiBaseUrl: () => (process.env.FUNCTIONS_EMULATOR === "true" ? process.env.VALERIA_YEVER_API_BASE_URL : undefined),
};

const db = () => admin.firestore();
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** Comparação em tempo constante (hash antes, para tamanhos iguais). */
export function tokenMatches(received: string, expected: string | undefined): boolean {
  if (!expected || expected.length < 32) return false;
  const a = crypto.createHash("sha256").update(received, "utf8").digest();
  const b = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

function clientIp(req: Req): string {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return xff || req.ip || "0.0.0.0";
}

async function logFailure(code: string, extra: Record<string, unknown>, now: number): Promise<void> {
  try { await db().collection(FAILURES_COL).add({ code, ...extra, createdAt: now, retencaoAte: now + LEDGER_RETENTION_MS }); } catch { /* não bloqueia */ }
}

export async function handleYeverWebhook(req: Req, res: Res, deps: YeverDeps = defaultDeps): Promise<void> {
  res.set("Cache-Control", "no-store");
  if (req.method !== "POST") { res.status(405).json({ ok: false }); return; }
  const now = deps.now();
  const raw = (req as unknown as { rawBody?: Buffer }).rawBody;
  if (raw && raw.length > MAX_BODY_BYTES) { res.status(413).json({ ok: false }); return; }
  const ctype = String(req.headers["content-type"] || "");
  if (!/application\/json/i.test(ctype)) { res.status(415).json({ ok: false }); return; }

  const cfg = await loadWebConfig(now);
  const f = cfg.features;
  // Desligado: não grava NADA (nem ledger). 204 = a Yever não reenvia.
  if (!f.yeverEvents) { res.status(204).send(""); return; }

  const ipHash = hashIp(clientIp(req), now);
  if (!(await hitRateLimit(`yever_${ipHash}`, 60_000, 300, now))) { res.status(429).json({ ok: false }); return; }

  const expected = deps.webhookToken();
  if (!expected) { await logFailure("SEM_SECRET_WEBHOOK", {}, now); res.status(503).json({ ok: false }); return; }

  const env = parseEnvelope(req.body);
  if (!env) { await logFailure("ENVELOPE_INVALIDO", { ipHash }, now); res.status(400).json({ ok: false, code: "INVALID" }); return; }
  if (!tokenMatches(env.token, expected)) {
    // Token inválido: limite bem mais restrito por IP (20 em 10 min) contra tentativa e erro.
    if (!(await hitRateLimit(`yever_bad_${ipHash}`, 600_000, 20, now))) { res.status(429).json({ ok: false }); return; }
    await logFailure("TOKEN_INVALIDO", { ipHash, eventType: env.eventType.slice(0, 40) }, now);
    res.status(401).json({ ok: false });
    return;
  }

  const parsed = parseWebhook(req.body);
  const eventKey = sha(env.eventId).slice(0, 40);
  if (!parsed.ok) {
    if (parsed.code === "UNSUPPORTED_EVENT") { res.status(200).json({ ok: true, ignored: true }); return; }
    await logFailure("PAYLOAD_INVALIDO", { eventKey, eventType: env.eventType.slice(0, 40), detalhe: parsed.code }, now);
    res.status(400).json({ ok: false, code: "INVALID" });
    return;
  }

  // Idempotência: event_id repetido = mesmo evento (doc oficial). Reprocessa só se a tentativa anterior não concluiu.
  const ledgerRef = db().collection(LEDGER_COL).doc(eventKey);
  const claim = await db().runTransaction(async (tx) => {
    const s = await tx.get(ledgerRef);
    if (s.exists && s.get("state") === "processado") return "duplicado" as const;
    const attempts = (s.exists ? Number(s.get("attempts")) || 0 : 0) + 1;
    tx.set(ledgerRef, {
      eventType: parsed.eventType, entity: parsed.kind,
      reference: parsed.kind === "order" ? parsed.order.reference : parsed.cart.reference,
      state: "processando", attempts, receivedAt: s.exists ? s.get("receivedAt") : now, lastAttemptAt: now,
      retencaoAte: now + LEDGER_RETENTION_MS,
    }, { merge: true });
    return "novo" as const;
  });
  if (claim === "duplicado") { res.status(200).json({ ok: true, duplicate: true }); return; }

  try {
    const result = parsed.kind === "order"
      ? await processOrder(parsed.order, parsed.eventType, cfg.features, deps, now)
      : await processCart(parsed.cart, cfg.features, now);
    await ledgerRef.set({ state: "processado", result, processedAt: deps.now() }, { merge: true });
    res.status(200).json({ ok: true });
  } catch (e) {
    const retry = e instanceof RetryableApiError;
    await ledgerRef.set({ state: retry ? "erro_retentavel" : "erro", lastError: retry ? (e as Error).message : "interno" }, { merge: true });
    await logFailure(retry ? "API_TRANSITORIA" : "PROCESSAMENTO", { eventKey }, now);
    console.error("[valeriaYeverWebhook] falha ao processar evento", eventKey.slice(0, 12), retry ? "(retentável)" : "");
    res.status(503).json({ ok: false });
  }
}

type Flags = { paymentReconciliation: boolean; attributionItem: boolean; attributionJourney: boolean; abandonmentDetection: boolean };

export async function processOrder(o: YeverOrder, eventType: string, f: Flags, deps: YeverDeps, now: number): Promise<string> {
  const ref = db().collection(ORDERS_COL).doc(`yv_${o.reference}`);
  const doc = await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const next = applyOrderSnapshot(s.exists ? (s.data() as OrderDoc) : null, o, eventType, now);
    tx.set(ref, { ...next, retencaoAte: now + 5 * 365 * 86400_000 }, { merge: false });
    return next;
  });

  // Confirmação financeira pela API autenticada (só quando a flag está ligada e o estado ainda não foi confirmado).
  let current = doc;
  if (f.paymentReconciliation && doc.verification.state !== "confirmado") {
    const api: ApiResult = await fetchOrderByReference(o.reference, { token: deps.apiToken(), baseUrl: deps.apiBaseUrl(), isEmulator: process.env.FUNCTIONS_EMULATOR === "true", fetchImpl: deps.fetchImpl });
    current = await db().runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const v = applyVerification(s.data() as OrderDoc, api, deps.now());
      tx.set(ref, v, { merge: true });
      return v;
    });
  }

  if (current.everPaid && current.verification.state === "confirmado" && (f.attributionItem || f.attributionJourney)) {
    await attributeAndRecord(ref, current, f, deps.now());
  }
  if (f.abandonmentDetection && current.cartReference && current.everPaid) {
    await linkRecoveredCart(ref, current, deps.now());
  }
  return `order:${current.situacao}:${current.verification.state}`;
}

async function attributeAndRecord(ref: FirebaseFirestore.DocumentReference, order: OrderDoc, f: Flags, now: number): Promise<void> {
  const tags = Array.from(new Set(order.items.flatMap((i) => i.valeriaTags)));
  const tagOwners: Record<string, AtendimentoRef | null> = {};
  for (const tag of tags.slice(0, 5)) {
    const prefix = tag.slice(4);
    const q = await db().collection(ATENDIMENTOS_COL).where("webSessionHash", ">=", prefix).where("webSessionHash", "<", prefix + "").limit(1).get();
    tagOwners[tag] = q.empty ? null : { atendimentoId: q.docs[0].id, isTeste: q.docs[0].get("isTeste") === true };
  }
  const interacoes: Interacao[] = [];
  const atdIds = Object.values(tagOwners).filter((x): x is AtendimentoRef => !!x).map((x) => x.atendimentoId);
  const addEvents = async (q: FirebaseFirestore.Query) => {
    const s = await q.limit(200).get();
    for (const d of s.docs) {
      const t = d.get("type");
      if (t !== "cart_add" && t !== "checkout_click") continue;
      interacoes.push({ atendimentoId: d.get("atendimentoId"), isTeste: d.get("isTeste") === true, type: t, createdAtMs: Number(d.get("createdAt")) || 0, cartTokenHash: d.get("cartTokenHash") ?? null, gaClientIdHash: d.get("gaClientIdHash") ?? null, variantId: d.get("variantId") ?? null });
    }
  };
  if (atdIds.length) await addEvents(db().collection("valeria_web_events").where("atendimentoId", "in", atdIds.slice(0, 10)));
  if (order.gaClientIdHash) await addEvents(db().collection("valeria_web_events").where("gaClientIdHash", "==", order.gaClientIdHash));
  // Camada 2: identificador de carrinho no pedido — a Yever ainda não documenta/comprova; adaptador retorna null.
  const orderCartTokenHash = journeyKeyFromOrder(order);
  const result = attributeOrder({ order, tagOwners, orderCartTokenHash, interacoes, enabled: { item: f.attributionItem, journey: f.attributionJourney } });
  await ref.set({ attribution: { ...result, decididoEm: now } }, { merge: true });
  if (result.nivel === "confirmada" && result.atendimentoId) {
    await recordCommerceEvent(result.atendimentoId, {
      type: "assisted_order", dedupeId: `yv_${order.reference}`, isTeste: false,
      data: { orderRef: `yv_${order.reference}`, mecanismo: result.mecanismo, orderTotalCents: order.amounts.totalCents, taggedItemsCents: result.taggedItemsCents },
      counters: { assistedOrders: 1 },
    }, now);
  }
}

/** ADAPTADOR (pendente de confirmação da Yever): de onde viria o identificador do carrinho Shopify no pedido. */
export function journeyKeyFromOrder(_order: OrderDoc): string | null {
  return null;
}

async function linkRecoveredCart(ref: FirebaseFirestore.DocumentReference, order: OrderDoc, now: number): Promise<void> {
  const cartRef = db().collection(CARTS_COL).doc(`yv_${order.cartReference}`);
  const cs = await cartRef.get();
  if (!cs.exists) return;
  const cart = cs.data() as { reference: string; abandonedAtMs: number | null; valeriaRecoveryActionAtMs?: number | null };
  const attr = (await ref.get()).get("attribution") ?? { nivel: "nao_atribuida", mecanismo: null, atendimentoId: null, taggedItemsCents: 0, itensComMarca: 0, janelaDias: 7, motivo: "" };
  const rec = classifyRecovery(order, { reference: cart.reference, abandonedAtMs: cart.abandonedAtMs }, cart.valeriaRecoveryActionAtMs ?? null, attr);
  if (!rec) return;
  await ref.set({ recovered: { ...rec, em: now } }, { merge: true });
  await cartRef.set({ recuperado: { orderRef: `yv_${order.reference}`, tipo: rec.tipo, em: now } }, { merge: true });
}

export async function processCart(c: YeverCart, f: Flags, now: number): Promise<string> {
  if (!f.abandonmentDetection) return "cart:ignorado_flag";
  const ref = db().collection(CARTS_COL).doc(`yv_${c.reference}`);
  await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const prev = s.exists ? s.data() : null;
    tx.set(ref, {
      source: "yever", reference: c.reference,
      lastStep: c.lastStep, orderStatus: c.orderStatus, totalCents: c.totalCents, variantIds: c.variantIds,
      abandonedAt: prev?.abandonedAt ?? c.abandonedAtMs ?? now, abandonedAtMs: prev?.abandonedAtMs ?? c.abandonedAtMs ?? now,
      cardRefused: c.lastStep === "card_refused" || prev?.cardRefused === true,
      hasRecoveryUrl: c.hasRecoveryUrl, utms: c.utms,
      firstSeenAt: prev?.firstSeenAt ?? now, updatedAt: now, retencaoAte: now + 180 * 86400_000,
    }, { merge: true });
  });
  // Pedido pago já existente para este carrinho → abandono seguido de compra (não prova perda nem recuperação pela ValerIA).
  const paid = await db().collection(ORDERS_COL).where("cartReference", "==", c.reference).limit(1).get();
  if (!paid.empty && paid.docs[0].get("everPaid") === true) {
    await ref.set({ recuperado: { orderRef: paid.docs[0].id, tipo: "nativa_ou_espontanea", em: now } }, { merge: true });
  }
  return `cart:${c.lastStep ?? "desconhecida"}`;
}

export function buildValeriaYeverWebhook() {
  return functions
    .runWith({ secrets: [YEVER_WEBHOOK_SECRET, YEVER_API_SECRET], timeoutSeconds: 30, memory: "256MB", maxInstances: 3 })
    .https.onRequest((req, res) => handleYeverWebhook(req, res));
}

/** Endpoint dedicado do webhook Yever (sem CORS; servidor-a-servidor). Desligado por flag até aprovação. */
export const valeriaYeverWebhook = buildValeriaYeverWebhook();
