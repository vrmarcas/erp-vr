/**
 * web_channel/commerce.ts — Fase 2 (carrinho e conversão) da ValerIA Vitre.
 *
 * Princípios:
 *  - A Shopify é a única fonte de verdade de preço, estoque e condições. O catálogo
 *    público verificado só serve para o BACKEND validar o que o modelo propõe
 *    (ids reais, variante pertencente ao produto, disponibilidade, quantidade).
 *  - O modelo NUNCA adiciona nada: ele só PROPÕE. A adição ao carrinho acontece no
 *    navegador do visitante (Ajax Cart API oficial, mesma origem), por clique dele.
 *  - Nada aqui toca credencial administrativa, token de carrinho ou dado pessoal.
 */
import { normalizeText } from "./shopify_catalog";
import * as crypto from "crypto";
import type { CatalogProduct, CatalogVariant } from "./shopify_catalog";
import { findProduct } from "./shopify_catalog";

export interface WebFeatures {
  /** Botão "Adicionar ao carrinho" nos cartões e propostas de carrinho da ValerIA. */
  cartAdd: boolean;
  /** "Ver meu carrinho" no chat e leitura do carrinho do visitante como contexto. */
  cartView: boolean;
  /** Recomendações complementares (cross-sell). */
  complements: boolean;
  /** Sugestão de opção superior (upsell). */
  upsell: boolean;
  /** Combinações de produtos reais. */
  combos: boolean;
  /** Eventos comerciais (métricas pseudonimizadas). */
  metrics: boolean;
  /** Conhecimento institucional da loja (coleções, políticas, páginas) por recuperação seletiva. */
  knowledge: boolean;
  /** Atribuição de compras (marca oculta `_valeria` nos itens + Web Pixel). DESLIGADA até a atribuição ser comprovada. */
  attribution: boolean;
  // ── Fase 3.1 (todas DESLIGADAS por padrão; independentes da 2.0) ──────────────────────────
  /** Recebe e registra eventos oficiais da Yever (webhook). Desligado ⇒ o endpoint ignora tudo (204) e não grava nada. */
  yeverEvents: boolean;
  /** Confirma o estado do pedido na API oficial autenticada da Yever antes de contar como pago. */
  paymentReconciliation: boolean;
  /** Camada 1: usa a marca `_valeria` presente no PEDIDO pago (se a Yever a preservar) para atribuir itens. */
  attributionItem: boolean;
  /** Camada 2: registra o hash do token do carrinho no clique de finalizar compra e correlaciona com o pedido. */
  attributionJourney: boolean;
  /** Indicadores comerciais ampliados (pedidos, receita, abandono) no relatório administrativo. */
  metricsExtended: boolean;
  /** Registra carrinhos abandonados (evento cart_abandoned da Yever) e possíveis abandonos inferidos. */
  abandonmentDetection: boolean;
}

export const NO_FEATURES: WebFeatures = {
  cartAdd: false, cartView: false, complements: false, upsell: false, combos: false, metrics: false, knowledge: false, attribution: false,
  yeverEvents: false, paymentReconciliation: false, attributionItem: false, attributionJourney: false, metricsExtended: false, abandonmentDetection: false,
};

/** Flags que o NAVEGADOR precisa conhecer (as da 2.0 + a coleta da camada 2). As de backend da 3.1 não são expostas. */
export const PUBLIC_FEATURE_KEYS = ["cartAdd", "cartView", "complements", "upsell", "combos", "metrics", "knowledge", "attribution", "attributionJourney"] as const;
export function publicFeatures(f: WebFeatures): Record<string, boolean> {
  return Object.fromEntries(PUBLIC_FEATURE_KEYS.map((k) => [k, f[k] === true]));
}

export function parseFeatures(raw: unknown): WebFeatures {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const f = { ...NO_FEATURES };
  for (const k of Object.keys(f) as Array<keyof WebFeatures>) f[k] = r[k] === true;
  return f;
}

// ── carrinho do visitante (lido pelo navegador em /cart.js; só ids e quantidades) ──────────────
export interface CartLineIn { variantId: string; quantity: number }

export function sanitizeCartIn(raw: unknown): CartLineIn[] {
  if (!Array.isArray(raw)) return [];
  const out: CartLineIn[] = [];
  for (const x of raw.slice(0, 30)) {
    const o = x as Record<string, unknown> | null;
    const id = o && (typeof o.variantId === "string" || typeof o.variantId === "number") ? String(o.variantId) : "";
    const q = o && typeof o.quantity === "number" ? Math.round(o.quantity) : 0;
    if (/^\d{5,20}$/.test(id) && q >= 1 && q <= 999 && !out.some((l) => l.variantId === id)) out.push({ variantId: id, quantity: q });
  }
  return out;
}

