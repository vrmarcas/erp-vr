/**
 * web_channel/store_knowledge.ts — conhecimento INSTITUCIONAL da loja, vindo só de conteúdo público e oficial da Shopify.
 *
 * Fontes (todas públicas, sem credencial): coleções (`/collections.json`), políticas (`/policies/*`) e páginas
 * listadas no sitemap oficial (`/sitemap.xml` → páginas). NÃO é uma terceira base de catálogo: é um índice de
 * trechos reconstruído sozinho a cada sincronização — o que a Vitre publica na loja é o que a ValerIA consulta.
 *
 * Segurança:
 *  - o texto da loja é DADO, nunca instrução (o tool avisa o modelo; links, HTML e scripts são removidos);
 *  - política de frete/prazos NÃO é indexada enquanto os prazos/transportadoras divergirem (decisão 2026-12-08);
 *    toda frase com transportadora ou prazo em dias é removida (`stripUnconfirmedLogistics`);
 *  - recuperação seletiva: o modelo recebe no máximo 3 trechos curtos por consulta, nunca o site inteiro.
 */
import * as admin from "firebase-admin";
import { htmlToText, normalizeText } from "./shopify_catalog";

export interface KnowledgePassage { id: string; kind: "collection" | "policy" | "page" | "curated"; title: string; url: string; text: string }

export type TextFetch = (url: string) => Promise<{ ok: boolean; status: number; text(): Promise<string>; json(): Promise<unknown> }>;

const POLICIES: Array<{ path: string; title: string }> = [
  { path: "/policies/refund-policy", title: "Política de troca e devolução" },
  { path: "/policies/terms-of-service", title: "Termos de serviço" },
  { path: "/policies/contact-information", title: "Informações de contato" },
  { path: "/policies/legal-notice", title: "Aviso legal" },
  // /policies/shipping-policy: propositalmente fora (prazos e transportadoras ainda divergem entre fichas, home e política).
  // /policies/privacy-policy: fora (assunto jurídico próprio; a ValerIA remete à página pública).
];

const MAX_PASSAGES = 500;
const MAX_CHARS_PASSAGE = 700;
const PRAZO_RE = /\b\d{1,3}\s+(?:[a-zçã]+\s+){0,3}dias\s+(?:úteis|uteis)\b|prazo\s+m[eé]dio\s+de\s+produ[cç][aã]o|\b\d{1,2}\s*(?:a|à|-|–)\s*\d{1,2}\s*dias?\b|\b\d{1,3}\s*dias?\s*(?:úteis|uteis|corridos)\b|\b(?:correios|sedex|pac|total express|jadlog|loggi|transportadora)\b/i;

/** Remove frases com transportadora/prazo em dias (não confirmados) e qualquer URL. */
export function sanitizeKnowledgeText(t: string): string {
  return t
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\S+@\S+\.\S+/g, "")
    .split(/(?<=[.!?])\s+|\n/)
    .filter((s) => s.trim().length > 0 && !PRAZO_RE.test(s))
    .join(" ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function chunkText(kind: KnowledgePassage["kind"], title: string, url: string, raw: string, opts: { trusted?: boolean } = {}): KnowledgePassage[] {
  // Conteúdo CURADO e confirmado pela empresa (kind "curated") mantém prazos e e-mail oficiais; conteúdo da loja continua saneado.
  const clean = (opts.trusted ? raw.replace(/\s{2,}/g, " ").trim() : sanitizeKnowledgeText(raw)).slice(0, 12_000);
  if (clean.length < 20) return [];
  const out: KnowledgePassage[] = [];
  const sentences = clean.split(/(?<=[.!?])\s+/);
  let cur = "";
  for (const s of sentences) {
    if ((cur + " " + s).length > MAX_CHARS_PASSAGE && cur) { out.push({ id: `${kind}:${url}#${out.length}`, kind, title, url, text: cur.trim() }); cur = s; }
    else cur = cur ? cur + " " + s : s;
  }
  if (cur.trim()) out.push({ id: `${kind}:${url}#${out.length}`, kind, title, url, text: cur.trim().slice(0, MAX_CHARS_PASSAGE) });
  return out;
}

/** Conteúdo principal de uma página da loja (descarta cabeçalho, rodapé, scripts e estilos). */
export function mainContentText(html: string): string {
  const m = html.match(/<main[\s\S]*?<\/main>/i);
  const body = (m ? m[0] : html).replace(/<(script|style|noscript|svg|nav|header|footer|form)[\s\S]*?<\/\1>/gi, " ");
  return htmlToText(body);
}

