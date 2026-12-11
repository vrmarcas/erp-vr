import { montarVisao, limparGravaveis, type VarianteLoja, type ProdutoErp } from "../inteligencia/vitre_financeiro_real";

// Dados FICTÍCIOS no formato real (loja × vitre_produtos).
const loja: VarianteLoja[] = [
  { sku: "PG1", produto: "Porta Guardanapo", variante: "14", precoCents: 16500 },
  { sku: "BD2", produto: "Bandeja", variante: "33x25", precoCents: 27800 }, // preço do ERP diverge
  { sku: "QD9", produto: "Quadro", variante: "Avião", precoCents: 19500 },   // sem correspondência no ERP
  { sku: null, produto: "Organizador", variante: null, precoCents: 55000 },  // sem SKU
  { sku: "SC1", produto: "Sem custo", variante: null, precoCents: 10000 },    // ERP sem custo
  { sku: "CX1", produto: "Caixa nova", variante: null, precoCents: 10000 },   // caixa sem custo
];
const erp: ProdutoErp[] = [
  { sku: "PG1", nome: "PG", custo: 23, precoVenda: 165, embalagem: "27x18x9" },
  { sku: "BD2", nome: "BD", custo: 58, precoVenda: 238, embalagem: "48X37X12" },
  { sku: "SC1", nome: "SC", custo: null, precoVenda: 100, embalagem: "27X18X9" },
  { sku: "CX1", nome: "CX", custo: 10, precoVenda: 100, embalagem: "99X99X99" },
];
const completo = limparGravaveis({ descontoPixLojaPct: 5, taxaPixPct: 1, taxaYeverPct: 2.5, taxaYeverFixaCents: 100, parcelamento: [{ parcelas: 1, taxa: 3.5 }, { parcelas: 6, taxa: 4.5 }],
  antecipacaoPct: 0, embalagemPorCaixaCents: { "27x18x9": 600, "48X37X12": 1400 }, freteSubsidiadoCents: 0, margemMinimaPct: 70,
  taxaBoletoPct: 0, taxaBoletoFixaCents: 498, fretePctDoPreco: 12 });

describe("Fase 5 — inteligência financeira REAL (montagem da visão)", () => {
  test("sem parâmetros: nada é calculado, completude e lista do que falta aparecem; impostos vêm do ERP", () => {
    const v = montarVisao(loja, erp, limparGravaveis({}), 8.5);
    expect(v.completude).toMatchObject({ variantesLoja: 6, comSku: 5, comCorrespondenciaErp: 4, calculaveis: 0, confiaveis: 0, precoDivergente: 1 });
    expect(v.completude.parametrosFaltando).toEqual(expect.arrayContaining(["Taxa da Yever (%)", "Margem de contribuição mínima (%)"]));
    expect(v.completude.parametrosFaltando).not.toContain("Impostos sobre a venda (%)"); // 8,5% vem de Configurações → Financeiro
    expect(v.variantes.every((x) => x.precoMinimoCents == null)).toBe(true);
  });

  test("sem impostos no ERP o cálculo também não acontece (nunca zero implícito)", () => {
    const v = montarVisao(loja, erp, completo, null);
    expect(v.completude.calculaveis).toBe(0);
    expect(v.completude.parametrosFaltando).toContain("Impostos sobre a venda (%)");
  });

  test("com parâmetros: situações por variante, divergência de preço marca como não confiável, margem insuficiente listada", () => {
    const v = montarVisao(loja, erp, completo, 8.5);
    const s = Object.fromEntries(v.variantes.map((x) => [x.sku ?? "nulo", x.situacao]));
    expect(s).toEqual({ PG1: "completa", BD2: "completa", QD9: "sku_sem_correspondencia", nulo: "sem_sku", SC1: "custo_ausente", CX1: "embalagem_sem_custo" });
    const bd = v.variantes.find((x) => x.sku === "BD2")!;
    expect(bd.precoDivergente).toBe(true); expect(bd.confiavel).toBe(false);
    expect(v.completude.caixasSemCusto).toEqual(["99X99X99"]);
    expect(v.completude).toMatchObject({ calculaveis: 2, confiaveis: 1 });
    // margem mínima 70%: a Bandeja (custo e caixa maiores) fica abaixo em algum meio → listada como insuficiente
    expect(v.insuficientes.map((x) => x.sku)).toContain("BD2");
    expect(v.porMeio.find((m) => m.cenario === "pix")!.calculadas).toBe(2);
  });

  test("gravação aceita só valores válidos (percentuais e tabela de parcelas) e normaliza as caixas", () => {
    const g = limparGravaveis({ descontoPixLojaPct: 50, taxaYeverPct: "x", parcelamento: [{ parcelas: 13, taxa: 1 }, { parcelas: 2, taxa: 3 }], embalagemPorCaixaCents: { "27x18x9": 600, "<script>": 1 } });
    expect(g.descontoPixLojaPct).toBeNull(); // > 30% é recusado
    expect(g.taxaYeverPct).toBeNull();
    expect(g.parcelamento).toEqual([{ parcelas: 2, taxa: 3 }]);
    expect(g.embalagemPorCaixaCents).toEqual({ "27X18X9": 600 });
  });
});
