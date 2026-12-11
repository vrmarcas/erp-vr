import { calcularPedido, calcularPedidoRealizado, calcularVariante, custosParaIncentivos, faltantes, CENARIOS, PARAMETROS_DEMO, PARAMETROS_VAZIOS, VARIANTES_DEMO, type ParametrosFinanceirosVitre } from "../inteligencia/vitre_financeiro_core";

const P = PARAMETROS_DEMO; // fictícios
const pg = VARIANTES_DEMO[0]; // R$ 165, custo R$ 23, caixa 27X18X9 (R$ 6), frete cobrado = 12% do preço
const c = (r: ReturnType<typeof calcularVariante>, id: string) => r.cenarios.find((x) => x.cenario === id)!;

describe("Fase 5 — inteligência financeira da Vitre: taxas sobre o TOTAL (produto + frete), sem duplicar custos", () => {
  test("Pix: o desconto e as taxas incidem sobre produto + frete; a etiqueta é repassada, então o frete só custa a taxa sobre ele", () => {
    const r = calcularVariante(pg, P); const x = c(r, "pix");
    // frete 12% = 19,80; total = (165 + 19,80) × 0,95 = 175,56; taxas = 175,56 × 3,5% + 1,00 = 7,14; impostos 8,5% = 14,92;
    // etiqueta = 19,80; margem = 175,56 − 7,14 − 14,92 − 19,80 − 23 − 6 = 104,69
    expect(x.margemCents).toBe(10469); expect(x.margemPct).toBeCloseTo(66.8, 1); expect(x.receitaCents).toBe(15675);
  });

  test("Cartão 1x e 6x usam a linha da tabela (base do cartão + parcelamento); antecipação NÃO é somada de novo quando já está incluída", () => {
    const r = calcularVariante(pg, { ...P, antecipacaoPct: 0 });
    expect(c(r, "cartao_1x").margemCents).toBe(10820); expect(c(r, "cartao_6x").margemCents).toBe(10636 + 0);
    // com antecipação > 0 informada, só o 6x muda (parcelas > 1)
    const r2 = calcularVariante(pg, { ...P, antecipacaoPct: 6 });
    expect(c(r2, "cartao_1x").margemCents).toBe(10820); expect(c(r2, "cartao_6x").margemCents).toBeLessThan(c(r, "cartao_6x").margemCents as number);
  });

  test("Boleto: checkout + base do boleto + tarifa fixa de R$ 4,98", () => {
    expect(c(calcularVariante(pg, P), "boleto").margemCents).toBe(11069);
  });

  test("preço mínimo e desconto máximo (margem mínima informada): vale o pior cenário", () => {
    const r = calcularVariante(pg, P);
    expect(c(r, "pix").precoMinimoCents).toBe(6201); expect(c(r, "cartao_1x").precoMinimoCents).toBe(6153); expect(c(r, "cartao_6x").precoMinimoCents).toBe(6298); expect(c(r, "boleto").precoMinimoCents).toBe(6451);
    expect(r.precoMinimoCents).toBe(6451); expect(r.descontoMaximoPct).toBeCloseTo(60.9, 1); expect(r.situacao).toBe("completa");
  });

  test("sem a margem mínima o preço mínimo fica indefinido, mas a margem real é calculada", () => {
    const r = calcularVariante(pg, { ...P, margemMinimaPct: null });
    expect(r.situacao).toBe("completa"); expect(r.precoMinimoCents).toBeNull(); expect(r.descontoMaximoPct).toBeNull(); expect(c(r, "pix").margemCents).toBe(10469);
  });

  test("nada é presumido: sem parâmetros (inclusive o frete) nada é calculado e o resultado diz o que falta", () => {
    const r = calcularVariante(pg, { ...PARAMETROS_VAZIOS, embalagemPorCaixaCents: { "27X18X9": 600 } });
    expect(r.situacao).toBe("parametros_faltando"); expect(r.cenarios.every((x) => !x.calculado && x.faltam.length > 0)).toBe(true);
    expect(faltantes(PARAMETROS_VAZIOS, CENARIOS[2])).toEqual(expect.arrayContaining(["impostosPct", "parcelamento", "fretePctDoPreco", "freteSubsidiadoCents"]));
    // frete ausente impede o cálculo mesmo com todo o resto
    expect(calcularVariante(pg, { ...P, fretePctDoPreco: null }).situacao).toBe("parametros_faltando");
  });

  test("subsídio de frete (etiqueta mais cara que o frete cobrado) reduz a margem em exatamente o valor do subsídio", () => {
    const base = c(calcularVariante(pg, P), "cartao_1x").margemCents as number;
    expect(c(calcularVariante(pg, { ...P, freteSubsidiadoCents: 500 }), "cartao_1x").margemCents).toBe(base - 500);
  });

  test("situações de cadastro: sem SKU, custo ausente, embalagem sem custo", () => {
    expect(calcularVariante(VARIANTES_DEMO[6], P).situacao).toBe("sem_sku");
    expect(calcularVariante(VARIANTES_DEMO[5], P).situacao).toBe("custo_ausente");
    expect(calcularVariante({ ...pg, caixa: "99X99X99" }, P).situacao).toBe("embalagem_sem_custo");
  });

  test("margem mínima impossível não gera preço mínimo falso", () => {
    expect(calcularVariante(pg, { ...P, margemMinimaPct: 95 }).precoMinimoCents).toBeNull();
  });

  test("alimenta os incentivos com o PIOR cenário (conservador) — e só quando completo", () => {
    expect(custosParaIncentivos(PARAMETROS_VAZIOS)).toBeNull();
    const k = custosParaIncentivos(P)!;
    expect(k).toMatchObject({ taxaGatewayPct: 2.5, taxaParcelamentoPct: 4.5, impostosPct: 8.5, embalagemCents: 4500 });
    const semFrete: ParametrosFinanceirosVitre = { ...P, fretePctDoPreco: null };
    expect(custosParaIncentivos(semFrete)).toBeNull();
  });
});