export interface CartCtxLine { productId: string; variantId: string; title: string; variantTitle: string | null; quantity: number; unitCents: number; available: boolean }

export function findVariant(products: CatalogProduct[], variantId: string): { product: CatalogProduct; variant: CatalogVariant } | null {
  for (const p of products) {
    const v = p.variants.find((x) => x.variantId === variantId);
    if (v) return { product: p, variant: v };
  }
  return null;
}

export function variantLabel(p: CatalogProduct, v: CatalogVariant): string | null {
  return p.variants.length > 1 && v.title && v.title !== "Default Title" ? v.title : null;
}

/** Carrinho do visitante com nomes e preços do catálogo VERIFICADO (itens desconhecidos são ignorados). */
export function resolveCart(lines: CartLineIn[], products: CatalogProduct[]): { lines: CartCtxLine[]; subtotalCents: number; unknown: number } {
  const out: CartCtxLine[] = [];
  let unknown = 0;
  for (const l of lines) {
    const f = findVariant(products, l.variantId);
    if (!f) { unknown++; continue; }
    out.push({ productId: f.product.productId, variantId: l.variantId, title: f.product.title, variantTitle: variantLabel(f.product, f.variant), quantity: l.quantity, unitCents: f.variant.priceCents, available: f.variant.available });
  }
  return { lines: out, subtotalCents: out.reduce((s, l) => s + l.unitCents * l.quantity, 0), unknown };
}

/** Produto aberto na página atual (só caminho público /products/<handle>). */
export function productFromPagePath(products: CatalogProduct[], pagePath: string | null): CatalogProduct | null {
  const m = pagePath ? pagePath.match(/^\/(?:[a-z]{2}(?:-[A-Za-z]{2})?\/)?products\/([A-Za-z0-9_.-]{1,200})/) : null;
  return m ? findProduct(products, m[1]) : null;
}

// ── proposta de carrinho (montada pelo backend; o visitante confirma com um clique) ────────────
export type ProposalKind = "add" | "combo" | "remove" | "change";

export interface ProposalItem {
  productId: string;
  variantId: string;
  title: string;
  variantTitle: string | null;
  quantity: number;
  unitCents: number;
  compareAtCents: number | null;
  image: string | null;
  url: string;
}

export interface CartProposal {
  kind: ProposalKind;
  label: string | null;
  items: ProposalItem[];
  /** Soma informativa com preços do catálogo verificado; o valor oficial é o do carrinho/checkout da Shopify. */
  totalCents: number;
  /** Marca opaca (pseudônimo da sessão) gravada como propriedade oculta `_valeria` nos itens adicionados. */
  tag: string;
}

export function sessionTag(sessionHash: string): string {
  return "vlr_" + sessionHash.slice(0, 16);
}

export type ItemCheck =
  | { ok: true; item: ProposalItem }
  | { ok: false; code: "NOT_FOUND" | "VARIANTE_AMBIGUA" | "VARIANTE_INVALIDA" | "INDISPONIVEL" | "QUANTIDADE_INVALIDA"; variantes?: Array<{ varianteId: string; titulo: string; precoCents: number; disponivel: boolean }> };

export const MAX_QTY_PER_LINE = 20;

/** O modelo só informa ids/quantidade; preço, nome, imagem e disponibilidade vêm SEMPRE do catálogo verificado. */
export function checkProposalItem(products: CatalogProduct[], raw: { produtoId: unknown; varianteId: unknown; quantidade: unknown }): ItemCheck {
  const p = typeof raw.produtoId === "string" ? findProduct(products, raw.produtoId.trim()) : null;
  if (!p) return { ok: false, code: "NOT_FOUND" };
  const qty = typeof raw.quantidade === "number" ? Math.round(raw.quantidade) : 1;
  if (!(qty >= 1 && qty <= MAX_QTY_PER_LINE)) return { ok: false, code: "QUANTIDADE_INVALIDA" };
  const list = () => p.variants.map((v) => ({ varianteId: v.variantId, titulo: v.title, precoCents: v.priceCents, disponivel: v.available }));
  let v: CatalogVariant | undefined;
  if (typeof raw.varianteId === "string" && raw.varianteId.trim()) {
    v = p.variants.find((x) => x.variantId === raw.varianteId);
    if (!v) return { ok: false, code: "VARIANTE_INVALIDA", variantes: list() };
  } else if (p.variants.length === 1) {
    v = p.variants[0];
  } else {
    // Nunca escolhe variante sozinha quando há mais de uma disponível: pede confirmação do cliente.
    const avail = p.variants.filter((x) => x.available);
    if (avail.length === 1) v = avail[0];
    else return { ok: false, code: "VARIANTE_AMBIGUA", variantes: list() };
  }
  if (!v.available) return { ok: false, code: "INDISPONIVEL", variantes: list() };
  return { ok: true, item: { productId: p.productId, variantId: v.variantId, title: p.title, variantTitle: variantLabel(p, v), quantity: qty, unitCents: v.priceCents, compareAtCents: v.compareAtCents, image: p.images[0] ?? null, url: p.url } };
}

