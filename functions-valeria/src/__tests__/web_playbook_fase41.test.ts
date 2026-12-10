import { detectPreIntent, isPriceObjection, detectPickAmongShown } from "../web_channel/pre_intents";
import { buildVitreSystemPrompt } from "../web_channel/vitre_brand_profile";
import { singular, tokenize } from "../web_channel/shopify_catalog";
import { giftProgress } from "../web_channel/conversation_context";
import { KNOWLEDGE_TOPIC_RE } from "../web_channel/store_knowledge";
import { intentToolFlags, stripUnconfirmedLogistics, isCareOnly, precoNoOrcamento } from "../web_channel/vitre_web_tools";

describe("Fase 4.1 — playbook comercial (intenções determinísticas)", () => {
  test.each(["Achei caro", "achei meio caro", "Tá caro", "está um pouco caro", "muito caro", "ficou salgado", "caro demais pra mim", "está fora do meu orçamento", "não cabe no meu bolso"])("objeção de preço: %s", (t) => {
    expect(isPriceObjection(t)).toBe(true);
    expect(detectPreIntent(t)).toBe("price_objection");
  });
  test.each(["E o mais caro?", "qual desses é o mais caro?", "Quero o mais barato", "carinho de bar", "Quanto custa o Cesena?"])("não é objeção: %s", (t) => {
    expect(isPriceObjection(t)).toBe(false);
  });
  test("superlativo entre mostrados continua sendo escolha, não objeção", () => {
    expect(detectPickAmongShown("E o mais caro?")).toBe("priciest");
  });
  test.each(["É pequeno demais para minha coleção", "muito pequeno", "não cabe minha coleção", "preciso de algo maior", "Tenho muitos bonés"])("necessidade maior do que o mostrado → opção superior: %s", (t) => {
    expect(detectPreIntent(t)).toBe("upgrade");
  });
  test("prompt: nome perguntado uma vez só, argumento pela necessidade, objeção consultiva", () => {
    const p = buildVitreSystemPrompt({ storeBaseUrl: "https://vitredecor.com", catalogStale: false });
    expect(p).toMatch(/nunca pergunte o nome de novo/);
    expect(p).toMatch(/Argumente pela necessidade/);
    expect(p).toMatch(/sem concordar nem pressionar/);
    expect(p).toMatch(/marca premium/);
    expect(p).not.toMatch(/inquebrável"/);
  });

  test.each([["bandejas", "bandeja"], ["colares", "colar"], ["bones", "bone"], ["laterais", "lateral"], ["potes", "pote"], ["mais", "mais"], ["vinho", "vinho"]])("singular da busca: %s → %s", (a, b) => {
    expect(singular(a)).toBe(b);
  });
  test("busca no plural inclui o singular (\"bandejas\" acha Bandeja)", () => {
    expect(tokenize("quero ver bandejas")).toEqual(expect.arrayContaining(["bandejas", "bandeja"]));
  });
  test("presente: gênero pelo possessivo dito", () => {
    expect(giftProgress(["Quero um presente para minha chefe"], []).dest).toBe("sua chefe");
    expect(giftProgress(["presente para meu chefe"], []).dest).toBe("seu chefe");
    expect(giftProgress(["presente para minha mãe"], []).dest).toBe("sua mãe");
  });
  test("problema de entrega libera o encaminhamento à equipe (sem prometer sem encaminhar)", () => {
    expect(intentToolFlags("Comprei semana passada e ainda não recebi").humano).toBe(true);
  });
  test("prompt não oferece e-mail no encaminhamento", () => {
    expect(buildVitreSystemPrompt({ storeBaseUrl: "https://vitredecor.com", catalogStale: false })).not.toMatch(/WhatsApp ou e-mail/);
  });
  test("prazo oficial de produção preservado com outras palavras (\"produzida em 6 a 8 dias úteis\")", () => {
    expect(stripUnconfirmedLogistics("Cada peça é produzida em 6 a 8 dias úteis. Depois, soma-se o prazo de transporte.").removed).toBe(0);
    expect(stripUnconfirmedLogistics("A entrega chega em 5 dias úteis.").removed).toBe(1);
  });
  test("\"não sei onde guardar\" uma coleção é pedido de produto, não dúvida de cuidados", () => {
    expect(isCareOnly("Tenho uma coleção de bonés e não sei onde guardar")).toBe(false);
    expect(isCareOnly("Como guardar o acrílico sem riscar?")).toBe(true);
    expect(isCareOnly("Como limpo o organizador de maquiagem?")).toBe(true);
    expect(isCareOnly("Tenho um organizador que riscou, o que faço?")).toBe(true);
  });
  test("arrependimento \"7 dias a partir da entrega\" é oficial e não é removido; prazo de entrega inventado continua removido", () => {
    expect(stripUnconfirmedLogistics("Você pode se arrepender em até 7 dias corridos a partir da entrega, sem justificar.").removed).toBe(0);
    expect(stripUnconfirmedLogistics("A troca chega em 7 dias pelo frete expresso.").removed).toBe(1);
  });
  test("com orçamento, o modelo só recebe o preço das variantes que cabem nele", () => {
    const p = { priceMinCents: 19800, priceMaxCents: 27800, variants: [{ priceCents: 19800 }, { priceCents: 27800 }] } as never;
    expect(precoNoOrcamento(p, 20000)).toMatch(/^R\$\s?198,00 \(só os tamanhos dentro do orçamento/);
    expect(precoNoOrcamento(p, 20000)).not.toMatch(/278/);
    expect(precoNoOrcamento(p, null)).toMatch(/198,00 a R\$\s?278,00/);
  });
  // O04 — direitos do consumidor nunca são removidos, qualquer que seja a construção da frase.
  test.each([
    "Você tem até 7 dias corridos após o recebimento para desistir da compra, sem precisar justificar.",
    "Se não gostar, pode desistir em até 7 dias corridos contados do recebimento.",
    "O prazo para devolver é de 7 dias corridos a partir da entrega.",
    "Sim, você pode devolver em até 7 dias corridos depois de receber o pedido.",
    "Pode cancelar a compra em até 7 dias após a entrega, conforme o Código de Defesa do Consumidor.",
    "Se chegar quebrado, a garantia por defeito de fabricação é de 90 dias; envie fotos pelo WhatsApp da equipe.",
    "Produtos com defeito têm garantia de 90 dias a partir do recebimento.",
    "A troca pode ser solicitada em até 7 dias corridos do recebimento.",
    "Você tem 7 dias corridos a partir do recebimento para se arrepender.",
    "No caso de avaria no transporte, a garantia de 90 dias cobre defeitos de fabricação.",
  ])("direito oficial preservado: %s", (f) => {
    const r = stripUnconfirmedLogistics("Entendo. " + f);
    expect(r.removed).toBe(0);
    expect(r.text).toContain(f);
  });
  test.each([
    "A troca chega em 7 dias pelo frete expresso.",
    "A devolução é enviada pelos Correios.",
    "O reembolso sai em 5 a 10 dias úteis.",
    "A nova peça é entregue em até 15 dias.",
  ])("prazo de entrega/transportadora em frase de direitos continua removido: %s", (f) => {
    expect(stripUnconfirmedLogistics("Entendo. " + f).removed).toBe(1);
  });
  test("orientação de frete só quando a frase removida era de entrega/frete", () => {
    expect(stripUnconfirmedLogistics("A entrega leva 10 dias corridos.").shippingRemoved).toBe(true);
    expect(stripUnconfirmedLogistics("O reembolso sai em 5 a 10 dias úteis.").shippingRemoved).toBe(false);
  });
  test.each(["E se eu não gostar quando chegar?", "Posso devolver?", "Posso desistir da compra?", "Qual o prazo para devolver?", "E se o produto chegar quebrado?", "Quero cancelar a compra"])("pergunta de direitos libera a base oficial: %s", (t) => {
    expect(KNOWLEDGE_TOPIC_RE.test(t) || intentToolFlags(t).loja || intentToolFlags(t).humano).toBe(true);
  });
  test("\"desistir\" libera a consulta à base oficial (R03: sem isso a ValerIA dizia \"vou confirmar\" e parava)", () => {
    expect(KNOWLEDGE_TOPIC_RE.test("Posso desistir da compra?")).toBe(true);
    expect(intentToolFlags("Posso desistir da compra?").loja).toBe(true);
  });
});
