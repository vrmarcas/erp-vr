/**
 * inteligencia/vitre_financeiro_core.ts — Fase 5: inteligência financeira COMERCIAL da Vitre (PURO, determinístico).
 *
 * Reaproveita a arquitetura financeira do ERP (não é um sistema paralelo):
 *  - custo de produção e caixa de embalagem: `vitre_produtos/{sku}` (`custo`, `embalagem`);
 *  - impostos: o MESMO parâmetro de `erp_config.financeiro.impostos` (hoje 8,5%, igual ao DRE);
 *  - tabela por parcelas: mesmo formato de `erp_config.parcelamento[]` ({parcelas, taxa});
 *  - o restante fica em `erp_config.vitre.financeiro` (destino final; nesta fase só em DEMONSTRAÇÃO isolada).
 * Nenhum valor é presumido: parâmetro ausente ⇒ o resultado diz o que falta, nunca calcula com zero implícito.
 */

export interface ParametrosFinanceirosVitre {
  impostosPct: number | null;            // erp_config.financeiro.impostos
  descontoPixPct: number | null;         // desconto oferecido ao cliente no Pix (loja)
  taxaPixPct: number | null;             // custo do Pix cobrado pelo checkout/gateway
  taxaYeverPct: number | null;           // taxa da plataforma de checkout sobre a venda
  taxaYeverFixaCents: number | null;     // valor fixo por pedido, se houver
  parcelamento: Array<{ parcelas: number; taxa: number }> | null; // MDR por nº de parcelas (formato do ERP)
  antecipacaoPct: number | null;         // custo de antecipar recebíveis (0 se não antecipa — precisa ser informado)
  embalagemPorCaixaCents: Record<string, number> | null; // chave = tamanho da caixa (vitre_produtos.embalagem, normalizado)
  freteSubsidiadoCents: number | null;   // subsídio médio por pedido (0 se não subsidia — precisa ser informado)
  margemMinimaPct: number | null;        // margem de contribuição mínima desejada
  /** Fase 5: boleto = taxa base (hoje 0%) + checkout (taxaYeverPct) + tarifa fixa própria. */
  taxaBoletoPct: number | null;
  taxaBoletoFixaCents: number | null;
  /** Fase 5: frete cobrado do cliente como % do preço de lista (o frete é repassado à transportadora, mas as taxas da Yever
   *  incidem sobre o TOTAL pago, frete incluso, e o desconto do Pix também). Observado nos pedidos; varia muito por produto. */
  fretePctDoPreco: number | null;
}
export const PARAMETROS_VAZIOS: ParametrosFinanceirosVitre = {
  impostosPct: null, descontoPixPct: null, taxaPixPct: null, taxaYeverPct: null, taxaYeverFixaCents: null, parcelamento: null,
  antecipacaoPct: null, embalagemPorCaixaCents: null, freteSubsidiadoCents: null, margemMinimaPct: null,
  taxaBoletoPct: null, taxaBoletoFixaCents: null, fretePctDoPreco: null,
};

export const ROTULO_PARAMETRO: Record<keyof ParametrosFinanceirosVitre, string> = {
  impostosPct: "Impostos sobre a venda (%)", descontoPixPct: "Desconto Pix ao cliente (%)", taxaPixPct: "Taxa do Pix (%)",
  taxaYeverPct: "Taxa da Yever (%)", taxaYeverFixaCents: "Taxa fixa da Yever por pedido", parcelamento: "Taxa por nº de parcelas",
  antecipacaoPct: "Antecipação de recebíveis (%)", embalagemPorCaixaCents: "Custo de embalagem por caixa",
  freteSubsidiadoCents: "Subsídio de frete por pedido (custo da etiqueta − frete cobrado)", margemMinimaPct: "Margem de contribuição mínima (%)",
  taxaBoletoPct: "Taxa base do boleto (%)", taxaBoletoFixaCents: "Tarifa fixa do boleto", fretePctDoPreco: "Frete cobrado (% do preço)",
};

