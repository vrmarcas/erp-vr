/**
 * Fase 5 · 5.10 — homologação dos incentivos: canal, vigência, acumulação, margem e bloqueios de aprovação.
 * 100% sintético: produtos/regras fictícios; nenhum cupom real é criado; PRIMEIRA10 (loja) só aparece como "promoção já aplicada".
 */
import { aplicarAcaoRegra, analisarMargem, ofertaPermitida, CUSTOS_NAO_INFORMADOS, type CustosComerciais, type RegraIncentivo, type ContextoOferta, type Canal } from "../inteligencia/incentivos_core";
import { PRODUTOS_DEMO, regrasIniciaisDemo } from "../inteligencia/incentivos_callable";
import { calcularPedido, custosParaIncentivos, CENARIOS, PARAMETROS_DEMO, PARAMETROS_VAZIOS, type ParametrosFinanceirosVitre } from "../inteligencia/vitre_financeiro_core";

const T0 = Date.parse("2026-12-14T00:00:00-03:00"), FIM = Date.parse("2026-12-20T23:59:59-03:00");
const CUSTOS = custosParaIncentivos(PARAMETROS_DEMO)!; // fictícios, derivados da estrutura financeira (uma fonte só)
const colecoes = Object.fromEntries(PRODUTOS_DEMO.map((p) => [p.produtoId, p.colecoes]));
const regraBase = (over: Partial<RegraIncentivo> = {}): RegraIncentivo => ({
  ...regrasIniciaisDemo(T0).find((r) => r.id === "demo_campanha")!, id: "demo_hom", tipo: "campanha", nome: "Campanha fictícia de homologação",
  textoOficial: "Campanha fictícia: 10% de desconto nas peças participantes.", desconto: { tipo: "percentual", valor: 10 }, descontoMaximoCents: 3000,
  margemMinimaPct: 30, elegiveis: { produtoIds: [], colecoes: ["demo_maquiagem"] }, validade: { inicio: T0, fim: FIM }, limites: { total: 100, porCliente: 2 },
  canais: ["site_exibicao", "chat_site", "whatsapp", "recuperacao_email"], acumulavel: false, ...over,
});
const aprovada = (over: Partial<RegraIncentivo> = {}): RegraIncentivo => ({ ...regraBase(over), estado: "aprovada" });
const ctx = (over: Partial<ContextoOferta> = {}): ContextoOferta => ({ canal: "chat_site", produtoIds: ["demo_p1"], colecoesPorProduto: colecoes, subtotalCents: 18990, clienteId: "c1", comprasAnteriores: 3, jaTemPromocao: false, now: T0 + 1000, canaisExternosLiberados: false, consentimentoContato: false, ...over });
const oferece = (r: RegraIncentivo, c: ContextoOferta) => ofertaPermitida([r], c)?.regraId ?? null;

describe("5.10 — aplicação por canal", () => {
  test("site e chat do site: oferecido (exibição própria, sem consentimento externo)", () => {
    expect(oferece(aprovada(), ctx({ canal: "site_exibicao" }))).toBe("demo_hom");
    expect(oferece(aprovada(), ctx({ canal: "chat_site" }))).toBe("demo_hom");
  });
  test("WhatsApp e e-mail: BLOQUEADOS sem liberação externa E consentimento (cada um sozinho não basta)", () => {
    for (const canal of ["whatsapp", "recuperacao_email"] as Canal[]) {
      expect(oferece(aprovada(), ctx({ canal }))).toBeNull();
      expect(oferece(aprovada(), ctx({ canal, canaisExternosLiberados: true }))).toBeNull();
      expect(oferece(aprovada(), ctx({ canal, consentimentoContato: true }))).toBeNull();
      expect(oferece(aprovada(), ctx({ canal, canaisExternosLiberados: true, consentimentoContato: true }))).toBe("demo_hom");
    }
  });
  test("canal que a regra não autoriza, ou desconhecido (ex.: 'painel'), não recebe oferta", () => {
    expect(oferece(aprovada({ canais: ["site_exibicao"] }), ctx({ canal: "chat_site" }))).toBeNull();
    expect(oferece(aprovada(), ctx({ canal: "painel" as Canal }))).toBeNull();
  });
  test("a ValerIA só repete o texto oficial e o código criado pela equipe (nunca cria cupom)", () => {
    const o = ofertaPermitida([aprovada({ codigoCupomExterno: "CODIGO_FICTICIO_EQUIPE" })], ctx())!;
    expect(o).toEqual({ regraId: "demo_hom", textoOficial: "Campanha fictícia: 10% de desconto nas peças participantes.", codigoCupomExterno: "CODIGO_FICTICIO_EQUIPE" });
  });
  test("regra em rascunho, pausada ou encerrada nunca é oferecida", () => {
    for (const estado of ["rascunho", "pausada", "encerrada"] as const) expect(oferece({ ...aprovada(), estado }, ctx())).toBeNull();
  });
});

