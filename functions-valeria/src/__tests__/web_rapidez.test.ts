import { detectFastIntent, fastReplyText } from "../web_channel/fast_intents";
import { intentToolFlags, schemasForFeatures } from "../web_channel/vitre_web_tools";
import { buildVitreSystemPrompt } from "../web_channel/vitre_brand_profile";
import type { CartCtxLine } from "../web_channel/commerce";

const L = (title: string, q = 1, v: string | null = null): CartCtxLine => ({ productId: "1" + title.length, variantId: "2" + title.length + "000", title: title + " | Vitre Decor", variantTitle: v, quantity: q, unitCents: 8000, available: true });
const cart2 = [L("Porta Vinho em Acrílico Cosenza", 3), L("Organizador de Maquiagem em Acrílico Cesena", 1)];
const on = (cart: CartCtxLine[]) => ({ cart, cartEnabled: true });

describe("caminho rápido: conservador", () => {
  test.each(["o que tem no meu carrinho?", "ver meu carrinho", "quero ver meu carrinho", "qual o subtotal?", "quanto deu o total do carrinho"])("carrinho: '%s'", (t) => {
    expect(detectFastIntent(t, on(cart2))?.type).toBe("cart_view");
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
  const F = { cartAdd: true, cartView: true, complements: true, upsell: true, combos: true, metrics: true, knowledge: true };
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
  const F = { cartAdd: true, cartView: true, complements: true, upsell: true, combos: true, metrics: true, knowledge: true };
  const base = { storeBaseUrl: "https://vitredecor.com", catalogStale: false, teamAvailableNow: true, teamHoursLabel: "seg-sex", features: F };
  test("tamanho e regras essenciais preservadas", () => {
    const p = buildVitreSystemPrompt(base);
    expect(p.length).toBeLessThan(9500);
    for (const re of [/assistente virtual com inteligência artificial/, /não repita a apresentação/, /IMEDIATAMENTE/, /Nunca invente produto, preço, desconto/, /NUNCA ofereça equipe ou WhatsApp/, /prefiro chamar uma pessoa/, /propor_carrinho/, /sugerir_complementares/, /sugerir_upgrade/, /montar_combinacao/, /consultar_loja/, /NÃO reexiba o recusado/, /nunca informe prazo em dias/, /Nunca cite produto, acessório ou categoria/]) expect(p).toMatch(re);
    expect(p).not.toMatch(/VR Marcas/);
  });
  test("regras detalhadas de personalização só quando o assunto aparece", () => {
    expect(buildVitreSystemPrompt(base)).not.toMatch(/Personalização NÃO é variante/);
    expect(buildVitreSystemPrompt({ ...base, custom: true })).toMatch(/Personalização NÃO é variante/);
  });
});
