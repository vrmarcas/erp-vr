/**
 * web_channel/pre_intents.ts — "busca antecipada" de INTENÇÕES comerciais claras (complemento, opção superior, mais barato).
 * O BACKEND executa a ferramenta verificada ANTES do modelo e entrega o resultado no contexto: o modelo só redige (1 chamada, sem
 * inventar produto). Se a base for ambígua ou não houver dado, devolve null e o fluxo inteligente normal decide.
 */
import { normalizeText, singular, type CatalogProduct } from "./shopify_catalog";
import { usageGroups, typeKey } from "./commerce";

export type PreIntent = "complement" | "upgrade" | "cheaper" | "price_objection";

/**
 * Fase 4.1 (playbook comercial) — OBJEÇÃO DE PREÇO ("achei caro", "tá salgado", "fora do meu orçamento"): não é pedido de
 * produto mais barato nem motivo para encerrar a recomendação. O backend junta os dados verificados (diferencial da ficha,
 * Pix e parcelas oficiais, alternativas reais da mesma categoria) e o modelo só redige uma resposta consultiva.
 */
export function isPriceObjection(text: string): boolean {
  const t = normalizeText(text);
  if (t.length > 120) return false;
  if (/\bmais car[oa]\b/.test(t)) return false; // "qual o mais caro?" é escolha/comparação, não objeção
  return /\b(achei|acho|ta|esta|esta um pouco|ficou|meio|muito|bem|um pouco|e)\s+(um pouco |meio |bem |muito )?(car[oa]|caro demais|salgad[oa]|puxad[oa])\b|\bcar[oa] demais\b|\bcar[ií]ssim[oa]\b|\bsalgad[oa]\b|\bfora do (meu )?orcamento\b|\bnao cabe no (meu )?(bolso|orcamento)\b|\bpesad[oa] (pro|para o) (meu )?bolso\b|\bacima do (meu )?orcamento\b/.test(t);
}

/** "É pequeno demais", "não cabe minha coleção": a necessidade é MAIOR do que o produto mostrado — mesmo caminho da opção superior. */
const SIZE_INSUFFICIENT = /\b(pequen[oa] demais|muito pequen[oa]|pequen[oa] para (minha|meu|a|o)|nao (cabe|comporta|da conta|atende)|cabe pouc|precis[oa] de (algo |um |uma )?(maior|mais espaco)|coleca[oa] (e )?(grande|maior)|tenho muit[oa]s)\b/;

export function detectPreIntent(text: string): PreIntent | null {
  const t = normalizeText(text);
  if (t.length > 140) return null;
  if (detectPickAmongShown(text)) return null; // escolha entre os mostrados: tratada antes (web_turn), nunca busca nova
  if (isPriceObjection(text)) return "price_objection";
  if (SIZE_INSUFFICIENT.test(t)) return "upgrade";
  if (/\b(mais barat|mais em conta|mais econom|opcao mais barata|algo (mais )?barato|menor preco)/.test(t)) return "cheaper";
  if (/\b(melhor|mais completo|mais completa|superior|mais robusto|mais robusta|maior|premium|upgrade)\b/.test(t) && /\b(tem|existe|algo|alguma|uma|um|opcao|versao|modelo|que)\b/.test(t) && !/\b(qual|diferenca|compar)/.test(t)) return "upgrade";
  if (/\b(o que|oq|qual|quais|algo|alguma coisa)\b.{0,25}\b(combina|complementa|acompanha|vai bem|completa)|\bcombina com (ele|ela|isso|esse|essa|este|esta|o |a )|\bcomplement/.test(t)) return "complement";
  return null;
}

export type PickCriterion = "cheapest" | "priciest";

/**
 * Superlativo sobre os produtos JÁ MOSTRADOS ("E o mais barato?", "qual desses é o mais caro?"): é uma ESCOLHA entre
 * eles, não um pedido de opções novas. Achado da validação real do Luna (2026-12-10): "E o mais barato?" caía em
 * `detectPreIntent` = "cheaper" (buscar algo mais barato do que o mostrado) e a resposta saía genérica. Comparativos
 * ("tem algo mais barato?", "outra opção mais em conta") continuam em "cheaper".
 */