describe("Fase 5 — pedido com vários itens: fixa, frete e embalagem UMA vez por pedido", () => {
  const cen = CENARIOS.find((x) => x.id === "cartao_1x")!, pix = CENARIOS.find((x) => x.id === "pix")!;
  const A = { precoCents: 16500, qtd: 1, custoCents: 2300 }, B = { precoCents: 8000, qtd: 2, custoCents: 1000 };
  const base = { params: P, cenario: cen, freteCobradoCents: 3000, etiquetaCents: 2500, embalagemPedidoCents: 600 };

  test("dois produtos num pedido = soma das vendas, mas UMA tarifa fixa, UM frete, UMA etiqueta e UMA embalagem", () => {
    const junto = calcularPedido({ ...base, itens: [A, B] });
    // subtotal 16500+16000 = 32500; total = 32500 + 3000 = 35500; taxas = 35500 × 6% (2,5 checkout + 3,5 cartão 1x, valores demo) + R$ 1,00 = 2230; impostos 8,5% = 3018
    expect(junto.totalPagoCents).toBe(35500); expect(junto.taxasCents).toBe(2230); expect(junto.impostosCents).toBe(3018);
    expect(junto.etiquetaCents).toBe(2500); expect(junto.custoProducaoCents).toBe(2300 + 2000);
    expect(Math.abs((junto.margemFinalCents as number) - (35500 - 2230 - 3018 - 2500 - 4300 - 600))).toBeLessThanOrEqual(1); // imposto = 3017,5 (arredonda no centavo)
  });

  test("separar o mesmo carrinho em dois pedidos custa exatamente uma tarifa fixa + uma embalagem + as taxas do 2º frete (e rende o 2º frete − 2ª etiqueta)", () => {
    const junto = calcularPedido({ ...base, itens: [A, B] });
    const a = calcularPedido({ ...base, itens: [A] }), b = calcularPedido({ ...base, itens: [B] });
    const soma = (a.margemFinalCents as number) + (b.margemFinalCents as number);
    // separado repete: tarifa fixa (100), embalagem (600) e as taxas/impostos % sobre o 2º frete (3000 × 14,5%); e ainda recebe 2º frete (3000) pagando 2ª etiqueta (2500)
    const extra = (junto.margemFinalCents as number) - soma;
    expect(Math.abs(extra - (100 + 600 + 3000 * 0.145 - (3000 - 2500)))).toBeLessThanOrEqual(1);
  });

  test("embalagem desconhecida: devolve a margem ANTES da embalagem e não inventa o final", () => {
    const r = calcularPedido({ ...base, itens: [A], embalagemPedidoCents: null });
    expect(r.margemFinalCents).toBeNull(); expect(typeof r.margemAntesEmbalagemCents).toBe("number");
  });

  test("cupom incide só no produto; no Pix o desconto incide em (produto com cupom + frete)", () => {
    const r = calcularPedido({ ...base, cenario: pix, itens: [A], cupomPct: 10 });
    // produto 16500 → 14850; + frete 3000 = 17850; × 0,95 = 16957,5
    expect(r.produtoLiquidoCents).toBe(14850); expect(r.totalPagoCents).toBe(16958);
  });

  test("realizada: exige etiqueta real e custo dos itens; faltando, não calcula", () => {
    expect(calcularPedidoRealizado({ totalPagoCents: 10000, taxasYeverCents: 900, freteCobradoCents: 1000, etiquetaCents: null, custoProducaoCents: 3000, embalagemPedidoCents: null, impostosPct: 8.5 }).completo).toBe(false);
    const r = calcularPedidoRealizado({ totalPagoCents: 10000, taxasYeverCents: 900, freteCobradoCents: 1000, etiquetaCents: 800, custoProducaoCents: 3000, embalagemPedidoCents: null, impostosPct: 8.5 });
    expect(r.completo).toBe(true); expect(r.margemAntesEmbalagemCents).toBe(10000 - 900 - 850 - 800 - 3000); expect(r.margemFinalCents).toBeNull();
  });
});

describe("Fase 5 — a margem mínima NÃO bloqueia a margem de contribuição", () => {
  test("sem margem mínima, com custo, embalagem e parâmetros completos: margem calculada; só preço mínimo/desconto máximo ficam indisponíveis", () => {
    const r = calcularVariante(pg, { ...P, margemMinimaPct: null });
    expect(r.situacao).toBe("completa");
    expect(r.cenarios.every((x) => x.calculado && typeof x.margemCents === "number" && x.margemPct! > 0)).toBe(true);
    expect(r.cenarios.every((x) => x.precoMinimoCents == null)).toBe(true); expect(r.precoMinimoCents).toBeNull();
  });
});