export interface VarianteFinanceira { sku: string | null; nome: string; variante: string | null; precoLojaCents: number; custoCents: number | null; caixa: string | null }
export type Cenario = { id: string; rotulo: string; meio: "pix" | "cartao" | "boleto"; parcelas: number };
export const CENARIOS: Cenario[] = [
  { id: "pix", rotulo: "Pix", meio: "pix", parcelas: 1 },
  { id: "cartao_1x", rotulo: "Cartão 1x", meio: "cartao", parcelas: 1 },
  { id: "cartao_6x", rotulo: "Cartão 6x", meio: "cartao", parcelas: 6 },
  { id: "boleto", rotulo: "Boleto", meio: "boleto", parcelas: 1 },
];

export const normCaixa = (c: string | null) => (c ? c.toUpperCase().replace(/\s+/g, "").replace(/,/g, ".") : null);
const ok = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

/** Parâmetros que faltam para calcular um cenário (lista vazia = pode calcular). */
export function faltantes(p: ParametrosFinanceirosVitre, c: Cenario): Array<keyof ParametrosFinanceirosVitre> {
  const f: Array<keyof ParametrosFinanceirosVitre> = [];
  for (const k of ["impostosPct", "taxaYeverPct", "freteSubsidiadoCents", "fretePctDoPreco"] as const) if (!ok(p[k])) f.push(k);
  if (c.meio === "pix") { for (const k of ["descontoPixPct", "taxaPixPct", "taxaYeverFixaCents"] as const) if (!ok(p[k])) f.push(k); }
  else if (c.meio === "boleto") { for (const k of ["taxaBoletoPct", "taxaBoletoFixaCents"] as const) if (!ok(p[k])) f.push(k); }
  else {
    if (!ok(p.taxaYeverFixaCents)) f.push("taxaYeverFixaCents");
    if (!p.parcelamento || !p.parcelamento.some((x) => x.parcelas === c.parcelas && ok(x.taxa))) f.push("parcelamento");
    if (c.parcelas > 1 && !ok(p.antecipacaoPct)) f.push("antecipacaoPct");
  }
  return f;
}

/**
 * Componentes de um cenário. As taxas incidem sobre o TOTAL pago pelo cliente (produto + frete, já com o desconto do Pix):
 *  - checkout (taxaYeverPct) em toda transação; mais a base do meio: Pix = taxaPixPct; boleto = taxaBoletoPct;
 *    cartão = linha da tabela de parcelas (base do cartão + taxa de parcelamento; a antecipação NÃO se soma quando já está
 *    incorporada à tabela — o parâmetro antecipacaoPct existe para o caso contrário e hoje é 0);
 *  - tarifa fixa por transação (cartão/Pix: taxaYeverFixaCents; boleto: taxaBoletoFixaCents).
 */
function componentes(p: ParametrosFinanceirosVitre, c: Cenario): { redutor: number; pctVar: number; taxaMeio: number; fixoCents: number } {
  const taxaMeio = c.meio === "pix" ? (p.taxaPixPct as number)
    : c.meio === "boleto" ? (p.taxaBoletoPct as number)
    : (p.parcelamento!.find((x) => x.parcelas === c.parcelas)!.taxa + (c.parcelas > 1 ? (p.antecipacaoPct as number) : 0));
  return {
    redutor: c.meio === "pix" ? 1 - (p.descontoPixPct as number) / 100 : 1,
    pctVar: ((p.taxaYeverPct as number) + taxaMeio) / 100, // impostos entram à parte (sobre o mesmo total)
    taxaMeio, fixoCents: c.meio === "boleto" ? (p.taxaBoletoFixaCents as number) : (p.taxaYeverFixaCents as number),
  };
}

export interface ResultadoCenario {
  cenario: string; calculado: boolean; faltam: string[];
  receitaCents?: number; custosVariaveisCents?: number; margemCents?: number; margemPct?: number;
  precoMinimoCents?: number | null; descontoMaximoPct?: number | null;
}
export interface ResultadoVariante {
  sku: string | null; nome: string; variante: string | null; precoLojaCents: number;
  situacao: "completa" | "custo_ausente" | "sem_sku" | "embalagem_sem_custo" | "parametros_faltando";
  cenarios: ResultadoCenario[];
  /** pior cenário calculado (o que manda no preço mínimo e no desconto máximo) */
  precoMinimoCents: number | null; descontoMaximoPct: number | null;
}