describe("5.10 — janela de vigência (inclusiva nas duas pontas)", () => {
  test("antes do início: não; exatamente no início: sim; dentro: sim; exatamente no fim: sim; 1 ms depois: não", () => {
    expect(oferece(aprovada(), ctx({ now: T0 - 1 }))).toBeNull();
    expect(oferece(aprovada(), ctx({ now: T0 }))).toBe("demo_hom");
    expect(oferece(aprovada(), ctx({ now: T0 + 3 * 86400e3 }))).toBe("demo_hom");
    expect(oferece(aprovada(), ctx({ now: FIM }))).toBe("demo_hom");
    expect(oferece(aprovada(), ctx({ now: FIM + 1 }))).toBeNull();
  });
  test("sem datas de vigência a regra nem pode ser aprovada nem é oferecida", () => {
    expect(oferece(aprovada({ validade: { inicio: null, fim: null } }), ctx())).toBeNull();
    const r = aplicarAcaoRegra(regraBase({ validade: { inicio: null, fim: null } }), { acao: "aprovar" }, "master", PRODUTOS_DEMO, CUSTOS, T0);
    expect(r).toMatchObject({ ok: false, erro: "REGRA_INVALIDA" }); expect((r as { detalhes: string[] }).detalhes).toContain("VALIDADE_OBRIGATORIA");
  });
  test("limites: total esgotado e por cliente esgotado bloqueiam; outro cliente ainda recebe", () => {
    const r = aprovada({ usos: { concedidos: 100, utilizados: 0, porCliente: {} } });
    expect(oferece(r, ctx())).toBeNull();
    const r2 = aprovada({ usos: { concedidos: 5, utilizados: 0, porCliente: { c1: 2 } } });
    expect(oferece(r2, ctx({ clienteId: "c1" }))).toBeNull(); expect(oferece(r2, ctx({ clienteId: "c2" }))).toBe("demo_hom");
  });
});

describe("5.10 — acumulação com a promoção da loja (PRIMEIRA10 = 10% só do produto; Pix 5%)", () => {
  test("regra não acumulável NÃO é oferecida a quem já usa uma promoção/cupom (ex.: PRIMEIRA10)", () => {
    expect(oferece(aprovada({ acumulavel: false }), ctx({ jaTemPromocao: true }))).toBeNull();
    expect(oferece(aprovada({ acumulavel: false }), ctx({ jaTemPromocao: false }))).toBe("demo_hom");
  });
  test("só combina quando a regra diz EXPLICITAMENTE acumulavel=true", () => {
    expect(oferece(aprovada({ acumulavel: true }), ctx({ jaTemPromocao: true }))).toBe("demo_hom");
  });
  test("o padrão de toda regra de exemplo é não acumulável", () => {
    for (const r of regrasIniciaisDemo(T0)) expect(r.acumulavel).toBe(false);
  });
  test("duas regras aprovadas e não acumuláveis: só a primeira da lista é devolvida (nunca duas somadas)", () => {
    const a = aprovada({ id: "a" }), b = aprovada({ id: "b" });
    expect(ofertaPermitida([a, b], ctx())?.regraId).toBe("a");
  });
  test("regra de primeira compra só vale com compras anteriores = 0 (desconhecido ≠ primeira compra)", () => {
    const pc = aprovada({ tipo: "primeira_compra" });
    expect(oferece(pc, ctx({ comprasAnteriores: 0 }))).toBe("demo_hom"); expect(oferece(pc, ctx({ comprasAnteriores: null }))).toBeNull(); expect(oferece(pc, ctx({ comprasAnteriores: 2 }))).toBeNull();
  });
  test("cálculo: cupom de 10% incide só no PRODUTO; Pix 5% incide sobre produto-após-cupom + frete (exemplo à mão)", () => {
    // 1 peça: R$ 165,00, custo R$ 23,00; frete cobrado R$ 20,00 (= etiqueta); embalagem R$ 6,00 (uma vez); parâmetros fictícios da demo.
    const r = calcularPedido({ itens: [{ precoCents: 16500, qtd: 1, custoCents: 2300 }], cenario: CENARIOS[0], params: PARAMETROS_DEMO, cupomPct: 10, freteCobradoCents: 2000, etiquetaCents: 2000, embalagemPedidoCents: 600 });
    // produto após cupom = 16500 × 0,90 = 14850 (o frete NÃO leva cupom: 2000 continua 2000)
    // total pago (Pix −5% sobre 14850 + 2000 = 16850) = 16007,5
    // taxas = 16007,5 × (2,5% + 1%) + 100 fixos = 560,2625 + 100 = 660,2625 ; impostos 8,5% = 1360,6375
    // margem antes da embalagem = 16007,5 − 660,2625 − 1360,6375 − 2000 (etiqueta) − 2300 (custo) = 9686,6 ; − 600 embalagem = 9086,6
    expect(r).toMatchObject({ calculado: true, produtoLiquidoCents: 14850, freteCents: 2000, totalPagoCents: 16008, taxasCents: 660, impostosCents: 1361, margemAntesEmbalagemCents: 9687, margemFinalCents: 9087 });
    expect(r.margemFinalPct).toBeCloseTo(64.4, 1); // 9086,6 / (14850 × 0,95 = 14107,5) = 64,41%
  });
  test("pedido com 2 itens: tarifa fixa, frete e embalagem entram UMA vez só", () => {
    const um = calcularPedido({ itens: [{ precoCents: 16500, qtd: 1, custoCents: 2300 }], cenario: CENARIOS[0], params: PARAMETROS_DEMO, freteCobradoCents: 2000, etiquetaCents: 2000, embalagemPedidoCents: 600 });
    const dois = calcularPedido({ itens: [{ precoCents: 16500, qtd: 2, custoCents: 2300 }], cenario: CENARIOS[0], params: PARAMETROS_DEMO, freteCobradoCents: 2000, etiquetaCents: 2000, embalagemPedidoCents: 600 });
    expect(dois.etiquetaCents).toBe(um.etiquetaCents); expect(dois.embalagemCents).toBe(600);
    // taxas: (2×16500 + 2000) × 0,95 = 33250 → 33250 × 3,5% = 1163,75 + 100 (UMA tarifa) = 1263,75
    expect(dois.taxasCents).toBe(1264);
  });
});