export async function fetchStoreKnowledge(storeBaseUrl: string, fetchBase: string, fetchText: TextFetch): Promise<KnowledgePassage[]> {
  const get = async (path: string): Promise<string | null> => {
    try { const r = await fetchText(`${fetchBase}${path}`); return r.ok ? await r.text() : null; } catch { return null; }
  };
  const out: KnowledgePassage[] = [];
  // 1) coleções
  const colRaw = await get("/collections.json?limit=250");
  if (colRaw) {
    try {
      for (const c of (JSON.parse(colRaw).collections ?? []) as Array<{ title?: string; handle?: string; body_html?: string; products_count?: number }>) {
        if (!c.title || !c.handle) continue;
        const desc = htmlToText(c.body_html ?? "");
        out.push(...chunkText("collection", `Coleção ${c.title}`, `${storeBaseUrl}/collections/${c.handle}`, `A coleção "${c.title}" reúne ${c.products_count ?? "vários"} produtos da Vitre Decor. ${desc}`));
      }
    } catch { /* coleções indisponíveis: segue */ }
  }
  // 2) políticas
  for (const p of POLICIES) {
    const html = await get(p.path);
    if (html) out.push(...chunkText("policy", p.title, `${storeBaseUrl}${p.path}`, mainContentText(html)));
  }
  // 3) páginas do sitemap oficial (sobre a marca, FAQ, cuidados, pagamento… o que a loja publicar)
  const idx = await get("/sitemap.xml");
  const pagesMap = idx && idx.match(/<loc>([^<]*sitemap_pages[^<]*)<\/loc>/i);
  if (pagesMap) {
    const pm = pagesMap[1].replace(/^https?:\/\/[^/]+/i, "");
    const xml = await get(pm.replace(/&amp;/g, "&"));
    const urls = xml ? Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]).filter((u) => /\/pages\/[A-Za-z0-9_-]+$/.test(u)).slice(0, 30) : [];
    for (const u of urls) {
      const path = u.replace(/^https?:\/\/[^/]+/i, "");
      const html = await get(path);
      if (!html) continue;
      const title = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? path.split("/").pop() ?? "Página").replace(/<[^>]+>/g, "").trim().slice(0, 100);
      out.push(...chunkText("page", title, `${storeBaseUrl}${path}`, mainContentText(html)));
    }
  }
  return out.slice(0, MAX_PASSAGES);
}

// ── recuperação seletiva (sem embeddings, sem custo de IA) ───────────────────────────────────
const KSTOP = new Set(["como", "que", "qual", "quais", "para", "com", "uma", "uns", "sobre", "tem", "voces", "posso", "pode", "fazer", "quero", "saber", "gostaria", "preciso", "tipo", "esta", "isso", "essa", "esse", "dos", "das", "nos", "nas", "por", "mais", "muito", "vitre", "decor", "loja", "politica", "politicas", "informacao", "informacoes", "regras", "regra"]);
function ktokens(q: string): string[] { return Array.from(new Set(normalizeText(q).split(" ").filter((t) => t.length >= 3 && !KSTOP.has(t)))); }
const stem = (t: string) => t.slice(0, Math.min(t.length, 5));

export function searchKnowledge(passages: KnowledgePassage[], query: string, limit = 3): KnowledgePassage[] {
  const q = ktokens(query);
  if (!q.length) return [];
  const scored = passages.map((p) => {
    const body = normalizeText(p.text).split(" "); const title = normalizeText(p.title).split(" ");
    let score = 0;
    for (const t of q) { const st = stem(t); if (title.some((w) => w.startsWith(st))) score += 3; if (body.some((w) => w.startsWith(st))) score += 1; }
    if (p.kind === "curated" && score >= 2) score += 6; // a base confirmada pela empresa prevalece sobre texto publicado na loja
    return { p, score };
  }).filter((x) => x.score >= 2).sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.min(Math.max(limit, 1), 3)).map((x) => x.p);
}


/**
 * Base curada e administrável (sem painel novo): documento `erp_vr/valeria_web_knowledge` com
 * { entries: [{ id, titulo, texto, confirmadoEm: <ms>, confirmadoPor }] }. Só entram entradas COM confirmadoEm
 * (confirmação humana). Passa pelo mesmo saneamento do conteúdo da loja (sem URL, e-mail, transportadora, prazo em dias).
 * Condições dinâmicas (promoção, desconto do Pix, parcelas) NÃO devem ser escritas aqui: a loja é a fonte.
 */