export function calcularVariante(v: VarianteFinanceira, p: ParametrosFinanceirosVitre, descontoPct = 0): ResultadoVariante {
  const embalagem = v.caixa && p.embalagemPorCaixaCents ? p.embalagemPorCaixaCents[normCaixa(v.caixa) as string] : undefined;
  const base = { sku: v.sku, nome: v.nome, variante: v.variante, precoLojaCents: v.precoLojaCents };
  if (!v.sku) return { ...base, situacao: "sem_sku", cenarios: [], precoMinimoCents: null, descontoMaximoPct: null };
  if (!(v.custoCents != null && v.custoCents > 0)) return { ...base, situacao: "custo_ausente", cenarios: [], precoMinimoCents: null, descontoMaximoPct: null };
  if (!ok(embalagem)) return { ...base, situacao: "embalagem_sem_custo", cenarios: [], precoMinimoCents: null, descontoMaximoPct: null };
  const cen = CENARIOS.map((c): ResultadoCenario => {
    const falt = faltantes(p, c);
    if (falt.length) return { cenario: c.id, calculado: false, faltam: falt.map((k) => ROTULO_PARAMETRO[k]) };
    const { redutor: k, pctVar, fixoCents } = componentes(p, c);
    const f = (p.fretePctDoPreco as number) / 100, imp = (p.impostosPct as number) / 100;
    const preco = v.precoLojaCents * (1 - descontoPct / 100);
    const frete = preco * f;                                  // frete cobrado do cliente (repassado à transportadora)
    const total = (preco + frete) * k;                        // o que o cliente paga (desconto Pix incide também sobre o frete)
    const taxas = total * pctVar + fixoCents;                 // taxas sobre o TOTAL com frete + tarifa fixa
    const impostos = total * imp;
    const etiqueta = frete + (p.freteSubsidiadoCents as number); // custo real da etiqueta = frete cobrado + subsídio
    const receitaProduto = preco * k;
    const margem = total - taxas - impostos - etiqueta - (v.custoCents as number) - (embalagem as number);
    // preço de vitrine mínimo: CM(P) = P·[k(1+f)(1−v−imp) − f] − [fixo + subsídio + custo + caixa] = m·k·P
    const m = ok(p.margemMinimaPct) ? (p.margemMinimaPct as number) / 100 : null;
    const den = m == null ? 0 : k * (1 + f) * (1 - pctVar - imp) - f - m * k;
    const fixos = fixoCents + (p.freteSubsidiadoCents as number) + (v.custoCents as number) + (embalagem as number);
    const precoMin = m == null ? null : den > 0 ? Math.ceil(fixos / den) : null;
    return {
      cenario: c.id, calculado: true, faltam: [], receitaCents: Math.round(receitaProduto), custosVariaveisCents: Math.round(taxas + impostos + etiqueta - frete),
      margemCents: Math.round(margem), margemPct: receitaProduto > 0 ? Math.round((margem / receitaProduto) * 1000) / 10 : 0,
      precoMinimoCents: precoMin, descontoMaximoPct: precoMin == null ? null : Math.max(0, Math.floor((1 - precoMin / v.precoLojaCents) * 1000) / 10),
    };
  });
  const calc = cen.filter((c) => c.calculado && c.precoMinimoCents != null);
  const pior = calc.length === CENARIOS.length ? calc.reduce((a, b) => ((b.precoMinimoCents as number) > (a.precoMinimoCents as number) ? b : a)) : null;
  return {
    ...base, situacao: cen.every((c) => c.calculado) ? "completa" : "parametros_faltando", cenarios: cen,
    precoMinimoCents: pior ? (pior.precoMinimoCents as number) : null, descontoMaximoPct: pior ? (pior.descontoMaximoPct as number) : null,
  };
}

/* ───────── Pedido com VÁRIOS itens (Fase 5) ─────────
 * Regra: tarifa fixa, frete (cobrado e etiqueta) e embalagem são do PEDIDO, nunca do item: entram UMA vez, qualquer que seja
 * o número de produtos/unidades. Só a venda, o custo de produção e as taxas/impostos percentuais escalam com os itens.
 * Três leituras, nunca misturadas: (1) potencial = preço de lista, sem cupom; (2) simulada = com cupom/Pix; (3) realizada = valores
 * efetivamente pagos/cobrados (calcularPedidoRealizado). Embalagem desconhecida ⇒ margem "antes da embalagem" + flag. */
