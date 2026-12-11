/**
 * Fase 2 — carrinho, cross/upsell, combinações e métricas: regras determinísticas do backend.
 * Fixture = snapshot público real de vitredecor.com (47 produtos). Nada aqui chama IA nem rede.
 */
import * as fs from "fs";
import * as path from "path";
import { typeKey, usageGroups, volumeCm3 } from "../web_channel/commerce";
import { normalizeShopifyProduct, type CatalogProduct } from "../web_channel/shopify_catalog";
import { executeVitreTool, schemasForFeatures, VITRE_TOOL_SCHEMAS, toCard, type VitreToolContext } from "../web_channel/vitre_web_tools";
import { checkProposalItem, crossSellCandidates, NO_FEATURES, parseFeatures, resolveCart, safeProposal, sanitizeCartIn, sessionTag, upgradeCandidates, productFromPagePath, buildProposal, eventDedupeId, type WebFeatures } from "../web_channel/commerce";
import { parseWebConfig } from "../web_channel/web_config";
import { buildContextBlock } from "../web_channel/conversation_context";
import { EMPTY_STATE } from "../web_channel/conversation_context";
import { buildVitreSystemPrompt } from "../web_channel/vitre_brand_profile";

const STORE = "https://vitredecor.com";
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "vitre_products_raw.json"), "utf8")).products as Record<string, unknown>[];
const products: CatalogProduct[] = raw.map((p) => normalizeShopifyProduct(p as never, STORE)).filter((p): p is CatalogProduct => !!p);
const single = products.find((p) => p.variants.length === 1 && p.available)!;
const multi = products.find((p) => p.variants.length > 1 && p.variants.every((v) => v.available))!;
const ALL: WebFeatures = { cartAdd: true, cartView: true, complements: true, upsell: true, combos: true, metrics: true, knowledge: true, attribution: true, transferCode: false, contactCapture: false };

function ctx(over: Partial<VitreToolContext> = {}): VitreToolContext {
  return {
    atendimentoId: "web_vitre_test",
    catalog: { snapshot: { products, fetchedAt: Date.now(), source: "fixture", storeBaseUrl: STORE }, stale: false },
    storeBaseUrl: STORE, visitorTexts: [], cards: [], verifiedPricesCents: new Set(), verifiedUrls: new Set(),
    handoff: null, performHandoff: jest.fn(async () => undefined),
    features: ALL, cart: [], recusados: [], sessionTag: "vlr_0123456789abcdef", proposal: null,
    ...over,
  };
}

describe("recursos da Fase 2 vêm desligados por padrão", () => {
  test("config sem features = tudo desligado; só `true` literal liga", () => {
    expect(parseWebConfig({}).features).toEqual(NO_FEATURES);
    expect(parseFeatures({ cartAdd: "true", cartView: 1, combos: true })).toEqual({ ...NO_FEATURES, combos: true });
  });
  test("sem recursos, o modelo nem recebe as ferramentas de carrinho/upgrade/combinação", () => {
    const names = schemasForFeatures(NO_FEATURES).map((t) => t.name);
    for (const n of ["propor_carrinho", "montar_combinacao", "sugerir_upgrade"]) expect(names).not.toContain(n);
    expect(schemasForFeatures(ALL).map((t) => t.name)).toEqual(expect.arrayContaining(["propor_carrinho", "montar_combinacao", "sugerir_upgrade"]));
    expect(VITRE_TOOL_SCHEMAS.length).toBe(12);
  });
  test("mesmo se o modelo chamar à força, a ferramenta recusa (FEATURE_OFF) e nada é proposto", async () => {
    const c = ctx({ features: NO_FEATURES });
    const r = await executeVitreTool("propor_carrinho", { acao: "adicionar", itens: [{ produtoId: single.productId, varianteId: null, quantidade: 1 }] }, c);
    expect(r.ok).toBe(false); expect(r.errorCode).toBe("FEATURE_OFF"); expect(c.proposal).toBeNull();
  });
  test("prompt só ganha a jornada de carrinho com recursos ligados", () => {
    expect(buildVitreSystemPrompt({ storeBaseUrl: STORE, catalogStale: false })).not.toContain("propor_carrinho");
    expect(buildVitreSystemPrompt({ storeBaseUrl: STORE, catalogStale: false, features: ALL })).toContain("propor_carrinho");
  });
});

