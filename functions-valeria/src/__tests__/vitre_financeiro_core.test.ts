import { calcularVariante, custosParaIncentivos, faltantes, CENARIOS, PARAMETROS_DEMO, PARAMETROS_VAZIOS, VARIANTES_DEMO, type ParametrosFinanceirosVitre } from "../inteligencia/vitre_financeiro_core";

const P = PARAMETROS_DEMO; // fictícios
const pg = VARIANTES_DEMO[0]; // R$ 165, custo R$ 23, caixa 27X18X9 (R$ 6)

describe("Fase 5 — inteligência financeira da Vitre (demonstração)", () => {
  test("Pix: receita = preço − desconto Pix; custos = taxas % + impostos + custo + embalagem + frete + fixo Yever", () => {
    const r = calcularVariante(pg, P);
    const pix = r.cenarios.find((c) => c.cenario === "pix")!;
    // receita 16500×0,95 = 15675; variáveis (2,5+1+8,5)% = 12% → 1881; fixos 2300+600+1500+100 = 4500; margem 15675−1881−4500 = 9294
    expect(pix.receitaCents).toBe(15675);
    expect(pix.margemCents).toBe(9294);
    expect(pix.margemPct).toBeCloseTo(59.3, 1);
  });

  test("Cartão 6x inclui taxa da parcela + antecipação; é o pior cenário e define preço mínimo e desconto máximo", () => {
    const r = calcularVariante(pg, P);
    const c6 = r.cenarios.find((c) => c.cenario === "cartao_6x")!;
    // variáveis (2,5 + 4,5 + 6 + 8,5)% = 21,5%; preço mínimo p/ 35%: 4500 / (1 − 0,215 − 0,35) = 10345
    expect(c6.precoMinimoCents).toBe(10345);
    expect(r.precoMinimoCents).toBe(10345);
    expect(r.descontoMaximoPct).toBeCloseTo(37.3, 1); // 1 − 10345/16500
    expect(r.situacao).toBe("completa");
  });

  test("nada é presumido: sem parâmetros o resultado diz o que falta e não calcula", () => {
    const r = calcularVariante(pg, { ...PARAMETROS_VAZIOS, embalagemPorCaixaCents: { "27X18X9": 600 } });
    expect(r.situacao).toBe("parametros_faltando");
    expect(r.precoMinimoCents).toBeNull();
    expect(r.cenarios.every((c) => !c.calculado && c.faltam.length > 0)).toBe(true);
    expect(faltantes(PARAMETROS_VAZIOS, CENARIOS[2])).toEqual(expect.arrayContaining(["impostosPct", "parcelamento", "antecipacaoPct"]));
  });

  test("situações de cadastro: sem SKU, custo ausente, embalagem sem custo", () => {
    expect(calcularVariante(VARIANTES_DEMO[6], P).situacao).toBe("sem_sku");
    expect(calcularVariante(VARIANTES_DEMO[5], P).situacao).toBe("custo_ausente");
    expect(calcularVariante({ ...pg, caixa: "99X99X99" }, P).situacao).toBe("embalagem_sem_custo");
  });

  test("margem mínima impossível (≥ 100% − taxas) não gera preço mínimo falso", () => {
    const r = calcularVariante(pg, { ...P, margemMinimaPct: 90 });
    expect(r.precoMinimoCents).toBeNull();
  });

  test("alimenta os incentivos com o PIOR cenário (conservador) — e só quando completo", () => {
    expect(custosParaIncentivos(PARAMETROS_VAZIOS)).toBeNull();
    const c = custosParaIncentivos(P)!;
    expect(c).toMatchObject({ taxaGatewayPct: 2.5, taxaParcelamentoPct: 10.5, impostosPct: 8.5, embalagemCents: 4500, freteSubsidiadoCents: 1600 });
    const semAntecipacao: ParametrosFinanceirosVitre = { ...P, antecipacaoPct: null };
    expect(custosParaIncentivos(semAntecipacao)).toBeNull();
  });
});
