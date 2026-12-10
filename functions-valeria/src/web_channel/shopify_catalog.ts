/**
 * web_channel/shopify_catalog.ts — ValerIA Vitre e-commerce (2026-12-08).
 *
 * Catálogo comercial da Vitre Decor lido da PRÓPRIA LOJA Shopify (fonte de
 * verdade das condições de compra no e-commerce). Nunca uma terceira base
 * manual: é um CACHE automático e descartável do catálogo publicado.
 *
 * Fonte escolhida para o MVP: endpoint público `/products.json` do Online
 * Store (somente produtos publicados no canal Online Store; somente GET,
 * sem credencial). Justificativa e limites:
 *  - Não exige token (nenhuma credencial nova nesta rodada, requisito do
 *    pedido) e devolve exatamente o que o visitante vê: preço vigente,
 *    compare_at_price, disponibilidade por variante, imagens da CDN e
 *    handle (→ URL canônica `/products/{handle}`).
 *  - NÃO é a Storefront API oficial versionada. Para reduzir o risco de
 *    instabilidade: (a) a leitura é validada campo a campo (produto sem
 *    id/handle/preço numérico é descartado, nunca "consertado"); (b) falha
 *    de leitura nunca apaga o último snapshot bom; (c) snapshot velho além
 *    de `maxStaleMs` é marcado `stale` e as ferramentas passam a dizer que
 *    preço/disponibilidade precisam de confirmação; (d) `CatalogSource` é
 *    uma interface — trocar para a Storefront API (GraphQL, token público
 *    de Storefront) é uma implementação nova desta interface, sem tocar nas
 *    ferramentas, no prompt nem no widget. Ver relatório: migração
 *    recomendada antes de escalar tráfego.
 *
 * Nunca expõe custo, margem, fornecedor ou qualquer dado do ERP — este
 * módulo nem lê o ERP. SKU vazio na Shopify: usamos `productId`/`variantId`
 * da própria Shopify como identificador, nunca uma correspondência
 * inventada com `vitre_produtos`.
 */
import * as admin from "firebase-admin";

export interface CatalogVariant {
  variantId: string;
  title: string;
  sku: string | null;
  priceCents: number;
  compareAtCents: number | null;
  available: boolean;
}

export interface CatalogProduct {
  productId: string;
  handle: string;
  title: string;
  url: string;
  description: string;
  dimensions: string[];
  materials: string[];
  /** Texto literal da ficha (ex.: "em média 06 à 08 dias úteis"), ou null se não cadastrado. */
  productionTime: string | null;
  images: string[];
  variants: CatalogVariant[];
  priceMinCents: number;
  priceMaxCents: number;
  available: boolean;
  category: string;
  environments: string[];
  /** Sinais de dado comercial inconsistente na própria loja (nunca resolvidos aqui). */
  dataWarnings: string[];
  searchText: string;
}

export interface CatalogSnapshot {
  products: CatalogProduct[];
  fetchedAt: number;
  source: string;
  storeBaseUrl: string;
}

export interface CatalogSource {
  readonly name: string;
  fetchAll(): Promise<CatalogProduct[]>;
}

// ── normalização ─────────────────────────────────────────────────────────────