describe("validação de itens propostos (A, B, C, M, Q)", () => {
  test("A/C: produto de variante única + 2 unidades → item com preço, nome e imagem do CATÁLOGO, não do modelo", () => {
    const r = checkProposalItem(products, { produtoId: single.productId, varianteId: null, quantidade: 2 });
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.item.unitCents).toBe(single.variants[0].priceCents); expect(r.item.quantity).toBe(2); expect(r.item.title).toBe(single.title); expect(r.item.variantId).toBe(single.variants[0].variantId); }
  });
  test("B: várias variantes sem escolha → VARIANTE_AMBIGUA com as opções (a ValerIA não escolhe sozinha)", () => {
    const r = checkProposalItem(products, { produtoId: multi.productId, varianteId: null, quantidade: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.code).toBe("VARIANTE_AMBIGUA"); expect(r.variantes!.length).toBe(multi.variants.length); }
  });
  test("B: variante escolhida e válida é aceita", () => {
    const v = multi.variants[1];
    const r = checkProposalItem(products, { produtoId: multi.productId, varianteId: v.variantId, quantidade: 1 });
    expect(r.ok && r.item.variantId === v.variantId && r.item.unitCents === v.priceCents).toBe(true);
  });
  test("Q: variante de OUTRO produto, id inventado, produto inexistente e quantidades absurdas são recusados", () => {
    expect(checkProposalItem(products, { produtoId: multi.productId, varianteId: single.variants[0].variantId, quantidade: 1 })).toMatchObject({ ok: false, code: "VARIANTE_INVALIDA" });
    expect(checkProposalItem(products, { produtoId: multi.productId, varianteId: "99999999999", quantidade: 1 })).toMatchObject({ ok: false, code: "VARIANTE_INVALIDA" });
    expect(checkProposalItem(products, { produtoId: "123", varianteId: null, quantidade: 1 })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    for (const q of [0, -3, 21, 1000]) expect(checkProposalItem(products, { produtoId: single.productId, varianteId: null, quantidade: q })).toMatchObject({ ok: false, code: "QUANTIDADE_INVALIDA" });
  });
  test("M: variante indisponível nunca vira proposta", () => {
    const p = JSON.parse(JSON.stringify(single)) as CatalogProduct; p.variants[0].available = false; p.available = false;
    expect(checkProposalItem([p], { produtoId: p.productId, varianteId: null, quantidade: 1 })).toMatchObject({ ok: false, code: "INDISPONIVEL" });
  });
});

describe("propor_carrinho / montar_combinacao", () => {
  test("adicionar: gera proposta com total pelos preços reais e registra preços/urls como verificados", async () => {
    const c = ctx();
    const r = await executeVitreTool("propor_carrinho", { acao: "adicionar", itens: [{ produtoId: single.productId, varianteId: null, quantidade: 3 }] }, c);
    expect(r.ok).toBe(true);
    expect(c.proposal!.kind).toBe("add"); expect(c.proposal!.totalCents).toBe(single.variants[0].priceCents * 3); expect(c.proposal!.tag).toBe("vlr_0123456789abcdef");
  });
  test("remover/alterar só itens que ESTÃO no carrinho do visitante", async () => {
    const v = single.variants[0].variantId;
    const vazio = await executeVitreTool("propor_carrinho", { acao: "remover", itens: [{ produtoId: single.productId, varianteId: v, quantidade: 1 }] }, ctx());
    expect(vazio.errorCode).toBe("NAO_ESTA_NO_CARRINHO");
    const cart = resolveCart([{ variantId: v, quantity: 2 }], products).lines;
    const c = ctx({ cart });
    const ok = await executeVitreTool("propor_carrinho", { acao: "alterar_quantidade", itens: [{ produtoId: single.productId, varianteId: v, quantidade: 5 }] }, c);
    expect(ok.ok).toBe(true); expect(c.proposal!.kind).toBe("change"); expect(c.proposal!.items[0].quantity).toBe(5);
  });
  test("campos extras (preço, desconto) injetados pelo modelo são rejeitados", async () => {
    const r = await executeVitreTool("propor_carrinho", { acao: "adicionar", itens: [{ produtoId: single.productId, varianteId: null, quantidade: 1, preco: 1 }] }, ctx());
    expect(r.ok).toBe(false);
  });
  test("I: combinação de 2 a 5 produtos reais, total calculado, sem desconto de kit", async () => {
    const [a, b] = products.filter((p) => p.variants.length === 1 && p.available);
    const c = ctx();
    const r = await executeVitreTool("montar_combinacao", { titulo: "Penteadeira organizada", itens: [{ produtoId: a.productId, varianteId: null, quantidade: 1 }, { produtoId: b.productId, varianteId: null, quantidade: 1 }] }, c);
    expect(r.ok).toBe(true);
    expect(c.proposal!.kind).toBe("combo"); expect(c.proposal!.totalCents).toBe(a.variants[0].priceCents + b.variants[0].priceCents); expect(c.proposal!.label).toBe("Penteadeira organizada");
    const um = await executeVitreTool("montar_combinacao", { titulo: "x", itens: [{ produtoId: a.productId, varianteId: null, quantidade: 1 }] }, ctx());
    expect(um.ok).toBe(false);
  });
});