export interface ItemPedido { precoCents: number; qtd: number; custoCents: number }
export interface EntradaPedido {
  itens: ItemPedido[]; cenario: Cenario; params: ParametrosFinanceirosVitre;
  cupomPct?: number;                 // cupom sobre o PRODUTO (não sobre o frete)
  freteCobradoCents?: number | null; // se ausente, usa fretePctDoPreco × subtotal de lista (provisório)
  etiquetaCents?: number | null;     // custo real da etiqueta; se ausente = frete cobrado + subsídio provisório
  embalagemPedidoCents?: number | null; // UMA vez por pedido; null = desconhecida
}
export interface ResultadoPedido {
  calculado: boolean; faltam: string[]; subtotalListaCents?: number; produtoLiquidoCents?: number; freteCents?: number; totalPagoCents?: number;
  taxasCents?: number; impostosCents?: number; etiquetaCents?: number; custoProducaoCents?: number; embalagemCents?: number | null;
  margemAntesEmbalagemCents?: number; margemAntesEmbalagemPct?: number; margemFinalCents?: number | null; margemFinalPct?: number | null;
}
export function calcularPedido(e: EntradaPedido): ResultadoPedido {
  const falt = faltantes(e.params, e.cenario).filter((k) => !(e.freteCobradoCents != null && k === "fretePctDoPreco") && !(e.etiquetaCents != null && k === "freteSubsidiadoCents"));
  if (falt.length) return { calculado: false, faltam: falt.map((k) => ROTULO_PARAMETRO[k]) };
  const { redutor: k, pctVar, fixoCents } = componentes(e.params, e.cenario);
  const sub = e.itens.reduce((a, i) => a + i.precoCents * i.qtd, 0);
  const custoProd = e.itens.reduce((a, i) => a + i.custoCents * i.qtd, 0);
  const prodLiq = sub * (1 - (e.cupomPct || 0) / 100);
  const frete = e.freteCobradoCents != null ? e.freteCobradoCents : sub * ((e.params.fretePctDoPreco as number) / 100);
  const total = (prodLiq + frete) * k;
  const taxas = total * pctVar + fixoCents;                       // tarifa fixa UMA vez
  const impostos = total * ((e.params.impostosPct as number) / 100);
  const etiqueta = e.etiquetaCents != null ? e.etiquetaCents : frete + (e.params.freteSubsidiadoCents as number); // UMA etiqueta
  const antes = total - taxas - impostos - etiqueta - custoProd;
  const receitaProduto = prodLiq * k;
  const emb = e.embalagemPedidoCents != null ? e.embalagemPedidoCents : null;
  const pct = (m: number) => (receitaProduto > 0 ? Math.round((m / receitaProduto) * 1000) / 10 : 0);
  return {
    calculado: true, faltam: [], subtotalListaCents: Math.round(sub), produtoLiquidoCents: Math.round(prodLiq), freteCents: Math.round(frete), totalPagoCents: Math.round(total),
    taxasCents: Math.round(taxas), impostosCents: Math.round(impostos), etiquetaCents: Math.round(etiqueta), custoProducaoCents: Math.round(custoProd), embalagemCents: emb,
    margemAntesEmbalagemCents: Math.round(antes), margemAntesEmbalagemPct: pct(antes),
    margemFinalCents: emb == null ? null : Math.round(antes - emb), margemFinalPct: emb == null ? null : pct(antes - emb),
  };
}