export function detectPickAmongShown(text: string): PickCriterion | null {
  const t = normalizeText(text);
  if (t.length > 80) return null;
  if (/\b(tem|tenha|existe|existem|algum|alguma|algo|outr[oa]s?|opcoes|mais baratos|mais baratas|mais caros|mais caras|do que|que esse|que essa|que esses|que essas|versao|loja|site|voces)\b/.test(t)) return null;
  if (/\b(o|a)\s+mais\s+(barat[oa]|em conta|economic[oa])\b|\b(o|a)\s+de\s+menor\s+(preco|valor)\b/.test(t)) return "cheapest";
  if (/\b(o|a)\s+mais\s+car[oa]\b|\b(o|a)\s+de\s+maior\s+(preco|valor)\b/.test(t)) return "priciest";
  return null;
}

/** Escolha determinística entre os produtos mostrados (empate = todos os empatados). */
export function pickAmongShown(shown: CatalogProduct[], criterion: PickCriterion): CatalogProduct[] {
  if (shown.length < 2) return [];
  const prices = shown.map((p) => p.priceMinCents);
  const alvo = criterion === "cheapest" ? Math.min(...prices) : Math.max(...prices);
  return shown.filter((p) => p.priceMinCents === alvo);
}

const words = (s: string) => normalizeText(s).split(" ").filter((w) => w.length >= 4 && !["acrilico", "decor", "para", "com"].includes(w));

