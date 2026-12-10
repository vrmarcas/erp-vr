/**
 * Fase 3.1 — núcleo das métricas (scripts/vitre_web_chat/lib/metricas_core.js): exclusão de testes, período em
 * dias de Brasília, custo de IA filtrado por período, eventos × conversas, "não medido" ≠ zero, receitas separadas.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { computeMetrics, periodo, brtDay } = require("../painel_ecommerce/metricas_core");

const ms = (iso: string) => Date.parse(iso);
const P = { de: "2026-12-01", ate: "2026-12-10" };

const base = () => ({
  periodo: P,
  atendimentos: [
    { id: "real1", createdAt: ms("2026-12-05T15:00:00Z"), nomeInformadoEm: 1 },
    { id: "real2", createdAt: ms("2026-12-10T23:30:00Z"), requiresHuman: true }, // 20:30 BRT do dia 10 → dentro
    { id: "teste1", isTeste: true, createdAt: ms("2026-12-06T15:00:00Z") },
    { id: "velho", createdAt: ms("2026-11-20T15:00:00Z") },
    { id: "fora", createdAt: ms("2026-12-11T04:00:00Z") }, // 01:00 BRT do dia 11 → fora
  ],
  events: [
    { id: "e1", atendimentoId: "real1", type: "product_recommended", createdAt: ms("2026-12-05T15:01:00Z") },
    { id: "e2", atendimentoId: "real1", type: "cart_add", quantity: 2, valueCents: 33000, createdAt: ms("2026-12-05T15:02:00Z") },
    { id: "e2", atendimentoId: "real1", type: "cart_add", quantity: 2, valueCents: 33000, createdAt: ms("2026-12-05T15:02:00Z") }, // duplicado
    { id: "e3", atendimentoId: "real1", type: "cart_add", quantity: 1, valueCents: 1300, createdAt: ms("2026-12-05T15:03:00Z") },
    { id: "e4", atendimentoId: "real1", type: "checkout_click", createdAt: ms("2026-12-05T15:04:00Z") },
    { id: "t1", atendimentoId: "teste1", type: "cart_add", quantity: 5, valueCents: 99900, createdAt: ms("2026-12-06T15:02:00Z") },
    { id: "t2", atendimentoId: "real2", type: "checkout_click", isTeste: true, createdAt: ms("2026-12-10T23:31:00Z") },
    { id: "old", atendimentoId: "velho", type: "cart_add", quantity: 1, valueCents: 100, createdAt: ms("2026-11-20T15:02:00Z") },
  ],
  traces: [
    { atendimentoId: "real1", createdAt: ms("2026-12-05T15:01:00Z"), costUsd: 0.002 },
    { atendimentoId: "teste1", createdAt: ms("2026-12-06T15:01:00Z"), costUsd: 0.5 },
    { atendimentoId: "velho", createdAt: ms("2026-11-20T15:01:00Z"), costUsd: 9 },
  ],
  budgets: [
    { id: "web_vitre__2026-12-05", costUsdActual: 0.002, calls: 1 },
    { id: "web_vitre__2026-12-06", costUsdActual: 0.5, calls: 3 },
    { id: "web_vitre__2026-11-20", costUsdActual: 9, calls: 50 },
    { id: "chatvolt__2026-12-05", costUsdActual: 100, calls: 1 },
  ],
  orders: null as unknown,
  carts: null as unknown,
});

describe("métricas comerciais — correções da Fase 3.1", () => {
  test("exclui conversas de teste e seus eventos; respeita período em dias de Brasília", () => {
    const m = computeMetrics(base());
    expect(m.atendimento.conversasReais).toBe(2);
    expect(m.atendimento.conversasTesteExcluidas).toBe(1);
    expect(m.atendimento.eventosTesteExcluidos).toBe(2);
    expect(m.funil.adicoesAoCarrinho).toMatchObject({ eventos: 2, conversas: 1, itens: 3 });
    expect(m.funil.adicoesAoCarrinho.valorCatalogo).toMatchObject({ medido: true, valor: 34300 });
    expect(m.funil.cliquesFinalizarCompra).toEqual({ eventos: 1, conversas: 1 });
  });
  test("custo de IA filtrado pelo período; real exclui testes; total do canal só do canal web", () => {
    const m = computeMetrics(base());
    expect(m.custo.conversasReaisUsd.valor).toBe(0.002);
    expect(m.custo.canalTotalUsd.valor).toBe(0.502);
    expect(m.custo.canalTotalUsd.chamadas).toBe(4);
  });
  test("conversão usa CONVERSAS como denominador", () => {
    const m = computeMetrics(base());
    expect(m.funil.conversao.recomendacaoParaAdicao).toMatchObject({ valor: 100, numerador: 1, denominador: 1 });
  });
  test("sem fonte → não medido (nunca zero)", () => {
    const m = computeMetrics(base());
    expect(m.financeiro.pedidosPagos).toEqual({ medido: false, motivo: expect.any(String) });
    expect(m.abandono.abandonosVerificadosYever.medido).toBe(false);
    const semBudget = computeMetrics({ ...base(), budgets: [] });
    expect(semBudget.custo.canalTotalUsd.medido).toBe(false);
  });
  test("período: --dias e dia de Brasília", () => {
    expect(brtDay(ms("2026-12-11T02:59:59Z"))).toBe("2026-12-10");
    expect(periodo({ dias: 1 }, ms("2026-12-11T12:00:00Z"))).toEqual({ de: "2026-12-11", ate: "2026-12-11" });
    expect(periodo({ de: "2026-12-01", ate: "2026-12-02" })).toEqual({ de: "2026-12-01", ate: "2026-12-02" });
  });
});

describe("indicadores financeiros (pedidos Yever)", () => {
  const ord = (over: Record<string, unknown>) => ({
    id: "yv_x", reference: "x", createdAtYever: ms("2026-12-05T16:00:00Z"), status: "paid", everPaid: true, everPaidClaimed: true,
    verification: { state: "confirmado" }, refundedCents: 0, chargebackCents: 0,
    amounts: { productsCents: 34300, discountsCents: 1715, shippingCents: 2300, totalCents: 34885 },
    attribution: { nivel: "nao_atribuida" }, ...over,
  });
  test("só confirmados contam; possível não entra; recuperada não soma com assistida; estornos líquidos", () => {
    const orders = [
      ord({ id: "yv_1", attribution: { nivel: "confirmada", mecanismo: "item_tag", taggedItemsCents: 33000 } }),
      ord({ id: "yv_2", attribution: { nivel: "confirmada", mecanismo: "item_tag", taggedItemsCents: 1300 }, status: "refunded", refundedCents: 34885, recovered: { tipo: "valeria" } }),
      ord({ id: "yv_3", attribution: { nivel: "possivel" } }),
      ord({ id: "yv_4", verification: { state: "pendente" }, everPaid: false }),
      ord({ id: "yv_5", attribution: { nivel: "nao_atribuida" }, recovered: { tipo: "nativa_ou_espontanea" } }),
    ];
    const m = computeMetrics({ ...base(), orders, carts: [] });
    expect(m.financeiro.pedidosPagos).toMatchObject({ valor: 4, pendentesDeVerificacao: 1 });
    expect(m.financeiro.pedidosAssistidos).toMatchObject({ valor: 2, atribuicoesPossiveisNaoContabilizadas: 1 });
    expect(m.financeiro.receitaItensAdicionadosPeloChatCents.valor).toBe(34300);
    expect(m.financeiro.receitaPedidosAssistidosCents).toMatchObject({ valor: 69770, freteCents: 4600, produtosCents: 68600, descontosCents: 3430 });
    expect(m.financeiro.receitaLiquidaAssistidaCents.valor).toBe(34885);
    expect(m.financeiro.vendasRecuperadas).toMatchObject({ valor: 1, recuperacoesNativasOuEspontaneasNaoAtribuidas: 1 });
    expect(m.financeiro.cancelamentosEReembolsos).toMatchObject({ valor: 1, reembolsadoCents: 34885 });
    expect(m.financeiro.ticketMedioAssistidoCents.valor).toBe(34885);
    expect(m.financeiro.custoIaPorPedidoAssistidoUsd.valor).toBe(0.001);
  });
  test("abandono verificado com pagamento posterior", () => {
    const carts = [{ id: "yv_c1", reference: "c1", abandonedAt: ms("2026-12-05T12:00:00Z"), lastStep: "payment" }, { id: "yv_c2", reference: "c2", abandonedAt: ms("2026-12-06T12:00:00Z"), lastStep: "card_refused" }];
    const orders = [ord({ cartReference: "c1" })];
    const m = computeMetrics({ ...base(), orders, carts });
    expect(m.abandono.abandonosVerificadosYever).toMatchObject({ valor: 2, posteriormentePagos: 1, porEtapa: { payment: 1, card_refused: 1 } });
  });
});

describe("painel 3.1 — visão geral, produtos e funil independente", () => {
  test("latência real (com/sem IA), produtos por conversas únicas, complementos/upgrades aceitos, sem testes", () => {
    const b = base();
    b.traces = [
      { atendimentoId: "real1", createdAt: ms("2026-12-05T15:01:00Z"), costUsd: 0.002, durationMs: 4000, stopReason: "DONE" },
      { atendimentoId: "real1", createdAt: ms("2026-12-05T15:02:00Z"), costUsd: 0, durationMs: 300, stopReason: "FAST_CART_VIEW" },
      { atendimentoId: "teste1", createdAt: ms("2026-12-06T15:01:00Z"), costUsd: 0.5, durationMs: 99999, stopReason: "DONE" },
    ] as never;
    b.events.push(
      { id: "r1", atendimentoId: "real1", type: "product_recommended", productIds: ["10", "20"], createdAt: ms("2026-12-05T15:01:00Z") } as never,
      { id: "r2", atendimentoId: "real2", type: "product_recommended", productIds: ["10"], createdAt: ms("2026-12-10T23:31:00Z") } as never,
      { id: "a9", atendimentoId: "real1", type: "cart_add", productId: "10", quantity: 1, valueCents: 100, origin: "complement", createdAt: ms("2026-12-05T15:05:00Z") } as never,
      { id: "c1", atendimentoId: "real1", type: "complement_shown", createdAt: ms("2026-12-05T15:04:00Z") } as never,
    );
    const m = computeMetrics(b);
    expect(m.visao.respostaMediaGeral).toMatchObject({ medido: true, valor: 2150, turnos: 2 });
    expect(m.visao.respostaMediaComIa.valor).toBe(4000);
    expect(m.visao.respostaMediaSemIa.valor).toBe(300);
    expect(m.produtos.maisRecomendados[0]).toEqual({ productId: "10", eventos: 2, conversas: 2 });
    expect(m.produtos.complementos.apresentados).toEqual({ eventos: 1, conversas: 1 });
    expect(m.produtos.complementos.aceitos).toEqual({ eventos: 1, conversas: 1 });
    expect(m.produtos.maisProcurados.medido).toBe(false);
    expect(m.funil.conversasIniciadas).toBe(2);
  });
});

describe("painel independente (2026-12-10): uso por modelo, proporção sem IA e Yever como 'Aguardando integração'", () => {
  const t = (o: Record<string, unknown>) => ({ atendimentoId: "real1", createdAt: ms("2026-12-05T15:00:00Z"), ...o });
  const r = computeMetrics({ periodo: P, atendimentos: [{ id: "real1", createdAt: ms("2026-12-05T15:00:00Z") }, { id: "teste1", isTeste: true, createdAt: ms("2026-12-05T15:00:00Z") }], events: [], budgets: [], orders: null, carts: null,
    traces: [
      t({ stopReason: "FINAL_TEXT", model: "gpt-6-luna", modelUsed: "gpt-6-luna", costUsd: 0.0005, inputTokens: 7000, cachedInputTokens: 3000, outputTokens: 100, durationMs: 4000 }),
      t({ stopReason: "FINAL_TEXT", model: "gpt-5-mini", costUsd: 0.003, inputTokens: 6000, outputTokens: 900, durationMs: 9000 }),
      t({ stopReason: "FAST_PICK_SHOWN", costUsd: 0, durationMs: 300 }),
      t({ atendimentoId: "teste1", stopReason: "FINAL_TEXT", modelUsed: "gpt-6-luna", costUsd: 1, durationMs: 1 }),
    ] });
  test("proporção de respostas sem IA (só conversas reais)", () => expect(r.visao.proporcaoSemIa).toMatchObject({ valor: 33.3, numerador: 1, denominador: 3 }));
  test("uso por modelo usa o modelo efetivo, com custo, cache e latência; testes fora", () => {
    const luna = r.visao.porModelo.find((x: { modelo: string }) => x.modelo === "gpt-6-luna");
    expect(luna).toMatchObject({ turnos: 1, custoUsd: 0.0005, tokensCache: 3000, p50Ms: 4000 });
    expect(r.visao.porModelo.find((x: { modelo: string }) => x.modelo === "gpt-5-mini")).toMatchObject({ turnos: 1 });
    expect(r.visao.porModelo.reduce((s: number, x: { turnos: number }) => s + x.turnos, 0)).toBe(2);
  });
  test("sem fonte da Yever → indicadores financeiros 'Aguardando integração', nunca zero", () => {
    for (const v of Object.values(r.financeiro) as Array<{ medido: boolean; motivo: string }>) expect(v).toEqual({ medido: false, motivo: "Aguardando integração (Yever)" });
    expect(r.abandono.abandonosVerificadosYever.medido).toBe(false);
  });
  test("a callable do painel não lê nenhuma coleção da Yever", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const src = require("fs").readFileSync(require("path").join(__dirname, "..", "painel_ecommerce", "ecommerce_metrics_callable.ts"), "utf8");
    expect(src).not.toMatch(/valeria_web_orders|valeria_commerce_|yever_webhook_http|YEVER_/);
  });
});
