import { normalizeShopifyProduct, searchProducts, tokenize, type CatalogProduct } from "../web_channel/shopify_catalog";
import { isBudgetOnly, nextState, availableSpaceCm, EMPTY_STATE } from "../web_channel/conversation_context";
import { detectUseQuestion, productsCitingUse } from "../web_channel/pre_intents";
import { autoCardsFromText, isCareOnly } from "../web_channel/vitre_web_tools";

const prod = (id: string, title: string, description: string, environments: string[] = [], price = 10000): CatalogProduct =>
  ({ productId: id, handle: id, title, description, environments, category: "", dimensions: [], materials: [], variants: [{ variantId: id + "v", title: "Padrão", priceCents: price, available: true }], priceMinCents: price, priceMaxCents: price, available: true, searchText: `${title} ${description}`.toLowerCase(), url: "", image: null } as unknown as CatalogProduct);

const CAT = [
  prod("1", "Porta Toalha de Lavabo em Acrílico", "Porta toalha para lavabo e banheiro.", ["banheiro_lavabo"], 16800),
  prod("2", "Potes Organizadores em Acrílico Matera", "Kit com 2 potes para algodão e pequenos itens de maquiagem.", ["maquiagem"], 17500),
  prod("3", "Organizador de Maquiagem em Acrílico Cesena", "Organizador com gavetas e nichos.", ["maquiagem"], 26500),
  prod("4", "Organizador Multiuso Siena em Acrílico", "Organizador vertical para cosméticos, perfumes e maquiagem.", ["maquiagem"], 55000),
  prod("5", "Porta Cápsulas em Acrílico Terni para Café", "Porta cápsulas com compartimentos.", ["cafe"], 25000),
  prod("6", "Porta Cápsulas em Acrílico Cubo para Café", "Porta cápsulas compacto.", ["cafe"], 14000),
];

describe("Etapa 2 — necessidades e recomendações personalizadas", () => {
  test("ambiente dito pesa mais que adjetivo: 'lavabo bem pequeno' traz a peça de lavabo, não os 'pequenos itens'", () => {
    expect(searchProducts(CAT, "Quero algo para o lavabo, mas ele é bem pequeno")[0].title).toMatch(/Lavabo/);
    expect(tokenize("lavabo bem pequeno")).not.toContain("pequeno");
  });
  test("orçamento dito SOZINHO vale para a necessidade seguinte; orçamento ligado a outra necessidade não", () => {
    expect(isBudgetOnly("Meu orçamento é de até R$ 200")).toBe(true);
    expect(isBudgetOnly("Tenho uns 150 reais")).toBe(true);
    expect(isBudgetOnly("Quero algo para maquiagem até R$ 200")).toBe(false);
    expect(isBudgetOnly("Presente até R$ 200")).toBe(false);
    const a = nextState(nextState(EMPTY_STATE, "Meu orçamento é de até R$ 200"), "Quero algo para organizar maquiagem");
    expect(a.orcamentoMaxCents).toBe(20000);
    const b = nextState(nextState(EMPTY_STATE, "Quero bandeja até R$ 100"), "Quero um porta vinho");
    expect(b.orcamentoMaxCents).toBeNull();
  });
  test("armazenar objetos ≠ cuidado com o acrílico", () => {
    for (const t of ["É para guardar cápsulas de café", "Serve para guardar perfumes?", "Quero guardar meus esmaltes"]) expect(isCareOnly(t)).toBe(false);
    for (const t of ["Como guardar o acrílico?", "Como limpo o organizador de maquiagem?", "Posso usar álcool?"]) expect(isCareOnly(t)).toBe(true);
  });
  test("pergunta de uso é conferida na FICHA (nunca deduzida)", () => {
    expect(detectUseQuestion("Serve para guardar perfumes?")).toEqual(["perfumes"]);
    expect(productsCitingUse(CAT, ["perfumes"]).map((p) => p.productId)).toEqual(["4"]);
    expect(productsCitingUse(CAT, ["canetas"])).toEqual([]);
    expect(detectUseQuestion("Quero ver bandejas")).toBeNull();
  });
  test("espaço disponível só com palavra de espaço", () => {
    expect(availableSpaceCm("Tenho uma prateleira de 30 cm de largura")).toBe(30);
    expect(availableSpaceCm("bancada com 20 cm livres")).toBe(20);
    expect(availableSpaceCm("ele mede 30 cm")).toBeNull();
  });
  test("cartão pelo identificador do produto a partir do NOME PRÓPRIO, apesar da redação diferente", () => {
    const seen = new Map(CAT.slice(1, 4).map((p) => [p.productId, p] as const));
    expect(autoCardsFromText("uma opção mais acessível é o Pote Organizador em Acrílico Matera, por R$ 175", seen).map((p) => p.productId)).toEqual(["2"]);
    const cafe = new Map(CAT.slice(4).map((p) => [p.productId, p] as const));
    expect(autoCardsFromText("O Terni é mais estreito; o Cubo é compacto.", cafe).map((p) => p.productId).sort()).toEqual(["5", "6"]);
    // substantivo comum sozinho não vira cartão
    expect(autoCardsFromText("Para café, temos opções na loja.", new Map([["6", CAT[5]]]))).toEqual([]);
  });
  test("normalizeShopifyProduct continua disponível (sanidade de import)", () => { expect(typeof normalizeShopifyProduct).toBe("function"); });
});