describe("5.10 — margem com custos configurados (exemplo à mão)", () => {
  test("custos derivados da estrutura financeira = pior cenário fictício", () => {
    expect(CUSTOS).toEqual({ taxaGatewayPct: 2.5, taxaParcelamentoPct: 4.5, descontoPixPct: 0, impostosPct: 8.5, embalagemCents: 4500, freteSubsidiadoCents: 100, outrosPct: 0 });
  });
  test("Organizador Lumi R$ 189,90, 10% off (R$ 18,99 ≤ teto R$ 30) ⇒ líquido R$ 170,91; margem = (170,91 − 42,00 − 15,5% − 46,00)/170,91 = 33,0%", () => {
    // variáveis 2,5+4,5+8,5 = 15,5% de 17091 = 2649,105 ; fixos 4500 + 100 = 4600 ; 17091 − 4200 − 2649,105 − 4600 = 5641,895
    const m = analisarMargem(regraBase({ margemMinimaPct: 30 }), PRODUTOS_DEMO, CUSTOS);
    const p = m.porProduto.find((x) => x.produtoId === "demo_p1")!;
    expect(p.precoLiquidoCents).toBe(17091); expect(p.margemPct).toBe(33); expect(m.ok).toBe(true);
    const ex = analisarMargem(regraBase({ margemMinimaPct: 35 }), PRODUTOS_DEMO, CUSTOS);
    expect(ex.ok).toBe(false); expect(ex.bloqueios).toEqual(["MARGEM_ABAIXO_DO_MINIMO: 1 produto(s)"]); // só p1 (33,0%); o kit p4 (≈39,4%) passa
  });
});