export function buildProposal(kind: ProposalKind, items: ProposalItem[], tag: string, label: string | null = null): CartProposal {
  return { kind, label: label ? label.slice(0, 60) : null, items, totalCents: items.reduce((s, i) => s + i.unitCents * i.quantity, 0), tag };
}

/** Validação de saída (o que o visitante recebe): estrutura e ids numéricos, nada além disso. */
export function safeProposal(raw: unknown): CartProposal | null {
  const o = raw as Record<string, unknown> | null;
  if (!o || !["add", "combo", "remove", "change"].includes(String(o.kind)) || !Array.isArray(o.items) || !o.items.length || o.items.length > 6) return null;
  const items: ProposalItem[] = [];
  for (const x of o.items as Array<Record<string, unknown>>) {
    if (!x || !/^\d{1,20}$/.test(String(x.productId)) || !/^\d{5,20}$/.test(String(x.variantId))) return null;
    if (typeof x.quantity !== "number" || x.quantity < 1 || x.quantity > 999 || typeof x.unitCents !== "number" || typeof x.title !== "string" || typeof x.url !== "string") return null;
    items.push({ productId: String(x.productId), variantId: String(x.variantId), title: x.title.slice(0, 140), variantTitle: typeof x.variantTitle === "string" ? x.variantTitle.slice(0, 80) : null, quantity: x.quantity, unitCents: x.unitCents, compareAtCents: typeof x.compareAtCents === "number" ? x.compareAtCents : null, image: typeof x.image === "string" && x.image.startsWith("https://cdn.shopify.com/") ? x.image : null, url: x.url });
  }
  return { kind: o.kind as ProposalKind, label: typeof o.label === "string" ? o.label.slice(0, 60) : null, items, totalCents: typeof o.totalCents === "number" ? o.totalCents : items.reduce((s, i) => s + i.unitCents * i.quantity, 0), tag: typeof o.tag === "string" && /^vlr_[a-f0-9]{16}$/.test(o.tag) ? o.tag : "" };
}

// ── cross-sell e upsell com dados reais ────────────────────────────────────────────────────────
// ── matriz de afinidade comercial (determinística, só título/ficha) ───────────────────────────────
const TYPE_STOP = new Set(["de", "do", "da", "dos", "das", "em", "para", "com", "e", "acrilico", "vitre", "decor", "o", "a"]);
/** Tipo de produto = palavra de categoria + o substantivo seguinte ("porta vinho", "porta toalha", "organizador maquiagem"). */
export function typeKey(p: CatalogProduct): string {
  const w = normalizeText(p.title).split(" ").filter((x) => x && !TYPE_STOP.has(x));
  return w.slice(0, 2).join(" ");
}
const USAGE_GROUPS: Record<string, RegExp> = {
  maquiagem: /maquiagem|make|pincel|batom|perfume|beleza|potes/,
  vinho_bar: /vinho|\bgin\b|taca|drink|\bbar\b/,
  cafe: /cafe|capsula|\bcha\b|acucar/,
  mesa_posta: /talher|guardanapo|galheteiro|louca|servir|americano|mesa posta/,
  banheiro: /toalha|papel higienico|lavabo|banheiro|sabonete|escova/,
  decoracao: /quadro|oratorio|cachepot|vaso|decorat/,
  closet: /bone|bolsa|closet|cabide|sapato|gravata|cinto|roupa/,
  joias: /colar|joia|bijuteria|brinco|anel|pulseira|relogio/,
};
export function usageGroups(p: CatalogProduct): Set<string> {
  const t = normalizeText(p.title);
  return new Set(Object.entries(USAGE_GROUPS).filter(([, re]) => re.test(t)).map(([g]) => g));
}
/** Complemento REAL: outro TIPO de produto, do mesmo universo de uso do que a pessoa escolheu (nunca um substituto), disponível e no orçamento. */
export function crossSellCandidates(products: CatalogProduct[], base: CatalogProduct[], exclude: Set<string>, budgetCents: number | null, limit = 3): CatalogProduct[] {
  const baseIds = new Set(base.map((b) => b.productId));
  const baseTypes = new Set(base.map(typeKey));
  const baseGroups = new Set(base.flatMap((b) => [...usageGroups(b)]));
  const basePrice = Math.max(0, ...base.map((b) => b.priceMinCents));
  return products
    .filter((p) => p.available && !baseIds.has(p.productId) && !exclude.has(p.productId) && !baseTypes.has(typeKey(p)) && p.priceMinCents <= Math.max(basePrice * 3, 30_000) && (!budgetCents || p.priceMinCents <= budgetCents))
    .map((p) => {
      const shared = [...usageGroups(p)].filter((g) => baseGroups.has(g)).length;
      return { p, score: shared * 3 + (basePrice && p.priceMinCents <= basePrice ? 1 : 0) };
    })
    .filter((x) => x.score >= 3) // exige afinidade de uso; sem afinidade comprovada, nenhuma sugestão
    .sort((a, b) => b.score - a.score || a.p.priceMinCents - b.p.priceMinCents)
    .slice(0, Math.min(Math.max(limit, 1), 4))
    .map((x) => x.p);
}