describe("carrinho e contexto (D, P)", () => {
  test("sanitizeCartIn aceita só ids numéricos e quantidades 1..999, sem duplicar nem passar de 30", () => {
    expect(sanitizeCartIn([{ variantId: 123456, quantity: 2 }, { variantId: "abc", quantity: 1 }, { variantId: "123456", quantity: 3 }, { variantId: "999999", quantity: 0 }, { variantId: "888888", quantity: 5000 }, null, "x"])).toEqual([{ variantId: "123456", quantity: 2 }]);
    expect(sanitizeCartIn("nada")).toEqual([]);
    expect(sanitizeCartIn(Array.from({ length: 80 }, (_, i) => ({ variantId: String(100000 + i), quantity: 1 }))).length).toBe(30);
  });
  test("resolveCart usa nomes e preços do catálogo; itens desconhecidos são ignorados (não vão ao modelo)", () => {
    const r = resolveCart([{ variantId: single.variants[0].variantId, quantity: 2 }, { variantId: "55555555", quantity: 1 }], products);
    expect(r.lines.length).toBe(1); expect(r.unknown).toBe(1); expect(r.subtotalCents).toBe(single.variants[0].priceCents * 2);
  });
  test("contexto do modelo traz carrinho verificado, página atual e dispensados — sem token de carrinho nem dado pessoal", () => {
    const cart = resolveCart([{ variantId: single.variants[0].variantId, quantity: 1 }], products);
    const page = productFromPagePath(products, `/products/${multi.handle}`);
    expect(page!.productId).toBe(multi.productId);
    expect(productFromPagePath(products, "/collections/todos")).toBeNull();
    const b = buildContextBlock({ currentText: "qual o tamanho desse?", state: EMPTY_STATE, lastProducts: [], cart, page, recusados: [multi] });
    expect(b).toContain("PÁGINA ATUAL"); expect(b).toContain("CARRINHO ATUAL"); expect(b).toContain("DISPENSOU"); expect(b).toContain(single.title);
    expect(b).not.toMatch(/token|cart_token|key=/i);
  });
});