export function normalizeText(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

export function htmlToText(html: string): string {
  return String(html || "")
    .replace(/<\s*(br|\/p|\/li|\/h[1-6]|\/div)\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

function toCents(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const v = typeof raw === "number" ? raw : Number(String(raw));
  if (!Number.isFinite(v) || v < 0) return null;
  return Math.round(v * 100);
}

const DIM_RE = /\b\d{1,3}(?:[.,]\d)?\s?(?:x|×)\s?\d{1,3}(?:[.,]\d)?(?:\s?(?:x|×)\s?\d{1,3}(?:[.,]\d)?)?\s?cm\b/gi;
// Só padrões de acrílico com espessura/acabamento. Achado da homologação real: palavras soltas
// ("vidro", "metal") apareciam em comparações ("sensação de peça de vidro") e viravam um material falso.
const MAT_RE = /\b(acr[ií]lico[^.\n,;]{0,40}?\d{1,2}\s?mm|\d{1,2}\s?mm[^.\n,;]{0,30}?acr[ií]lico|acr[ií]lico cristal(?:ino)?|acr[ií]lico espelhado|acr[ií]lico fum[eê])\b/gi;

const CATEGORY_WORDS = [
  "organizador", "suporte", "porta", "bandeja", "mesa", "carrinho", "caixa", "quadro", "oratorio", "escadinha",
  "galheteiro", "potes", "kit", "expositor", "nicho", "prateleira", "cachepot", "vaso", "luminaria", "cabideiro",
];
const ENVIRONMENT_KEYWORDS: Record<string, string[]> = {
  cozinha_mesa: ["talher", "guardanapo", "louca", "galheteiro", "bandeja", "potes", "capsula", "cafe", "jogos americanos", "servir", "mesa posta", "porta lenco", "papel toalha"],
  bar_vinho: ["vinho", "gin", "bar", "tacas", "drinks"],
  banheiro_lavabo: ["papel higienico", "toalha", "lavabo", "chuveiro", "banheiro"],
  closet_quarto: ["colar", "bone", "bolsa", "closet", "escadinha", "cama", "joia", "bijuteria"],
  beleza_maquiagem: ["maquiagem", "make", "pinceis", "cosmetico", "skincare", "perfume"],
  sala_decoracao: ["quadro", "mesa lateral", "revista", "livro", "oratorio", "decorar", "decorativo"],
  escritorio_organizacao: ["organizador multiuso", "tool box", "documento", "escritorio", "caixa"],
};

// Achado da homologação real (2026-12-08): as fichas da Vitre usam "Medidas: 9cm comprimento x 30cm
// largura x 17cm altura" — o padrão antigo não reconhecia NENHUM dos 47 produtos e, sem o dado, o modelo
// inventou medidas. Agora: linha "Medidas" literal (com número + cm) e, como reserva, o padrão N x N cm.
const MEASURE_LINE_RE = /medidas?\s*:?\s*([^\n]{3,240})/gi;
const DIM_WORDS_RE = /\d+(?:[.,]\d+)?\s*cm(?:\s+[a-zà-ú]+)?\s*[x×]\s*\d+(?:[.,]\d+)?\s*cm(?:\s+[a-zà-ú]+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?\s*cm(?:\s+[a-zà-ú]+)?)?/gi;

function htmlLines(html: string): string {
  return htmlToText(String(html || "").replace(/<[^>]+>/g, "\n"));
}

export function extractDimensions(bodyHtml: string, description: string): string[] {
  const lines = htmlLines(bodyHtml);
  const out: string[] = [];
  for (const m of lines.matchAll(MEASURE_LINE_RE)) {
    const v = m[1].replace(/\s+/g, " ").trim();
    if (/\d\s*(cm|mm|m)\b/i.test(v)) out.push(v.replace(/[.;]+$/, ""));
  }
  for (const m of description.matchAll(DIM_WORDS_RE)) out.push(m[0].replace(/\s+/g, " ").trim());
  for (const m of description.matchAll(DIM_RE)) out.push(m[0].replace(/\s+/g, " ").trim());
  return Array.from(new Set(out)).slice(0, 4);
}

export function extractProductionTime(bodyHtml: string): string | null {
  const lines = htmlLines(bodyHtml);
  const m = lines.match(/prazo de produ[çc][ãa]o\s*:?\s*\n*\s*([^\n]{3,90})/i);
  if (!m) return null;
  const v = m[1].replace(/\s+/g, " ").trim();
  return /\d/.test(v) ? v.replace(/[.;]+$/, "") : null;
}

export function deriveCategory(title: string): string {
  const t = normalizeText(title);
  const first = t.split(" ")[0] || "";
  if (CATEGORY_WORDS.includes(first)) return first;
  const found = CATEGORY_WORDS.find((w) => t.includes(w));
  return found ?? "outros";
}

export function deriveEnvironments(text: string): string[] {
  const t = normalizeText(text);
  return Object.entries(ENVIRONMENT_KEYWORDS).filter(([, kws]) => kws.some((k) => t.includes(k))).map(([env]) => env);
}

interface RawShopifyProduct {
  id?: number | string;
  title?: string;
  handle?: string;
  body_html?: string;
  product_type?: string;
  tags?: string[] | string;
  images?: Array<{ src?: string }>;
  variants?: Array<{ id?: number | string; title?: string; sku?: string | null; price?: string | number; compare_at_price?: string | number | null; available?: boolean }>;
}

/** Normaliza UM produto do Shopify. Devolve null (descarta) quando faltar dado essencial — nunca inventa. */
export function normalizeShopifyProduct(raw: RawShopifyProduct, storeBaseUrl: string): CatalogProduct | null {
  if (!raw || raw.id === undefined || !raw.handle || !raw.title) return null;
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(raw.handle)) return null;
  const variants: CatalogVariant[] = [];
  const warnings: string[] = [];
  for (const v of raw.variants ?? []) {
    const priceCents = toCents(v.price);
    if (v.id === undefined || priceCents === null) continue;
    const compareAtCents = toCents(v.compare_at_price);
    if (priceCents === 0) warnings.push("PRECO_ZERO");
    variants.push({
      variantId: String(v.id),
      title: String(v.title || "").trim(),
      sku: v.sku && String(v.sku).trim() ? String(v.sku).trim() : null,
      priceCents,
      // compare_at igual ou menor que o preço não é promoção — nunca exibido como "de/por".
      compareAtCents: compareAtCents !== null && compareAtCents > priceCents ? compareAtCents : null,
      available: v.available === true,
    });
  }
  if (variants.length === 0) return null;
  const valid = variants.filter((v) => v.priceCents > 0);
  if (valid.length === 0) return null;
  const title = raw.title.replace(/\s*\|\s*Vitre Decor\s*$/i, "").trim();
  const description = htmlToText(raw.body_html ?? "").slice(0, 1500);
  const dimensions = extractDimensions(raw.body_html ?? "", description);
  const productionTime = extractProductionTime(raw.body_html ?? "");
  const materials = Array.from(new Set((description.match(MAT_RE) ?? []).map((m) => m.replace(/\s+/g, " ").trim()))).slice(0, 4);
  const images = (raw.images ?? []).map((i) => String(i.src || "")).filter((u) => /^https:\/\/cdn\.shopify\.com\//.test(u) || /^https:\/\/[a-z0-9.-]+\/cdn\/shop\//.test(u)).slice(0, 4);
  const tags = Array.isArray(raw.tags) ? raw.tags.join(" ") : String(raw.tags || "");
  const prices = valid.map((v) => v.priceCents);
  const base = storeBaseUrl.replace(/\/$/, "");
  return {
    productId: String(raw.id),
    handle: raw.handle,
    title,
    url: `${base}/products/${raw.handle}`,
    description,
    dimensions,
    materials,
    productionTime,
    images,
    variants: valid,
    priceMinCents: Math.min(...prices),
    priceMaxCents: Math.max(...prices),
    available: valid.some((v) => v.available),
    category: deriveCategory(title),
    environments: deriveEnvironments(`${title} ${description}`),
    dataWarnings: warnings,
    searchText: normalizeText(`${title} ${title} ${title} ${raw.product_type ?? ""} ${tags} ${description}`),
  };
}

// ── fonte pública da loja ────────────────────────────────────────────────────

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class ShopifyPublicProductsSource implements CatalogSource {
  readonly name = "shopify_public_products_json";
  /**
   * `storeBaseUrl` = domínio PÚBLICO canônico da loja (usado nas URLs de compra);
   * `fetchBaseUrl` = de onde ler o JSON (igual ao público em produção; no E2E do
   * Emulator, um servidor local servindo o snapshot real). As URLs devolvidas ao
   * visitante sempre usam o domínio público, nunca o host de leitura.
   */
  constructor(private readonly storeBaseUrl: string, private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike, private readonly maxPages = 10, private readonly fetchBaseUrl: string = storeBaseUrl) {}

  async fetchAll(): Promise<CatalogProduct[]> {
    const out: CatalogProduct[] = [];
    const base = this.storeBaseUrl.replace(/\/$/, "");
    const fetchBase = this.fetchBaseUrl.replace(/\/$/, "");
    for (let page = 1; page <= this.maxPages; page++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      let res;
      try {
        res = await this.fetchImpl(`${fetchBase}/products.json?limit=250&page=${page}`, { headers: { Accept: "application/json" }, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw new Error(`SHOPIFY_HTTP_${res.status}`);
      const body = (await res.json()) as { products?: RawShopifyProduct[] };
      if (!body || !Array.isArray(body.products)) throw new Error("SHOPIFY_INVALID_BODY");
      if (body.products.length === 0) break;
      for (const raw of body.products) {
        const p = normalizeShopifyProduct(raw, base);
        if (p) out.push(p);
      }
      if (body.products.length < 250) break;
    }
    if (out.length === 0) throw new Error("SHOPIFY_EMPTY_CATALOG");
    return out;
  }
}

// ── cache (Firestore + memória) ──────────────────────────────────────────────

export const CATALOG_CACHE_COL = "vitre_shopify_catalog_cache";
/**
 * Versão do formato normalizado. Achado da homologação: uma instância antiga (sync agendado
 * não republicado) regravou o cache sem medidas. Snapshot de versão diferente é ignorado e refeito.
 */
export const CATALOG_SCHEMA_VERSION = 2;
const CHUNK_SIZE = 40;

export interface CatalogCacheOptions {
  refreshAfterMs: number;
  maxStaleMs: number;
}

export const DEFAULT_CATALOG_CACHE_OPTIONS: CatalogCacheOptions = { refreshAfterMs: 30 * 60_000, maxStaleMs: 24 * 3600_000 };

let memory: { snapshot: CatalogSnapshot; loadedAt: number } | null = null;
const MEMORY_TTL_MS = 5 * 60_000;

export function _resetCatalogMemoryForTests(): void {
  memory = null;
}

export async function writeCatalogSnapshot(snapshot: CatalogSnapshot): Promise<void> {
  const db = admin.firestore();
  const chunks: CatalogProduct[][] = [];
  for (let i = 0; i < snapshot.products.length; i += CHUNK_SIZE) chunks.push(snapshot.products.slice(i, i + CHUNK_SIZE));
  const batch = db.batch();
  chunks.forEach((c, i) => batch.set(db.collection(CATALOG_CACHE_COL).doc(`chunk_${i}`), { products: c, fetchedAt: snapshot.fetchedAt }));
  batch.set(db.collection(CATALOG_CACHE_COL).doc("meta"), {
    fetchedAt: snapshot.fetchedAt, source: snapshot.source, storeBaseUrl: snapshot.storeBaseUrl,
    schemaVersion: CATALOG_SCHEMA_VERSION,
    chunks: chunks.length, productCount: snapshot.products.length, lastError: null, lastErrorAt: null,
  });
  await batch.commit();
  memory = { snapshot, loadedAt: Date.now() };
}

export async function readCatalogSnapshot(): Promise<CatalogSnapshot | null> {
  const db = admin.firestore();
  const meta = await db.collection(CATALOG_CACHE_COL).doc("meta").get();
  if (!meta.exists) return null;
  const m = meta.data() as { fetchedAt: number; source: string; storeBaseUrl: string; chunks: number; schemaVersion?: number };
  if (m.schemaVersion !== CATALOG_SCHEMA_VERSION) return null; // formato antigo: refaz a leitura da loja
  const products: CatalogProduct[] = [];
  for (let i = 0; i < (m.chunks || 0); i++) {
    const c = await db.collection(CATALOG_CACHE_COL).doc(`chunk_${i}`).get();
    const d = c.data() as { products?: CatalogProduct[]; fetchedAt?: number } | undefined;
    if (!d || d.fetchedAt !== m.fetchedAt) return null; // snapshot incoerente (escrita parcial) — nunca mistura versões
    products.push(...(d.products ?? []));
  }
  return { products, fetchedAt: m.fetchedAt, source: m.source, storeBaseUrl: m.storeBaseUrl };
}

export async function refreshCatalog(source: CatalogSource, storeBaseUrl: string): Promise<CatalogSnapshot> {
  try {
    const products = await source.fetchAll();
    const snapshot: CatalogSnapshot = { products, fetchedAt: Date.now(), source: source.name, storeBaseUrl };
    await writeCatalogSnapshot(snapshot);
    return snapshot;
  } catch (e) {
    await admin.firestore().collection(CATALOG_CACHE_COL).doc("meta").set({ lastError: (e as Error).message.slice(0, 200), lastErrorAt: Date.now() }, { merge: true });
    throw e;
  }
}

export interface CatalogView {
  snapshot: CatalogSnapshot | null;
  stale: boolean;
}

/** Devolve o catálogo para as ferramentas. Nunca lança: sem catálogo → `snapshot:null` (ferramentas respondem "indisponível"). */
export async function getCatalog(source: CatalogSource, storeBaseUrl: string, opts: CatalogCacheOptions = DEFAULT_CATALOG_CACHE_OPTIONS, now = Date.now()): Promise<CatalogView> {
  let snap: CatalogSnapshot | null = memory && now - memory.loadedAt < MEMORY_TTL_MS ? memory.snapshot : null;
  if (!snap) {
    try {
      snap = await readCatalogSnapshot();
      if (snap) memory = { snapshot: snap, loadedAt: now };
    } catch (e) {
      console.error("[shopify_catalog] leitura do cache falhou:", (e as Error).message);
    }
  }
  if (!snap || now - snap.fetchedAt > opts.refreshAfterMs) {
    try {
      snap = await refreshCatalog(source, storeBaseUrl);
    } catch (e) {
      console.warn("[shopify_catalog] atualização falhou — mantendo último snapshot:", (e as Error).message);
    }
  }
  if (!snap) return { snapshot: null, stale: true };
  return { snapshot: snap, stale: now - snap.fetchedAt > opts.maxStaleMs };
}

// ── consultas ────────────────────────────────────────────────────────────────

const STOPWORDS = new Set(["de", "da", "do", "das", "dos", "para", "pra", "em", "com", "um", "uma", "o", "a", "os", "as", "e", "que", "quero", "queria", "procuro", "algum", "alguma", "tem", "voces", "vcs", "acrilico", "produto", "produtos", "algo", "me", "meu", "minha",
  // Etapa 2: adjetivos de tamanho/gosto e conectivos são RESTRIÇÕES, não termos de produto ("lavabo pequeno" casava com
  // "pequenos itens" na descrição dos potes e as peças de lavabo ficavam de fora).
  "pequeno", "pequena", "pequenos", "pequenas", "grande", "grandes", "bonito", "bonita", "bonitos", "bonitas", "lindo", "linda", "bem", "muito", "muita", "mas", "ele", "ela", "eles", "elas", "esta", "estao", "coisa", "coisas", "casa", "estreito", "estreita", "apertado", "apertada"]);
const SYNONYMS: Record<string, string[]> = {
  make: ["maquiagem"], maquiagem: ["make"], cafe: ["capsula", "capsulas"], capsula: ["cafe"],
  vinho: ["vinhos", "adega"], toalha: ["toalhas"], colar: ["colares", "joias"], joia: ["colar"], bones: ["bone"], bone: ["bones"],
  bolsas: ["bolsa"], bolsa: ["bolsas"], talher: ["talheres"], talheres: ["talher"], louca: ["loucas", "pratos"], pratos: ["louca"],
  bandeja: ["bandejas"], mesa: ["mesas"], cozinha: ["talher", "louca", "capsula", "pote"], banheiro: ["toalha", "higienico", "chuveiro", "lavabo"],
  closet: ["bolsa", "bone", "colar", "escadinha"], organizar: ["organizador"], organizacao: ["organizador"],
  // Etapa 2: ambiente de trabalho → ambiente "escritorio" das fichas.
  office: ["escritorio"], escritorio: ["escritorio"], trabalho: ["escritorio"], trabalhar: ["escritorio"], estudo: ["escritorio"], estudar: ["escritorio"],
};

/**
 * Singular simples do português para a busca por prefixo (Fase 4.1): "bandejas" não casava com "Bandeja" e a ValerIA
 * respondia "não encontrei bandejas" (achado da validação inédita; o defeito já existia). "colares" → "colar", "bonés" → "bone".
 */
export function singular(t: string): string {
  if (t.length >= 6 && /(r|z|l)es$/.test(t)) return t.slice(0, -2);
  if (t.length >= 6 && /[ae]is$/.test(t)) return t.slice(0, -2) + "l"; // laterais → lateral, papeis → papel
  if (t.length >= 5 && t.endsWith("s") && !t.endsWith("ss")) return t.slice(0, -1);
  return t;
}

export function tokenize(q: string): string[] {
  const base = normalizeText(q).split(" ").filter((t) => t.length >= 2 && !STOPWORDS.has(t));
  const out = new Set(base);
  // "mesa" de trabalho/estudo não é mesa posta: no contexto de escritório o termo sai da busca (as peças "para Mesa" são de jantar).
  if (base.some((t) => /^(office|escritorio|trabalho|trabalhar|estudo|estudar)$/.test(t))) for (let i = base.length - 1; i >= 0; i--) if (/^mesas?$/.test(base[i])) base.splice(i, 1);
  for (const t of base) { const sg = singular(t); if (sg !== t && sg.length >= 3) out.add(sg); for (const s of [...(SYNONYMS[t] ?? []), ...(SYNONYMS[sg] ?? [])]) out.add(s); }
  return Array.from(out);
}

export interface SearchFilters {
  precoMaxCents?: number | null;
  precoMinCents?: number | null;
  somenteDisponiveis?: boolean;
  limite?: number;
}

export function searchProducts(products: CatalogProduct[], query: string, f: SearchFilters = {}): CatalogProduct[] {
  const tokens = tokenize(query);
  // Termos digitados (sem sinônimos): produto cujo título tem TODOS eles é muito mais relevante.
  // Achado da homologação real: "porta vinho" trazia qualquer "Porta …" junto.
  const baseTokens = normalizeText(query).split(" ").filter((t) => t.length >= 2 && !STOPWORDS.has(t)).map(singular);
  const limite = Math.min(Math.max(f.limite ?? 5, 1), 8);
  const scored = products
    .filter((p) => (f.somenteDisponiveis === false ? true : p.available))
    .filter((p) => (f.precoMaxCents ? p.priceMinCents <= f.precoMaxCents : true))
    .filter((p) => (f.precoMinCents ? p.priceMaxCents >= f.precoMinCents : true))
    .map((p) => {
      const title = normalizeText(p.title);
      let score = 0;
      for (const t of tokens) {
        const re = new RegExp(`\\b${t}`, "g");
        if (re.test(title)) score += 5;
        const hits = (p.searchText.match(re) ?? []).length;
        score += Math.min(hits, 4);
        // Ambiente/finalidade dito pelo cliente que é o AMBIENTE da peça (ficha) pesa mais (aderência verificável — Etapa 2).
        if (p.environments.some((e) => e.includes(t))) score += 6;
      }
      if (baseTokens.length >= 2 && baseTokens.every((t) => new RegExp(`\\b${t}`).test(title))) score += 20;
      return { p, score };
    })
    .filter((x) => tokens.length === 0 || x.score > 0)
    .sort((a, b) => b.score - a.score || a.p.priceMinCents - b.p.priceMinCents);
  // Termo genérico ("presente", "algo") sem correspondência + teto de preço: devolve as opções disponíveis
  // dentro do teto (mais próximas do teto primeiro). Achado real: "presente até R$ 150" retornava 0 itens.
  if (!scored.length && tokens.length && (f.precoMaxCents || /\bpresente|presentear|algo|sugest|ideia\b/.test(normalizeText(query)))) {
    return products
      .filter((p) => (f.somenteDisponiveis === false ? true : p.available))
      .filter((p) => (f.precoMaxCents ? p.priceMinCents <= f.precoMaxCents : true))
      .sort((a, b) => b.priceMinCents - a.priceMinCents)
      .slice(0, limite);
  }
  const top = scored.length ? scored[0].score : 0;
  // Corta resultados fracos (menos de 40% da pontuação do melhor) — menos ruído para o modelo.
  return scored.filter((x) => x.score >= top * 0.4).slice(0, limite).map((x) => x.p);
}

export function findProduct(products: CatalogProduct[], idOrHandle: string): CatalogProduct | null {
  const k = String(idOrHandle || "").trim();
  return products.find((p) => p.productId === k || p.handle === k) ?? null;
}

export function complementaryProducts(products: CatalogProduct[], base: CatalogProduct, limite = 3): CatalogProduct[] {
  return products
    .filter((p) => p.productId !== base.productId && p.available)
    .map((p) => ({ p, score: p.environments.filter((e) => base.environments.includes(e)).length * 2 + (p.category !== base.category ? 1 : 0) }))
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(Math.max(limite, 1), 4))
    .map((x) => x.p);
}
