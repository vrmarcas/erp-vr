/**
 * web_channel/pre_intents.ts — "busca antecipada" de INTENÇÕES comerciais claras (complemento, opção superior, mais barato).
 * O BACKEND executa a ferramenta verificada ANTES do modelo e entrega o resultado no contexto: o modelo só redige (1 chamada, sem
 * inventar produto). Se a base for ambígua ou não houver dado, devolve null e o fluxo inteligente normal decide.
 */
import { normalizeText, type CatalogProduct } from "./shopify_catalog";
import { usageGroups, typeKey } from "./commerce";

export type PreIntent = "complement" | "upgrade" | "cheaper";

export function detectPreIntent(text: string): PreIntent | null {
  const t = normalizeText(text);
  if (t.length > 140) return null;
  if (/\b(mais barat|mais em conta|mais econom|opcao mais barata|algo (mais )?barato|menor preco)/.test(t)) return "cheaper";
  if (/\b(melhor|mais completo|mais completa|superior|mais robusto|mais robusta|maior|premium|upgrade)\b/.test(t) && /\b(tem|existe|algo|alguma|uma|um|opcao|versao|modelo|que)\b/.test(t) && !/\b(qual|diferenca|compar)/.test(t)) return "upgrade";
  if (/\b(o que|oq|qual|quais|algo|alguma coisa)\b.{0,25}\b(combina|complementa|acompanha|vai bem|completa)|\bcombina com (ele|ela|isso|esse|essa|este|esta|o |a )|\bcomplement/.test(t)) return "complement";
  return null;
}

const words = (s: string) => normalizeText(s).split(" ").filter((w) => w.length >= 4 && !["acrilico", "decor", "para", "com"].includes(w));

/** Produto de referência: o citado no texto; senão o único do carrinho/última lista/página; vários → o primeiro exibido (o discutido). */
export function resolveBaseProduct(text: string, c: { last: CatalogProduct[]; cart: CatalogProduct[]; page: CatalogProduct | null; all: CatalogProduct[] }): CatalogProduct | null {
  const tw = new Set(words(text));
  const pool = [...c.last, ...c.cart, ...(c.page ? [c.page] : [])];
  const cited = pool.concat(c.all).find((p) => words(p.title).some((w) => tw.has(w) && !["organizador", "porta", "quadro", "decorativo", "maquiagem"].includes(w)));
  if (cited) return cited;
  if (c.page && /\b(essa|esse|dessa|desse|esta|este|desta|deste|ela|ele)\b/.test(normalizeText(text)) && (c.last.length === 0 || c.last.some((p) => p.productId === c.page!.productId))) return c.page;
  if (c.cart.length === 1) return c.cart[0];
  if (c.last.length) return c.last[0];
  return c.page;
}

/** Mais barato NA MESMA CATEGORIA: mesmo universo de uso do que foi mostrado, preço abaixo do menor mostrado, disponível e dentro do orçamento. */
export function cheaperInCategory(products: CatalogProduct[], shown: CatalogProduct[], budgetCents: number | null, limit = 3): CatalogProduct[] {
  if (!shown.length) return [];
  const groups = new Set(shown.flatMap((s) => [...usageGroups(s)]));
  const types = new Set(shown.map(typeKey));
  const min = Math.min(...shown.map((s) => s.priceMinCents));
  const ids = new Set(shown.map((s) => s.productId));
  return products
    .filter((p) => p.available && !ids.has(p.productId) && p.priceMinCents < min && (!budgetCents || p.priceMinCents <= budgetCents) && ([...usageGroups(p)].some((g) => groups.has(g)) || types.has(typeKey(p))))
    .sort((a, b) => b.priceMinCents - a.priceMinCents)
    .slice(0, limit);
}

/** Presente sem orçamento: três faixas (acessível / intermediária / sofisticada) de TIPOS diferentes, só produtos reais disponíveis. Com orçamento: do mais acessível ao mais próximo do teto. */
export function giftTiers(products: CatalogProduct[], budgetCents: number | null): CatalogProduct[] {
  const pool = products.filter((p) => p.available && p.priceMinCents >= 3000 && p.priceMinCents <= (budgetCents ?? 150_000) && !/aparador|mesa lateral|banco|escadinha|carrinho/i.test(p.title)).sort((a, b) => a.priceMinCents - b.priceMinCents);
  if (!pool.length) return [];
  const pickAt = (q: number, used: Set<string>) => { const i = Math.min(pool.length - 1, Math.floor(q * pool.length)); for (let d = 0; d < pool.length; d++) for (const j of [i + d, i - d]) { const p = pool[j]; if (p && !used.has(typeKey(p))) { used.add(typeKey(p)); return p; } } return null; };
  const used = new Set<string>(); const out = [pickAt(0.2, used), pickAt(0.55, used), pickAt(budgetCents ? 0.97 : 0.9, used)].filter((x): x is CatalogProduct => !!x);
  return Array.from(new Map(out.map((p) => [p.productId, p])).values()).sort((a, b) => a.priceMinCents - b.priceMinCents);
}