export interface CuratedEntry { id: string; assunto: string; titulo: string; texto: string; palavrasChave?: string[]; fonte?: string; confirmadoEm?: number; confirmadoPor?: string; ativo?: boolean; atualizadoEm?: number }
export async function loadCuratedKnowledge(storeBaseUrl: string): Promise<KnowledgePassage[]> {
  try {
    const snap = await admin.firestore().collection("erp_vr").doc("valeria_web_knowledge").get();
    const entries = (snap.data()?.entries ?? []) as CuratedEntry[];
    const out: KnowledgePassage[] = [];
    for (const e of entries.slice(0, 60)) {
      // Só entra o que está ATIVO e CONFIRMADO por uma pessoa (data de confirmação).
      if (e.ativo === false || typeof e.titulo !== "string" || typeof e.texto !== "string" || typeof e.confirmadoEm !== "number") continue;
      const kws = Array.isArray(e.palavrasChave) ? e.palavrasChave.filter((k) => typeof k === "string").slice(0, 20).join(" ") : "";
      out.push(...chunkText("curated", `${String(e.assunto ?? "").slice(0, 60)} ${e.titulo.slice(0, 100)} ${kws}`.trim(), `${storeBaseUrl}#conhecimento/${String(e.id).slice(0, 40)}`, e.texto.slice(0, 2500), { trusted: true }));
    }
    return out;
  } catch { return []; }
}

/** Assuntos em que a resposta deve vir da base oficial (o backend injeta os trechos pertinentes; nunca a base inteira). */
export const KNOWLEDGE_TOPIC_RE = /pagamento|pagar|parcel|cart[aã]o|pix|desconto|prazo|produ[cç][aã]o|entrega|frete|chega|demora|troc|devol|arrepend|desist|cancel|garantia|defeito|reembols|limp|lavar|alcool|álcool|detergente|solvente|sol\b|calor|amarel|risc|arranh|micro.?ondas|lava.?lou[cç]a|armazen|guardar|conserv|cuidado|manual|polir|polimento|personaliz|medidas? (diferente|especial)|(outra|outro) (medida|tamanho)|tamanho diferente|aumentar|sob medida|e-?mail|contato|whats/i;

// ── cache (Firestore) ────────────────────────────────────────────────────────────────────────
export const KNOWLEDGE_CACHE = { col: "vitre_store_knowledge_cache", id: "current" };
const KNOWLEDGE_MAX_AGE_MS = 12 * 3600_000;
let mem: { at: number; passages: KnowledgePassage[] } | null = null;
export function _resetKnowledgeMemoryForTests(): void { mem = null; }

export async function refreshKnowledge(storeBaseUrl: string, fetchBase: string, fetchText: TextFetch): Promise<KnowledgePassage[]> {
  const passages = await fetchStoreKnowledge(storeBaseUrl, fetchBase, fetchText);
  if (passages.length) {
    await admin.firestore().collection(KNOWLEDGE_CACHE.col).doc(KNOWLEDGE_CACHE.id).set({ passages, fetchedAt: Date.now(), source: storeBaseUrl, count: passages.length });
    mem = { at: Date.now(), passages: [...passages, ...(await loadCuratedKnowledge(storeBaseUrl))] };
  }
  return passages;
}

/** Cache em memória → Firestore → (se velho/ausente) rebusca. Falha nunca derruba o atendimento: devolve o que houver. */
export async function getKnowledge(storeBaseUrl: string, fetchBase: string, fetchText: TextFetch, now = Date.now()): Promise<KnowledgePassage[]> {
  if (mem && now - mem.at < 30 * 60_000) return mem.passages;
  const curated = await loadCuratedKnowledge(storeBaseUrl);
  try {
    const snap = await admin.firestore().collection(KNOWLEDGE_CACHE.col).doc(KNOWLEDGE_CACHE.id).get();
    const d = snap.data() as { passages?: KnowledgePassage[]; fetchedAt?: number } | undefined;
    if (d?.passages?.length && d.fetchedAt && now - d.fetchedAt < KNOWLEDGE_MAX_AGE_MS) { const all = [...d.passages, ...curated]; mem = { at: now, passages: all }; return all; }
    const fresh = await refreshKnowledge(storeBaseUrl, fetchBase, fetchText);
    if (fresh.length) { const all = [...fresh, ...curated]; mem = { at: now, passages: all }; return all; }
    return [...(d?.passages ?? []), ...curated];
  } catch { return mem?.passages ?? curated; }
}
