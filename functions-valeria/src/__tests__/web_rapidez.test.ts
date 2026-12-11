import { detectFastIntent, fastReplyText } from "../web_channel/fast_intents";
import { intentToolFlags, schemasForFeatures } from "../web_channel/vitre_web_tools";
import { buildVitreSystemPrompt } from "../web_channel/vitre_brand_profile";
import type { CartCtxLine } from "../web_channel/commerce";

const L = (title: string, q = 1, v: string | null = null): CartCtxLine => ({ productId: "1" + title.length, variantId: "2" + title.length + "000", title: title + " | Vitre Decor", variantTitle: v, quantity: q, unitCents: 8000, available: true });
const cart2 = [L("Porta Vinho em Acrílico Cosenza", 3), L("Organizador de Maquiagem em Acrílico Cesena", 1)];
const on = (cart: CartCtxLine[]) => ({ cart, cartEnabled: true });

describe("caminho rápido: conservador", () => {
  test.each(["o que tem no meu carrinho?", "qual o subtotal?", "quanto deu o total do carrinho", "quanto está dando meu carrinho?", "quais produtos tem no meu carrinho?", "meu carrinho"])("consultar carrinho: '%s'", (t) => {
    expect(detectFastIntent(t, on(cart2))?.type).toBe("cart_view");
  });
  // Hotfix 2026-12-10: "ver/mostrar/ir para o carrinho" = ABRIR o carrinho oficial (um botão), não o resumo repetido no chat.
  test.each(["ver meu carrinho", "quero ver meu carrinho", "Quero ver meu carrinho.", "me mostra meu carrinho", "quero ir para o carrinho", "abrir o carrinho", "me leva pro carrinho"])("abrir carrinho: '%s'", (t) => {
    expect(detectFastIntent(t, on(cart2))?.type).toBe("cart_open");
  });
  test("abrir carrinho: texto sem 'botão'/'no seu carrinho'/'finalizar minha compra' (não aciona WhatsApp nem cartão duplicado)", () => {
    const tx = fastReplyText({ type: "cart_open" }, { lines: cart2, subtotalCents: 50000 });
    expect(tx).not.toMatch(/bot[aã]o|no seu carrinho|finalizar minha compra/i);
    expect(tx).toMatch(/Abrir meu carrinho/);
    expect(fastReplyText({ type: "cart_open" }, { lines: [], subtotalCents: 0 })).toMatch(/vazio/);
  });
  test.each(["quero ver outro carrinho de chá", "ver carrinhos de bebida", "quero comprar o carrinho bar"])("produto 'carrinho' não é abrir carrinho: '%s'", (t) => {
    expect(detectFastIntent(t, on(cart2))?.type).not.toBe("cart_open");
  });
  test.each(["Quero finalizar a compra", "finalizar", "ir para o checkout", "fechar pedido"])("checkout: '%s'", (t) => {
    expect(detectFastIntent(t, on(cart2))?.type).toBe("checkout");
  });
  test("checkout sem itens não é caminho rápido", () => { expect(detectFastIntent("finalizar compra", on([]))).toBeNull(); });
  test("remover/alterar só com UMA linha inequívoca", () => {
    const r = detectFastIntent("tira o porta vinho cosenza", on(cart2)); expect(r?.type).toBe("remove");
    const c = detectFastIntent("mude o cosenza para 2 unidades", on(cart2)); expect(c && c.type === "change" && c.quantity).toBe(2);
    expect(detectFastIntent("tira o organizador", on(cart2))?.type).toBe("remove");
    expect(detectFastIntent("tira isso", on(cart2))).toBeNull();                    // ambíguo (2 itens)
    expect(detectFastIntent("tira isso", on([cart2[0]]))?.type).toBe("remove");     // 1 item só
    expect(detectFastIntent("mude para 3", on(cart2))).toBeNull();                  // não diz qual
    expect(detectFastIntent("mude o cosenza para 3 unidades", on([L("Porta Vinho em Acrílico Cosenza", 3)]))).toBeNull(); // já são 3
  });
  test("mensagens de compra/dúvida NÃO caem no caminho rápido", () => {
    for (const t of ["quero um porta vinho", "tem algo mais barato que o carrinho?", "coloca mais um no carrinho", "quero dar um presente", "qual a medida do cosenza?", "posso trocar a imagem?", "quero comprar o quadro e finalizar depois"]) expect(detectFastIntent(t, on(cart2))).toBeNull();
  });
  test("apagar conversa: orientação sem IA e sem humano", () => {
    const i = detectFastIntent("quero apagar minha conversa", { cart: [], cartEnabled: false });
    expect(i?.type).toBe("delete_conversation");
    expect(fastReplyText(i!, { lines: [], subtotalCents: 0 })).toMatch(/Apagar esta conversa/);
    expect(detectFastIntent("apagar o porta vinho do carrinho", on(cart2))).toBeNull();
  });
  test("texto do carrinho traz itens e subtotal verificados", () => {
    const t = fastReplyText({ type: "cart_view" }, { lines: cart2, subtotalCents: 32000 });
    expect(t).toMatch(/3× Porta Vinho/); expect(t).toMatch(/Subtotal: R\$ 320,00/); expect(t).toMatch(/no seu carrinho/i);
  });
});