/** Margem REALIZADA: usa o que foi de fato pago/cobrado (Yever) e o custo real da etiqueta. Qualquer dado ausente ⇒ não calcula. */
export interface EntradaRealizada {
  totalPagoCents: number; taxasYeverCents: number; freteCobradoCents: number; descontoPixSobreFreteCents?: number;
  etiquetaCents: number | null; custoProducaoCents: number | null; embalagemPedidoCents: number | null; impostosPct: number | null;
}
export function calcularPedidoRealizado(r: EntradaRealizada): { completo: boolean; faltam: string[]; margemAntesEmbalagemCents?: number; margemFinalCents?: number | null } {
  const falt: string[] = [];
  if (r.etiquetaCents == null) falt.push("custo real da etiqueta");
  if (r.custoProducaoCents == null) falt.push("itens/variantes e custo de produção");
  if (r.impostosPct == null) falt.push("impostos");
  if (falt.length) return { completo: false, faltam: falt };
  const antes = r.totalPagoCents - r.taxasYeverCents - r.totalPagoCents * ((r.impostosPct as number) / 100) - (r.etiquetaCents as number) - (r.custoProducaoCents as number);
  return { completo: true, faltam: r.embalagemPedidoCents == null ? ["embalagem"] : [], margemAntesEmbalagemCents: Math.round(antes), margemFinalCents: r.embalagemPedidoCents == null ? null : Math.round(antes - r.embalagemPedidoCents) };
}

/**
 * Ponte para o cadastro de incentivos: custos comerciais do PIOR cenário (o mais caro), no formato do motor de
 * incentivos. null enquanto faltar parâmetro — incentivos continuam bloqueados.
 */
export function custosParaIncentivos(p: ParametrosFinanceirosVitre): null | { taxaGatewayPct: number; taxaParcelamentoPct: number; descontoPixPct: number; impostosPct: number; embalagemCents: number; freteSubsidiadoCents: number; outrosPct: number } {
  if (CENARIOS.some((c) => faltantes(p, c).length) || !p.embalagemPorCaixaCents || !Object.keys(p.embalagemPorCaixaCents).length) return null;
  const piorMeio = Math.max(...CENARIOS.map((c) => componentes(p, c).taxaMeio));
  return { taxaGatewayPct: p.taxaYeverPct as number, taxaParcelamentoPct: piorMeio, descontoPixPct: 0, impostosPct: p.impostosPct as number, embalagemCents: Math.max(0, ...Object.values(p.embalagemPorCaixaCents ?? {})), // conservador: a caixa mais cara
    freteSubsidiadoCents: (p.freteSubsidiadoCents as number) + (p.taxaYeverFixaCents as number), outrosPct: 0 };
}

/** Parâmetros FICTÍCIOS para a demonstração (identificados como tais; nunca usados fora dela). */
export const PARAMETROS_DEMO: ParametrosFinanceirosVitre = {
  impostosPct: 8.5, descontoPixPct: 5, taxaPixPct: 1, taxaYeverPct: 2.5, taxaYeverFixaCents: 100,
  parcelamento: [{ parcelas: 1, taxa: 3.5 }, { parcelas: 6, taxa: 4.5 }], antecipacaoPct: 0,
  embalagemPorCaixaCents: { "27X18X9": 600, "48X37X12": 1400, "20X20X20": 800, "70X50X50": 4500 }, freteSubsidiadoCents: 0, margemMinimaPct: 35,
  taxaBoletoPct: 0, taxaBoletoFixaCents: 498, fretePctDoPreco: 12,
};
export const VARIANTES_DEMO: VarianteFinanceira[] = [
  { sku: "DEMO-PG-P", nome: "Porta Guardanapo Fictício", variante: "14,5x14,5", precoLojaCents: 16500, custoCents: 2300, caixa: "27X18X9" },
  { sku: "DEMO-PG-G", nome: "Porta Guardanapo Fictício", variante: "18x18", precoLojaCents: 19500, custoCents: 3000, caixa: "27X18X9" },
  { sku: "DEMO-BD-G", nome: "Bandeja Fictícia", variante: "33x25", precoLojaCents: 27800, custoCents: 5800, caixa: "48X37X12" },
  { sku: "DEMO-CP", nome: "Porta Cápsulas Fictício", variante: null, precoLojaCents: 14000, custoCents: 2700, caixa: "20X20X20" },
  { sku: "DEMO-MS", nome: "Mesa Lateral Fictícia", variante: "45x40x45", precoLojaCents: 99000, custoCents: 20000, caixa: "70X50X50" },
  { sku: "DEMO-QD", nome: "Quadro Fictício (sem custo no ERP)", variante: "Avião", precoLojaCents: 19500, custoCents: null, caixa: "27X18X9" },
  { sku: null, nome: "Organizador Fictício (sem SKU)", variante: null, precoLojaCents: 55000, custoCents: null, caixa: null },
];
