import type { CatalogProduct } from "../web_channel/shopify_catalog";
import { tidyProductList, orderCardsByText, autoCardsFromText, fichaCurta, dropNegativelyCited } from "../web_channel/vitre_web_tools";
import { detectUseQuestion, ordinalReference, fitQuestion, isPreferenceNeed } from "../web_channel/pre_intents";

const prod = (id: string, title: string, description = ""): CatalogProduct =>
  ({ productId: id, handle: id, title, description, environments: [], category: "", dimensions: [], materials: [], variants: [], priceMinCents: 10000, priceMaxCents: 10000, available: true, searchText: title.toLowerCase(), url: "", image: null } as unknown as CatalogProduct);

describe("Etapa 4 — qualidade, naturalidade e continuidade", () => {
  test("lista repetida pelo modelo é cortada no primeiro item repetido (achado L03)", () => {
    const t = "- **Porta Cápsulas Cubo** — R$ 140. - **Porta Cápsulas Terni** — R$ 250. Qual combina? - **Porta Cápsulas Cubo** — R$ 140. - **Porta Cápsulas Terni** — R$ 250. Qual se encaixa?";
    const r = tidyProductList(t);
    expect(r.changed).toBe(true);
    expect(r.text).toBe("- **Porta Cápsulas Cubo** — R$ 140. - **Porta Cápsulas Terni** — R$ 250. Qual combina?");
  });
  test("lista com mais de 3 itens fica com 3 e mantém a pergunta final", () => {
    const t = "Opções: - **A Lille** — R$ 1. - **B Cannes** — R$ 2. - **C Foggia** — R$ 3. - **D Forli** — R$ 4. Qual prefere?";
    expect(tidyProductList(t).text).toBe("Opções: - **A Lille** — R$ 1. - **B Cannes** — R$ 2. - **C Foggia** — R$ 3. Qual prefere?");
    expect(tidyProductList("Só texto, sem lista.").changed).toBe(false);
  });
  test("cartões na ordem em que o texto cita os produtos", () => {
    const cards = [{ title: "Porta Cápsulas em Acrílico Terni para Café" }, { title: "Porta Cápsulas em Acrílico Cubo para Café" }];
    expect(orderCardsByText(cards, "O Cubo é compacto; o Terni é vertical.").map((c) => c.title)).toEqual(["Porta Cápsulas em Acrílico Cubo para Café", "Porta Cápsulas em Acrílico Terni para Café"]);
  });
  test("uso citado no texto ('rolos de papel higiênico') não vira cartão do Suporte para Papel Higiênico", () => {
    const sup = prod("1", "Suporte para Papel Higiênico em Acrílico");
    const tar = prod("2", "Caixa em Acrílico Taranto para Decorar e Organizar");
    const seen = new Map([[sup.productId, sup], [tar.productId, tar]]);
    expect(autoCardsFromText("A Caixa Taranto pode organizar rolos de papel higiênico.", seen).map((p) => p.productId)).toEqual(["2"]);
    expect(autoCardsFromText("O Suporte para Papel Higiênico fica à mostra.", seen).map((p) => p.productId)).toEqual(["1"]);
  });
  test("'cabe numa prateleira de 45 cm?' é pergunta de medida, não de uso (achado L04)", () => {
    expect(detectUseQuestion("O de 42 cabe numa prateleira de 45 cm?")).toBeNull();
    expect(detectUseQuestion("Serve para guardar perfumes?")).toEqual(["perfumes"]);
  });
  test("referência ordinal", () => {
    expect(ordinalReference("Me fala mais do segundo")).toBe(2);
    expect(ordinalReference("Quanto custa o primeiro que você mostrou agora?")).toBe(1);
    expect(ordinalReference("Quero o terceiro")).toBe(3);
    expect(ordinalReference("Primeiro quero ver bandejas")).toBeNull();
  });
  test("destaque curto da ficha (1ª frase, sem prazo de entrega)", () => {
    expect(fichaCurta(prod("1", "X", "Bandeja em acrílico para servir com leveza à mesa. Produzida em 6 a 8 dias úteis."))).toBe("Bandeja em acrílico para servir com leveza à mesa.");
  });
  test("produto citado só como inadequado não ganha cartão (achado N14)", () => {
    const cards = [{ title: "Porta Cápsulas em Acrílico Cubo para Café" }, { title: "Porta Cápsulas em Acrílico Terni para Café" }, { title: "Porta Cápsulas em Acrílico para Cafeteira Cesena" }];
    const t = "O Cubo cabe nos 20 cm. O Terni mede 22 cm e o Cesena, 33 cm, então não cabem nesse espaço.";
    expect(dropNegativelyCited(cards, t).map((c) => c.title)).toEqual(["Porta Cápsulas em Acrílico Cubo para Café"]);
    expect(dropNegativelyCited(cards, "O Terni é vertical. O Cubo é compacto.")).toHaveLength(3);
  });
  test("pergunta de encaixe de variante e gosto como necessidade", () => {
    expect(fitQuestion("O de 42 cabe numa prateleira de 45 cm?")).toEqual({ variante: 42, espaco: 45 });
    expect(fitQuestion("Quero algo para uma prateleira de 45 cm")).toBeNull();
    expect(isPreferenceNeed("Ela gosta de café")).toBe(true);
    expect(isPreferenceNeed("Gostei do Cesena")).toBe(false);
  });
});