/** Produto de referência: o citado no texto; senão o único do carrinho/última lista/página; vários → o primeiro exibido (o discutido). */
export function resolveBaseProduct(text: string, c: { last: CatalogProduct[]; cart: CatalogProduct[]; page: CatalogProduct | null; all: CatalogProduct[] }): CatalogProduct | null {
  const tw = new Set(words(text));
  const pool = [...c.last, ...c.cart, ...(c.page ? [c.page] : [])];
  // Etapa 3: entre os citados, o de MAIOR correspondência (palavras do título presentes − ausentes); empate → o já exibido.
  // Achado: "Organizador de Maquiagem Cesena" resolvia para o Porta Cápsulas Cesena; "Porta Colar Monza" para o Monza Duplo.
  const candidatos = Array.from(new Map(pool.concat(c.all).map((p) => [p.productId, p])).values())
    .filter((p) => words(p.title).some((w) => tw.has(w) && !["organizador", "porta", "quadro", "decorativo", "maquiagem"].includes(w)));
  if (candidatos.length) {
    const nota = (p: CatalogProduct) => { const ws = words(p.title); const hit = ws.filter((w) => tw.has(w)).length; return hit * 2 - (ws.length - hit); };
    const naLista = new Set(pool.map((p) => p.productId));
    return candidatos.sort((a, b) => nota(b) - nota(a) || Number(naLista.has(b.productId)) - Number(naLista.has(a.productId)))[0];
  }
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

/**
 * Etapa 2 — pergunta de USO ("Serve para guardar perfumes?", "Dá pra colocar canetas?", "Cabem cápsulas Nespresso?").
 * Devolve os termos do objeto citado; o backend confere nas FICHAS se esse uso aparece (nunca o modelo deduz).
 */
const USO_STOP = new Set(["serve", "serviria", "servem", "da", "pra", "para", "guardar", "colocar", "organizar", "por", "usar", "como", "isso", "esse", "essa", "ele", "ela", "meus", "minhas", "meu", "minha", "os", "as", "o", "a", "de", "do", "da", "uns", "umas", "algum", "alguma", "cabe", "cabem", "comporta", "caber", "tambem", "tb", "nele", "nela", "dentro", "acrilico", "peca", "produto"]);
export function detectUseQuestion(text: string): string[] | null {
  const t = normalizeText(text);
  if (t.length > 120) return null;
  // Etapa 4: "o de 42 cabe numa prateleira de 45 cm?" é pergunta de MEDIDA sobre a peça em foco, não de uso (achado L04).
  if (/\b\d{1,3}\s?cm\b/.test(t) || /\bcabe(m)? (n[ao]s?|num|numa|em|dentro|ali|aqui|la)\b/.test(t)) return null;
  if (!/\b(serve(m|ria)? (para|pra)|da (pra|para) (guardar|colocar|usar|organizar)|cabe(m)? (um|uma|uns|umas|meu|minha|meus|minhas)?\s*\w+|comporta)\b/.test(t)) return null;
  const objs = t.split(" ").filter((w) => w.length >= 4 && !USO_STOP.has(w) && !/^\d+$/.test(w));
  return objs.length ? objs.slice(0, 3) : null;
}

/** Produtos cuja FICHA (título, descrição, ambientes) cita o objeto perguntado — singular/plural tolerados. */
export function productsCitingUse(products: CatalogProduct[], objetos: string[], limit = 3): CatalogProduct[] {
  const stems = objetos.map((o) => singular(o)).filter((o) => o.length >= 4);
  return products.filter((p) => p.available && stems.some((s) => new RegExp(`\\b${s}`).test(normalizeText(`${p.title} ${p.description} ${p.environments.join(" ")}`)))).slice(0, limit);
}

/**
 * Etapa 3 — quando sugerir complemento/combinação. Não transformar toda conversa em venda: complemento só quando a pessoa PEDE
 * ("o que combina?", "montar o cantinho") ou acabou de DECIDIR um produto; nunca no fechamento ("adicionei, e agora?", "só ele")
 * nem em interesse ("gostei"), preço ou política.
 */
export function complementAllowed(text: string, cartItems: number): { complementos: boolean; combinacao: boolean; fechamento: boolean } {
  const t = normalizeText(text);
  const pedido = /\b(combina|complement|acompanha|vai bem|completar|o que mais|mais alguma (coisa|peca))\b/.test(t);
  const montar = /\b(montar|monte|combinacao|conjunto|kit|completo|completa|inteir[oa]|cantinho)\b/.test(t);
  const fechamento = /\b(finaliz|checkout|e agora|como (pago|finalizo|compro)|adicionei|ja coloquei|ja adicionei|pronto|so (ele|ela|isso|esse|essa)( mesmo)?|mais nada|nao quero mais|nada mais|era so isso)\b/.test(t);
  const decidiu = /\b(vou levar|vou querer|quero (comprar|levar|esse|essa|este|esta)|fechado|pode (colocar|adicionar)|coloca no carrinho|adiciona)\b/.test(t);
  return { complementos: !fechamento && (pedido || (decidiu && cartItems === 0)), combinacao: !fechamento && montar, fechamento };
}

/** "Vou pensar" (e variações): a pessoa vai decidir depois — resumo útil, sem pressão. */
export function isThinkItOver(text: string): boolean {
  const t = normalizeText(text);
  return t.length <= 80 && /\b(vou pensar|preciso pensar|deixa eu pensar|vou ver (com calma|depois|melhor)|depois (eu )?(vejo|volto|decido)|vou decidir depois|vou analisar|ainda (estou|to) pensando)\b/.test(t);
}

/** Referência ordinal ("o segundo", "me fala mais do primeiro", "o terceiro que você mostrou") → posição 1..3, ou null. */
export function ordinalReference(text: string): number | null {
  const t = normalizeText(text);
  if (t.length > 90) return null;
  const m = t.match(/\b(?:o|a|do|da|no|na|pelo|pela)\s+(primeir|segund|terceir)[oa]\b/);
  return m ? ({ primeir: 1, segund: 2, terceir: 3 } as Record<string, number>)[m[1]] : null;
}

/**
 * Etapa 4 — "O de 42 cabe numa prateleira de 45 cm?": pergunta de ENCAIXE sobre uma variante do produto em foco. Devolve a
 * medida da variante citada e o espaço; o backend responde com a conta (achado: o modelo respondia só "Sim.").
 */
export function fitQuestion(text: string): { variante: number; espaco: number } | null {
  const t = normalizeText(text);
  const m = t.match(/\b(?:o|a|o de|a de|de)\s*(\d{1,3})\b[^?]{0,40}\bcabe(?:m)?\b[^?]{0,50}?\b(\d{1,3})\s?cm\b/);
  return m ? { variante: Number(m[1]), espaco: Number(m[2]) } : null;
}
/** Gosto/preferência ("ela gosta de café", "ele adora vinho") = necessidade nova, mesmo com produtos já exibidos. */
export function isPreferenceNeed(text: string): boolean {
  return /\b(gosta|gostam|adora|adoram|curte|curtem|ama|amam|e fa de|apaixonad[oa] por)\b/.test(normalizeText(text));
}