describe("5.10 — aprovação BLOQUEADA sem cada dado obrigatório (e liberada com todos)", () => {
  const aprovar = (r: RegraIncentivo, custos: CustosComerciais | null, produtos = PRODUTOS_DEMO) => aplicarAcaoRegra(r, { acao: "aprovar" }, "master", produtos, custos ?? CUSTOS_NAO_INFORMADOS, T0);
  const detalhes = (x: ReturnType<typeof aprovar>) => (x.ok ? [] : x.detalhes ?? []);

  test("todos os dados presentes ⇒ aprova e audita", () => {
    const x = aprovar(regraBase({ margemMinimaPct: 30 }), CUSTOS);
    expect(x.ok).toBe(true); if (x.ok) { expect(x.regra.estado).toBe("aprovada"); expect(x.regra.auditoria.at(-1)).toMatchObject({ acao: "aprovada", por: "master", detalhe: "margem verificada" }); }
  });
  test("SEM custo de embalagem ⇒ bloqueia: MARGEM_NAO_VERIFICADA / CUSTOS_COMERCIAIS_NAO_INFORMADOS: embalagemCents", () => {
    const x = aprovar(regraBase(), { ...CUSTOS, embalagemCents: null } as unknown as CustosComerciais);
    expect(x).toMatchObject({ ok: false, erro: "MARGEM_NAO_VERIFICADA" }); expect(detalhes(x)).toEqual(["CUSTOS_COMERCIAIS_NAO_INFORMADOS: embalagemCents"]);
  });
  test("SEM embalagem na estrutura financeira o derivado é null (cai nos custos 'não informados' e bloqueia)", () => {
    expect(custosParaIncentivos({ ...PARAMETROS_DEMO, embalagemPorCaixaCents: null })).toBeNull();
    expect(custosParaIncentivos({ ...PARAMETROS_DEMO, embalagemPorCaixaCents: {} })).toBeNull();
    expect(detalhes(aprovar(regraBase(), null))[0]).toMatch(/^CUSTOS_COMERCIAIS_NAO_INFORMADOS: .*embalagemCents/);
  });
  test("SEM margem mínima ⇒ bloqueia: MARGEM_MINIMA_NAO_DEFINIDA (e só isso)", () => {
    expect(detalhes(aprovar(regraBase({ margemMinimaPct: null }), CUSTOS))).toEqual(["MARGEM_MINIMA_NAO_DEFINIDA"]);
  });
  test("SEM custo do produto no ERP ⇒ bloqueia: PRODUTOS_SEM_CUSTO_NO_ERP", () => {
    const sem = PRODUTOS_DEMO.map((p) => (p.produtoId === "demo_p1" ? { ...p, custoCents: null } : p));
    expect(detalhes(aprovar(regraBase(), CUSTOS, sem))).toEqual(["PRODUTOS_SEM_CUSTO_NO_ERP: 1"]);
  });
  test("SEM produto elegível ⇒ bloqueia: NENHUM_PRODUTO_ELEGIVEL", () => {
    expect(detalhes(aprovar(regraBase({ elegiveis: { produtoIds: [], colecoes: [] } }), CUSTOS))).toContain("NENHUM_PRODUTO_ELEGIVEL");
  });
  test("SEM qualquer outro custo (gateway, parcelamento, Pix, impostos, frete subsidiado, outros) ⇒ bloqueia citando o campo", () => {
    for (const k of ["taxaGatewayPct", "taxaParcelamentoPct", "descontoPixPct", "impostosPct", "freteSubsidiadoCents", "outrosPct"] as const)
      expect(detalhes(aprovar(regraBase(), { ...CUSTOS, [k]: null } as unknown as CustosComerciais))).toEqual([`CUSTOS_COMERCIAIS_NAO_INFORMADOS: ${k}`]);
  });
  test("SEM validade / limites / canal / teto de desconto ⇒ REGRA_INVALIDA com o código exato", () => {
    const casos: Array<[Partial<RegraIncentivo>, string]> = [
      [{ validade: { inicio: T0, fim: null } }, "VALIDADE_OBRIGATORIA"], [{ limites: { total: null, porCliente: 1 } }, "LIMITES_OBRIGATORIOS"],
      [{ canais: [] }, "CANAL_OBRIGATORIO"], [{ descontoMaximoCents: null }, "DESCONTO_MAXIMO_OBRIGATORIO_PARA_PERCENTUAL"],
    ];
    for (const [o, cod] of casos) { const x = aprovar(regraBase(o), CUSTOS); expect(x).toMatchObject({ ok: false, erro: "REGRA_INVALIDA" }); expect(detalhes(x)).toContain(cod); }
  });
  test("parâmetros financeiros vazios ou incompletos nunca produzem custos (nada presumido como zero)", () => {
    expect(custosParaIncentivos(PARAMETROS_VAZIOS)).toBeNull();
    const incompleto: ParametrosFinanceirosVitre = { ...PARAMETROS_DEMO, taxaYeverPct: null };
    expect(custosParaIncentivos(incompleto)).toBeNull();
  });
  test("só rascunho pode ser aprovado; aprovar duas vezes é recusado", () => {
    expect(aprovar(aprovada(), CUSTOS)).toMatchObject({ ok: false, erro: "SO_RASCUNHO_PODE_SER_APROVADO" });
  });
});