describe("cross-sell e upsell (E, F, G, H)", () => {
  test("E: complementos nunca repetem item do carrinho nem produto dispensado, e respeitam o orçamento", () => {
    const base = products.find((p) => p.available && crossSellCandidates(products, [p], new Set(), null).length > 1)!;
    const sem = crossSellCandidates(products, [base], new Set(), null);
    expect(sem.length).toBeGreaterThan(0);
    const dispensado = sem[0].productId;
    const com = crossSellCandidates(products, [base], new Set([dispensado]), null);
    expect(com.map((p) => p.productId)).not.toContain(dispensado);
    expect(com.map((p) => p.productId)).not.toContain(base.productId);
    const teto = 20_000;
    crossSellCandidates(products, [base], new Set(), teto).forEach((p) => expect(p.priceMinCents).toBeLessThanOrEqual(teto));
  });
  test("F: recusa (dispensar) tira o produto das sugestões via ferramenta", async () => {
    const base = products.find((p) => p.available && crossSellCandidates(products, [p], new Set(), null).length > 1)!;
    const c1 = ctx(); const r1 = await executeVitreTool("sugerir_complementares", { produtoId: base.productId }, c1);
    const ids = ((r1.data as { complementares: Array<{ produtoId: string }> }).complementares).map((x) => x.produtoId);
    expect(ids.length).toBeGreaterThan(0);
    const c2 = ctx({ recusados: [ids[0]] }); const r2 = await executeVitreTool("sugerir_complementares", { produtoId: base.productId }, c2);
    expect(((r2.data as { complementares: Array<{ produtoId: string }> }).complementares).map((x) => x.produtoId)).not.toContain(ids[0]);
  });
  test("H: upgrade = mesmo TIPO, mais caro, disponível, dentro do teto e com ganho MEDIDO de volume; nunca acima do teto", () => {
    const base = [...products].filter((p) => p.available).sort((a, b) => a.priceMinCents - b.priceMinCents).find((p) => upgradeCandidates(products, p, null, new Set()).length > 0)!;
    expect(base).toBeTruthy();
    const ups = upgradeCandidates(products, base, null, new Set());
    ups.forEach((u) => { expect(typeKey(u)).toBe(typeKey(base)); expect(u.priceMinCents).toBeGreaterThan(base.priceMinCents); expect(volumeCm3(u)!).toBeGreaterThanOrEqual(volumeCm3(base)! * 1.15); });
    expect(upgradeCandidates(products, base, base.priceMinCents, new Set())).toEqual([]);
  });
  test("matriz de afinidade: complemento é OUTRO tipo de produto, do mesmo universo de uso; nunca substituto; sem afinidade = sem sugestão", () => {
    const base = products.find((p) => p.available && crossSellCandidates(products, [p], new Set(), null).length > 0)!;
    const cs = crossSellCandidates(products, [base], new Set(), null);
    cs.forEach((c) => { expect(typeKey(c)).not.toBe(typeKey(base)); expect([...usageGroups(c)].some((g) => usageGroups(base).has(g))).toBe(true); });
    const solo = products.find((p) => p.available && usageGroups(p).size === 0)!;
    if (solo) expect(crossSellCandidates(products, [solo], new Set(), null)).toEqual([]);
  });
  test("sugerir_upgrade só devolve diferenças reais da ficha e marca o papel do cartão", async () => {
    const base = [...products].filter((p) => p.available).sort((a, b) => a.priceMinCents - b.priceMinCents).find((p) => upgradeCandidates(products, p, null, new Set()).length > 0)!;
    const c = ctx({ features: ALL });
    const r = await executeVitreTool("sugerir_upgrade", { produtoId: base.productId }, c);
    expect(r.ok).toBe(true); expect(c.upsellShown).toBe(true);
    const ops = (r.data as { opcoesSuperiores: Array<{ produtoId: string; diferencas: { diferencaPrecoCents: number } }> }).opcoesSuperiores;
    ops.forEach((o) => expect(o.diferencas.diferencaPrecoCents).toBeGreaterThan(0));
    expect(c.cards[0].role).toBe("upsell");
  });
  test("cartões de produto com várias variantes oferecem a lista (o visitante escolhe)", () => {
    const card = toCard(multi);
    expect(card.variantId).toBeNull(); expect(card.variants!.length).toBe(multi.variants.length);
    expect(toCard(single).variants).toBeUndefined();
  });
});

describe("proposta é validada na SAÍDA (visitante só recebe estrutura segura)", () => {
  test("safeProposal rejeita ids não numéricos, quantidades absurdas e imagens fora da CDN", () => {
    const ok = buildProposal("add", [{ productId: "1", variantId: "123456", title: "X", variantTitle: null, quantity: 1, unitCents: 1000, compareAtCents: null, image: "https://cdn.shopify.com/a.jpg", url: "https://vitredecor.com/products/x" }], sessionTag("a".repeat(64)));
    expect(safeProposal(ok)).not.toBeNull();
    expect(safeProposal({ ...ok, items: [{ ...ok.items[0], variantId: "abc" }] })).toBeNull();
    expect(safeProposal({ ...ok, items: [{ ...ok.items[0], quantity: 5000 }] })).toBeNull();
    expect(safeProposal({ ...ok, items: [{ ...ok.items[0], image: "https://evil.example/a.jpg" }] })!.items[0].image).toBeNull();
    expect(safeProposal({ ...ok, kind: "hack" })).toBeNull();
  });
  test("tag opaca = prefixo do hash da sessão (nunca o token)", () => {
    expect(sessionTag("ab".repeat(32))).toBe("vlr_" + "ab".repeat(8));
  });
  test("O: o mesmo evento (retry/duplo clique) tem o mesmo id de deduplicação; sessões diferentes não colidem", () => {
    expect(eventDedupeId("s1", "evt_12345678")).toBe(eventDedupeId("s1", "evt_12345678"));
    expect(eventDedupeId("s1", "evt_12345678")).not.toBe(eventDedupeId("s2", "evt_12345678"));
  });
});

