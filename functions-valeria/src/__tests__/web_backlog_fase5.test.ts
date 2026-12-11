import { orderCardsByText, encurtarItensLongos, tidyProductList, variantesComPreco } from "../web_channel/vitre_web_tools";

const card = (title: string) => ({ title });

describe("Fase 5 — backlog do chat", () => {
  test("ordem dos cartões: peça sem nome próprio segue a ordem do texto", () => {
    const cards = [card("Bandeja Organizadora em Acrílico Lumi"), card("Porta Toalha de Lavabo em Acrílico"), card("Saboneteira em Acrílico Terni")];
    const text = "Para o lavabo: o **Porta Toalha de Lavabo** é prático; a **Saboneteira Terni** completa; e a **Bandeja Lumi** organiza.";
    expect(orderCardsByText(cards, text).map((c) => c.title)).toEqual([
      "Porta Toalha de Lavabo em Acrílico", "Saboneteira em Acrílico Terni", "Bandeja Organizadora em Acrílico Lumi",
    ]);
  });

  test("ordem dos cartões: com nome próprio o comportamento anterior é mantido", () => {
    const cards = [card("Porta Cápsulas em Acrílico Cubo para Café"), card("Porta Cápsulas em Acrílico Terni para Café")];
    expect(orderCardsByText(cards, "O Terni é vertical; o Cubo é compacto.").map((c) => c.title)).toEqual([
      "Porta Cápsulas em Acrílico Terni para Café", "Porta Cápsulas em Acrílico Cubo para Café",
    ]);
  });

  test("listas longas: corta o motivo depois do preço, nunca o nome, a medida ou o preço", () => {
    const item = (n: string) => `- **${n}** — 20 x 12 cm, R$ 89,90 — ideal para organizar pincéis, esponjas e batons, com divisórias que deixam tudo à vista, além de combinar com qualquer bancada clara`;
    const text = `Separei três opções:\n${item("Organizador Lumi")}\n${item("Organizador Terni")}\n${item("Organizador Cubo")}\nQual combina mais com a sua bancada?`;
    const r = encurtarItensLongos(text);
    expect(r.changed).toBe(true);
    expect(r.text.length).toBeLessThan(text.length);
    for (const n of ["Organizador Lumi", "Organizador Terni", "Organizador Cubo"]) expect(r.text).toContain(`**${n}**`);
    expect((r.text.match(/R\$ 89,90/g) ?? []).length).toBe(3);
    expect((r.text.match(/20 x 12 cm/g) ?? []).length).toBe(3);
    expect(r.text).toContain("Qual combina mais com a sua bancada?");
    for (const l of r.text.split("\n").filter((x) => x.startsWith("- **"))) expect(l.length).toBeLessThanOrEqual(121);
  });

  test("listas curtas e textos sem lista não mudam", () => {
    const curto = "- **Lumi** — R$ 89,90 — compacta\n- **Terni** — R$ 99,90 — vertical\nQual prefere?";
    expect(encurtarItensLongos(curto)).toEqual({ text: curto, changed: false });
    const prosa = "a".repeat(500);
    expect(encurtarItensLongos(prosa).changed).toBe(false);
  });

  test("item sem limite seguro após o preço fica intacto", () => {
    const l = `- **Organizador Lumi** — 20 x 12 cm, R$ 89,90 ${"x".repeat(120)}`;
    const t = `${l}\n${l}\n${l}`;
    expect(encurtarItensLongos(t).text).toBe(t);
  });

  test("tidyProductList continua deduplicando e limitando a 3 itens", () => {
    const t = "- **A Lumi** — R$ 10,00\n- **B Terni** — R$ 20,00\n- **C Cubo** — R$ 30,00\n- **D Nova** — R$ 40,00\nQual?";
    const r = tidyProductList(t);
    expect(r.changed).toBe(true);
    expect(r.text).not.toContain("D Nova");
  });

  const prod = (variants: { title: string; priceCents: number; available?: boolean }[]) => ({ variants }) as never;
  test("variantes com preço na pré-busca (até 4), respeitando o orçamento", () => {
    const p = prod([{ title: "Pequeno", priceCents: 8990 }, { title: "Grande", priceCents: 27800, available: false }]);
    expect(variantesComPreco(p)).toBe("variantes: Pequeno R$ 89,90; Grande R$ 278,00 (indisponível)");
    expect(variantesComPreco(p, 20000)).toBe("tem variantes");
    expect(variantesComPreco(prod([{ title: "A", priceCents: 1 }, { title: "B", priceCents: 2 }, { title: "C", priceCents: 3 }, { title: "D", priceCents: 4 }, { title: "E", priceCents: 5 }]))).toMatch(/^5 variantes/);
  });
});