describe("ferramentas por intenção (modo enxuto)", () => {
  const F = { cartAdd: true, cartView: true, complements: true, upsell: true, combos: true, metrics: true, knowledge: true, attribution: true, transferCode: false, contactCapture: false };
  const names = (t: string, p = false) => schemasForFeatures(F, intentToolFlags(t, { personalizacao: p })).map((x) => x.name);
  test("compra simples: sem handoff/WhatsApp/contato/comparar/loja e sem mostrar_produtos", () => {
    const n = names("quero um porta vinho até 300");
    expect(n).toEqual(expect.arrayContaining(["buscar_produtos", "detalhar_produto", "propor_carrinho", "sugerir_complementares", "sugerir_upgrade", "montar_combinacao"]));
    for (const x of ["solicitar_atendimento_humano", "encaminhar_whatsapp", "registrar_contato", "mostrar_produtos"]) expect(n).not.toContain(x);
  });
  test("na dúvida a ferramenta fica disponível", () => {
    expect(names("quero falar com uma vendedora")).toContain("solicitar_atendimento_humano");
    expect(names("tem como personalizar com minha logo?")).toContain("encaminhar_whatsapp");
    expect(names("qual a diferença entre os dois?")).toContain("comparar_produtos");
    expect(names("como funciona a troca?")).toContain("consultar_loja");
    expect(names("meu e-mail é a@b.com")).toContain("registrar_contato");
    expect(names("ok", true)).toContain("encaminhar_whatsapp");
  });
  test("sem modo enxuto o conjunto é o completo (comportamento anterior)", () => { expect(schemasForFeatures(F).length).toBe(12); });
});

describe("prompt enxuto", () => {
  const F = { cartAdd: true, cartView: true, complements: true, upsell: true, combos: true, metrics: true, knowledge: true, attribution: true, transferCode: false, contactCapture: false };
  const base = { storeBaseUrl: "https://vitredecor.com", catalogStale: false, teamAvailableNow: true, teamHoursLabel: "seg-sex", features: F };
  test("tamanho e regras essenciais preservadas", () => {
    const p = buildVitreSystemPrompt(base);
    expect(p.length).toBeLessThan(9500);
    for (const re of [/assistente virtual com inteligência artificial/, /não repita a apresentação/, /IMEDIATAMENTE/, /Nunca invente produto, preço, desconto/, /NUNCA ofereça equipe ou WhatsApp/, /prefiro chamar uma pessoa/, /propor_carrinho/, /sugerir_complementares/, /sugerir_upgrade/, /montar_combinacao/, /consultar_loja/, /NÃO reexiba o recusado/, /nunca informe prazo de transporte/, /Nunca cite produto, acessório ou categoria/]) expect(p).toMatch(re);
    expect(p).not.toMatch(/VR Marcas/);
  });
  test("regras detalhadas de personalização só quando o assunto aparece", () => {
    expect(buildVitreSystemPrompt(base)).not.toMatch(/Personalização NÃO é variante/);
    expect(buildVitreSystemPrompt({ ...base, custom: true })).toMatch(/Personalização NÃO é variante/);
  });
});

import { detectPreIntent, cheaperInCategory, resolveBaseProduct } from "../web_channel/pre_intents";
import { parseBudgetCents } from "../web_channel/conversation_context";
import { normalizeShopifyProduct } from "../web_channel/shopify_catalog";
import * as fs from "fs"; import * as path from "path";
const RAW = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "vitre_products_raw.json"), "utf8")).products;
const CAT = RAW.map((r: never) => normalizeShopifyProduct(r, "https://vitredecor.com")).filter(Boolean);
const byT = (re: RegExp) => CAT.find((p: { title: string }) => re.test(p.title));