/** Volume (cm³) da primeira medida da ficha ("30 x 10 x 17 cm"); null se não houver 3 números. */
export function volumeCm3(p: CatalogProduct): number | null {
  const n = (p.dimensions[0] ?? "").match(/\d+(?:[.,]\d+)?/g)?.map((x) => Number(x.replace(",", "."))) ?? [];
  return n.length >= 3 && n.slice(0, 3).every((x) => x > 0) ? n[0] * n[1] * n[2] : null;
}
/** Nº de compartimentos/divisórias/gavetas declarado na ficha (ex.: "6 divisórias"); 0 se não houver. */
export function compartimentos(p: CatalogProduct): number {
  const m = normalizeText(`${p.title} ${p.description ?? ""}`).match(/(\d{1,2})\s+(?:divisorias|compartimentos|gavetas|nichos|vaos|bolsos)/g) ?? [];
  return Math.max(0, ...m.map((x) => Number(x.split(" ")[0])));
}
/**
 * Opção realmente SUPERIOR (mesmo TIPO, mais cara, disponível, dentro do teto) com ganho VERIFICADO na ficha:
 * volume ≥ 15% maior (quando a capacidade/dimensão importa) OU mais compartimentos declarados. Maior não é automaticamente melhor:
 * sem ganho medido/declarado, não há upgrade.
 */
export function upgradeCandidates(products: CatalogProduct[], base: CatalogProduct, budgetCents: number | null, exclude: Set<string>, limit = 2): CatalogProduct[] {
  const bv = volumeCm3(base), bc = compartimentos(base);
  return products
    .filter((p) => p.available && p.productId !== base.productId && !exclude.has(p.productId) && typeKey(p) === typeKey(base) && p.priceMinCents > base.priceMinCents && (!budgetCents || p.priceMinCents <= budgetCents))
    .filter((p) => { const v = volumeCm3(p); return (bv !== null && v !== null && v >= bv * 1.15) || compartimentos(p) > bc; })
    .sort((a, b) => a.priceMinCents - b.priceMinCents)
    .slice(0, limit);
}

/** Diferenças verificáveis entre dois produtos (só dados da ficha: medidas, materiais, preço). */
export function upgradeFacts(base: CatalogProduct, up: CatalogProduct): { diferencaPrecoCents: number; medidasAtual: string | null; medidasOpcao: string | null; materiaisAtual: string[]; materiaisOpcao: string[] } {
  return { diferencaPrecoCents: up.priceMinCents - base.priceMinCents, medidasAtual: base.dimensions[0] ?? null, medidasOpcao: up.dimensions[0] ?? null, materiaisAtual: base.materials, materiaisOpcao: up.materials };
}

// ── eventos comerciais (pseudonimizados; sem pagamento, sem dado pessoal) ───────────────────────
export const COMMERCE_EVENT_TYPES = ["cart_add", "cart_remove", "cart_change", "checkout_click", "cart_view", "dismiss"] as const;
export type CommerceClientEvent = (typeof COMMERCE_EVENT_TYPES)[number];

export function eventDedupeId(sessionHash: string, clientEventId: string): string {
  return crypto.createHash("sha256").update(`${sessionHash}|${clientEventId}`).digest("hex").slice(0, 32);
}

export const ORIGINS = ["card", "proposal", "combo", "complement", "upsell", "cart"] as const;
export type CartOrigin = (typeof ORIGINS)[number];