import { extractVisitorName } from "../web_channel/conversation_context";
describe("humanização pelo nome (opcional, sem adivinhar)", () => {
  const vocab = new Set(products.flatMap((p) => `${p.title} ${p.category}`.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/\s+/)).filter((w) => w.length >= 3));
  const nome = (t: string, first = true) => extractVisitorName(t, { firstMessage: first, vocab });
  test("frases explícitas e resposta curta à pergunta de abertura", () => {
    expect(nome("Marina")).toBe("Marina");
    expect(nome("Ana Paula")).toBe("Ana Paula");
    expect(nome("Meu nome é carla e procuro um presente", false)).toBe("Carla");
    expect(nome("me chamo Beatriz", false)).toBe("Beatriz");
    expect(nome("pode me chamar de Lu", false)).toBe("Lu");
    expect(nome("na verdade me chamo Fernanda", false)).toBe("Fernanda");
  });
  test("NÃO trata saudação, produto, pergunta ou pedido como nome", () => {
    for (const t of ["Oi", "Olá", "Bom dia", "oi tudo bem?", "Procuro um porta vinho", "Quero ver bandejas", "Bandeja", "Organizador", "Maquiagem", "Presentes até R$ 300", "marina", "Preciso de ajuda", "Falar com uma pessoa", "Quanto custa?"]) expect(nome(t)).toBeNull();
  });
  test("resposta curta só vale na PRIMEIRA mensagem", () => {
    expect(nome("Marina", false)).toBeNull();
  });
});

import { chunkText, mainContentText, sanitizeKnowledgeText, searchKnowledge } from "../web_channel/store_knowledge";
describe("conhecimento institucional da loja", () => {
  test("remove links, e-mails, transportadoras e prazos em dias (ainda não confirmados)", () => {
    const t = sanitizeKnowledgeText("Troca em até 7 dias após o recebimento. Entrega em 5 a 15 dias úteis pelos Correios. Veja https://x.com e fale com a@b.com.");
    expect(t).toContain("7 dias"); expect(t).not.toMatch(/Correios|5 a 15|https?:|@/);
  });
  test("extrai só o <main>, sem menu, rodapé, script nem formulário", () => {
    const t = mainContentText("<header>MENU</header><script>x()</script><main><h1>Cuidados</h1><p>Use pano macio.</p><form>CAMPO</form></main><footer>RODAPÉ</footer>");
    expect(t).toContain("Use pano macio"); expect(t).not.toMatch(/MENU|RODAPÉ|CAMPO|x\(\)/);
  });
  test("recuperação seletiva: no máximo 3 trechos curtos e só o que combina com o tema", () => {
    const ps = [...chunkText("policy", "Troca e devolução", "https://v/p1", "Você pode solicitar troca ou devolução em até 7 dias. O produto deve estar sem uso."), ...chunkText("page", "Cuidados com o acrílico", "https://v/p2", "Limpe o acrílico com pano macio e sabão neutro."), ...chunkText("page", "Sobre a Vitre", "https://v/p3", "A Vitre cria peças autorais em acrílico.")];
    expect(searchKnowledge(ps, "como limpar acrílico")[0].title).toBe("Cuidados com o acrílico");
    expect(searchKnowledge(ps, "troca devolução").length).toBeLessThanOrEqual(3);
    expect(searchKnowledge(ps, "qualquer outra coisa sem relação")).toEqual([]);
    ps.forEach((p) => expect(p.text.length).toBeLessThanOrEqual(700));
  });
});