describe("intenções antecipadas (backend roda a consulta verificada antes do modelo)", () => {
  test("detecta só frases claras", () => {
    expect(detectPreIntent("Tem algo mais barato?")).toBe("cheaper");
    expect(detectPreIntent("O que combina com ele?")).toBe("complement");
    expect(detectPreIntent("Tem uma versão melhor? Posso gastar até R$ 300")).toBe("upgrade");
    for (const t of ["Quero um porta vinho", "qual a diferença entre os dois?", "Quero dar um presente", "coloca no carrinho"]) expect(detectPreIntent(t)).toBeNull();
  });
  test("mais barato = MESMA categoria (nunca porta-guardanapo para maquiagem) e abaixo do menor mostrado", () => {
    const cesena = byT(/Maquiagem em Acr[ií]lico Cesena/i), ancona = byT(/Maquiagem Ancona/i);
    const list = cheaperInCategory(CAT, [cesena, ancona], null);
    expect(list.length).toBeGreaterThan(0);
    list.forEach((p: { priceMinCents: number; title: string }) => { expect(p.priceMinCents).toBeLessThan(cesena.priceMinCents); expect(p.title).not.toMatch(/guardanapo|talher/i); });
    expect(cheaperInCategory(CAT, [byT(/Porta Vinho em Acr[ií]lico Cosenza/i)], null).map((p: { title: string }) => p.title).join()).not.toMatch(/Lyon/);
  });
  test("produto de referência: o citado; senão o único do carrinho; senão o primeiro exibido", () => {
    const cos = byT(/Cosenza/i), lyon = byT(/Lyon/i);
    expect(resolveBaseProduct("tem melhor que o Lyon?", { last: [cos, lyon], cart: [], page: null, all: CAT })).toBe(lyon);
    expect(resolveBaseProduct("o que combina com ele?", { last: [cos, lyon], cart: [], page: null, all: CAT })).toBe(cos);
    expect(resolveBaseProduct("o que combina com ele?", { last: [], cart: [lyon], page: null, all: CAT })).toBe(lyon);
  });
});

describe("orçamento declarado de formas naturais", () => {
  test.each([["tenho R$ 600 no total", 60000], ["só tenho 300 reais", 30000], ["posso gastar uns 400 reais", 40000], ["tenho até R$ 150", 15000], ["até R$ 200", 20000]])("'%s'", (t, c) => { expect(parseBudgetCents(t as string)).toBe(c); });
  test("não confunde quantidade com orçamento", () => { expect(parseBudgetCents("tenho 3 amigas para presentear")).toBeNull(); });
});

import { autoCardsFromText, stripContactOffer } from "../web_channel/vitre_web_tools";
describe("cartões por citação e oferta de contato", () => {
  test("citar o Cosenza não puxa o cartão do Lyon (palavra distintiva)", () => {
    const seen = new Map([byT(/Cosenza/i), byT(/Lyon/i), byT(/Caixa para Gin/i)].map((p: { productId: string }) => [p.productId, p] as const));
    const r = autoCardsFromText("Perfeito — mantenho só o Porta Vinho em Acrílico Cosenza para você.", seen as never);
    expect(r.map((p) => p.title).join()).toMatch(/Cosenza/); expect(r.map((p) => p.title).join()).not.toMatch(/Lyon|Gin/);
  });
  test("nome abreviado ainda gera cartão quando a palavra distintiva aparece", () => {
    const seen = new Map([byT(/Ancona/i), byT(/Maquiagem em Acr[ií]lico Cesena/i)].map((p: { productId: string }) => [p.productId, p] as const));
    expect(autoCardsFromText("O Organizador Ancona é maior e mais espaçoso.", seen as never).map((p) => p.title).join()).toMatch(/Ancona/);
  });
  test("depois do botão do WhatsApp não oferece deixar contato", () => {
    expect(stripContactOffer("Pronto, o botão apareceu. Posso deixar também seu nome ou e-mail para a equipe aqui no chat? (opcional)")).toBe("Pronto, o botão apareceu.");
    expect(stripContactOffer("Toque no botão para continuar.")).toBe("Toque no botão para continuar.");
  });
});

import { contextualDisclosure } from "../web_channel/vitre_brand_profile";
import { giftTiers } from "../web_channel/pre_intents";
import { crossSellCandidates, upgradeCandidates, typeKey } from "../web_channel/commerce";
describe("Fase 2 — refinamento final", () => {
  test("abertura contextual usa o nome real do produto e mantém a pergunta do nome", () => {
    const t = contextualDisclosure("Bandeja em Acrílico Forli para Bancada | Vitre Decor");
    expect(t).toContain("Quer saber mais sobre Bandeja Forli para Bancada ou está procurando outras peças para combinar com ela?"); expect(t).toContain("consultora virtual da Vitre"); expect(t).toContain("Como posso te chamar?");
  });
  test("presente sem orçamento: 3 faixas de tipos diferentes; com orçamento: nunca acima do teto e inclui opção próxima ao teto", () => {
    const sem = giftTiers(CAT, null); expect(sem.length).toBeGreaterThanOrEqual(2);
    expect(new Set(sem.map(typeKey)).size).toBe(sem.length); expect(sem[0].priceMinCents).toBeLessThan(sem[sem.length - 1].priceMinCents);
    const com = giftTiers(CAT, 50000); com.forEach((p: { priceMinCents: number }) => expect(p.priceMinCents).toBeLessThanOrEqual(50000));
    expect(com[com.length - 1].priceMinCents).toBeGreaterThan(25000);
  });
  test("cross-sell: bonés Asti não ganha porta-guardanapo/quadro; cenários reais só trazem afinidade", () => {
    const asti = byT(/Bon[eé]s.*Asti|Asti/i); const cs = crossSellCandidates(CAT, [asti], new Set(), null).map((p: { title: string }) => p.title);
    expect(cs.join("|")).not.toMatch(/Guardanapo|Talher|Quadro/i);
    for (const re of [/Maquiagem em Acr[ií]lico Cesena/i, /Matera/i, /Porta Vinho em Acr[ií]lico Cosenza/i, /C[aá]psulas/i, /Galheteiro/i, /Papel Higi/i]) {
      const b = byT(re); if (!b) continue;
      crossSellCandidates(CAT, [b], new Set(), null).forEach((c: { title: string }) => expect(typeKey(c as never)).not.toBe(typeKey(b)));
    }
  });
});

import { isMeasureCustom } from "../web_channel/conversation_context";
import { stripInternalMentions } from "../web_channel/vitre_web_tools";
describe("medidas diferentes e códigos internos", () => {
  test.each(["Quero aumentar as medidas desse organizador para comportar mais bonés", "Tem como fazer em outra medida?", "Preciso de um tamanho diferente", "vocês fazem sob medida?", "quero diminuir o tamanho"])("'%s' é pedido de medida", (t) => { expect(isMeasureCustom(t)).toBe(true); });
  test.each(["Qual o tamanho dessa?", "Quais as medidas?", "Quero um porta vinho", "Quanto fica no Pix?"])("'%s' NÃO é", (t) => { expect(isMeasureCustom(t)).toBe(false); });
  test("código de motivo nunca vaza", () => { expect(stripInternalMentions("Posso encaminhar para o WhatsApp (pedido_do_cliente). Qual a medida?")).toBe("Posso encaminhar para o WhatsApp. Qual a medida?"); });
});

import { guardCommercialOutput } from "../valeria_core/commercial_output_guard";
describe("desconto oficial do Pix (5%) x guarda comercial", () => {
  const f = { pricesCents: new Set([19800, 18810]), urls: new Set<string>(), allowedPageUrlPrefixes: [], officialPixPercent: 5 };
  test("5% no Pix passa; valor do Pix verificado passa", () => {
    expect(guardCommercialOutput("No Pix há 5% de desconto: a bandeja de R$ 198,00 sai por R$ 188,10.", f).ok).toBe(true);
  });
  test("outros descontos, cupom e 5% sem Pix continuam bloqueados", () => {
    expect(guardCommercialOutput("No Pix há 10% de desconto.", f).ok).toBe(false);
    expect(guardCommercialOutput("Use o cupom BEMVINDA no Pix.", f).ok).toBe(false);
    expect(guardCommercialOutput("Temos 5% de desconto em tudo.", f).ok).toBe(false);
    expect(guardCommercialOutput("No Pix há 5% de desconto.", { ...f, officialPixPercent: undefined }).ok).toBe(false);
  });
});

import { isCareOnly, stripProductOffer } from "../web_channel/vitre_web_tools";
describe("pós-venda e conservação sem insistência comercial", () => {
  test.each(["Posso limpar com álcool?", "Como guardar as peças?", "Pode ir no micro-ondas?", "Tem garantia contra defeito?", "Posso devolver se eu não gostar?", "Pode ficar no sol?"])("'%s' é só cuidado/pós-venda", (t) => expect(isCareOnly(t)).toBe(true));
  test.each(["Quero comprar uma bandeja", "Tem algo mais barato?", "Qual a medida do Cosenza?", "Quero um presente para minha mãe", "O que combina com ele?"])("'%s' NÃO é", (t) => expect(isCareOnly(t)).toBe(false));
  test("remove a oferta de produtos no fim da resposta e mantém o conteúdo", () => {
    const r = stripProductOffer("Evite álcool; use pano macio e detergente neutro. Se quiser, indico organizadores ou capas compatíveis da nossa loja para armazenamento — prefere opções para prateleira?");
    expect(r).toBe("Evite álcool; use pano macio e detergente neutro.");
    expect(stripProductOffer("Não. Não coloque no micro-ondas.")).toBe("Não. Não coloque no micro-ondas.");
  });
});
