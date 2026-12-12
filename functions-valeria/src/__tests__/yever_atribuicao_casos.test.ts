/**
 * Atribuição (Fase 5, passo 5.6): distinção confirmada / possível / nenhuma e regra de que SÓ a confirmada entra no
 * "faturamento atribuído à ValerIA". Casos de borda. Dados sintéticos, funções puras.
 */
import { parseWebhook } from "../commerce_yever/yever_payload";
import { applyOrderSnapshot, applyVerification, type OrderDoc } from "../commerce_yever/yever_state";
import { attributeOrder, ATTRIBUTION_WINDOW_DAYS, type Interacao } from "../commerce_yever/attribution";
import { pedidosParaEfetividade, valorAtribuivelCents } from "../commerce_yever/venda_confirmada";
import { computeEfetividade } from "../painel_ecommerce/efetividade_core";
import { orderPayload } from "./fixtures/yever_fixtures";

const T0 = Date.parse("2026-12-10T13:00:00Z"); // created_at = 10:00 BRT
const DIA = "2026-12-10";
const DIA_MS = 86400e3;
const tag = (n: number) => `vlr_${String(n).padStart(16, "0")}`;
type Linha = { price: number; qty?: number; tag?: string };
function pedido(linhas: Linha[], over: Record<string, unknown> = {}, opts: { api?: boolean } = {}): OrderDoc {
  const products = linhas.map((l, i) => ({ product_id: i + 1, variant_id: 100 + i, quantity: l.qty ?? 1, price: l.price, is_order_bump: 0, ...(l.tag ? { properties: { _valeria: l.tag } } : {}) }));
  const sub = linhas.reduce((s, l) => s + l.price * (l.qty ?? 1), 0);
  const raw = orderPayload({ reference: "7000000001", status: "paid", products, price_subtotal: sub, price_initial: sub, price_payment_discount: 0, price_shipment: 0, price_total: sub, price_client_final: sub, created_at: "2026-12-10 10:00:00", updated_at: "2026-12-10 10:00:00", ...over });
  const p = parseWebhook(raw);
  if (!p.ok || p.kind !== "order") throw new Error("fixture inválida");
  const d = applyOrderSnapshot(null, p.order, "order_paid", T0);
  return opts.api === false ? d : applyVerification(d, { available: true, order: p.order }, T0 + 1000);
}
const ON = { item: true, journey: false };
const inter = (atd: string, antesMs = 3600e3, extra: Partial<Interacao> = {}): Interacao => ({ atendimentoId: atd, isTeste: false, type: "cart_add", createdAtMs: T0 - antesMs, ...extra });
const dono = (id: string, isTeste = false) => ({ atendimentoId: id, isTeste });
const painel = (docs: OrderDoc[], atendimentos: Array<{ id: string; isTeste: boolean }> = [{ id: "a1", isTeste: false }, { id: "a2", isTeste: false }, { id: "t1", isTeste: true }]) =>
  computeEfetividade({ periodo: { de: DIA, ate: DIA }, atendimentos: atendimentos.map((a) => ({ ...a, createdAt: T0 - 7200e3 })), events: [], traces: [], pedidosConfirmados: pedidosParaEfetividade(docs.map((d) => ({ ...d, attribution: (d as OrderDoc & { attribution?: never }).attribution }))), usdBrl: 6.5 }).camadas.vendaConfirmada;
const com = (d: OrderDoc, tagOwners: Record<string, { atendimentoId: string; isTeste: boolean } | null>, interacoes: Interacao[], over: Partial<Parameters<typeof attributeOrder>[0]> = {}) =>
  ({ ...d, attribution: attributeOrder({ order: d, tagOwners, orderCartTokenHash: null, interacoes, enabled: ON, ...over }) });

describe("três níveis: confirmada / possível / nenhuma — só a confirmada vira faturamento atribuído", () => {
  test("cada nível aparece no resultado e só 'confirmada' soma", () => {
    const conf = com(pedido([{ price: 100, tag: tag(1) }], { reference: "7000000001" }), { [tag(1)]: dono("a1") }, [inter("a1")]);
    const d2 = pedido([{ price: 50 }], { reference: "7000000002" });
    const poss = com(d2, {}, [inter("a2", 3600e3, { type: "checkout_click", gaClientIdHash: d2.gaClientIdHash })]);
    const nada = com(pedido([{ price: 70 }], { reference: "7000000003", marketing_tracking: { ga_client_id: "9.9.9.9.9" } }), {}, [inter("a2")]);
    expect([conf, poss, nada].map((o) => o.attribution.nivel)).toEqual(["confirmada", "possivel", "nao_atribuida"]);
    const v = painel([conf, poss, nada]);
    expect(v.pedidosConfirmadosVinculados).toMatchObject({ valor: 1, possiveisNaoContabilizados: 1 });
    expect(v.faturamentoAtribuidoCents).toMatchObject({ valor: 10000 }); // 50 (possível) e 70 (nenhuma) ficam de fora
  });
  test("'possível' nunca vira confirmada, mesmo sozinha e com valor alto", () => {
    const d = pedido([{ price: 9999 }]);
    const o = com(d, {}, [inter("a1", 60e3, { type: "checkout_click", gaClientIdHash: d.gaClientIdHash })]);
    expect(o.attribution).toMatchObject({ nivel: "possivel", mecanismo: "ga_cookie" });
    expect(painel([o]).faturamentoAtribuidoCents).toMatchObject({ medido: true, valor: 0 });
  });
});

describe("reembolso/estorno depois da atribuição → líquido", () => {
  const confirmada = (over: Record<string, unknown> = {}) => com(pedido([{ price: 100, tag: tag(1) }], over), { [tag(1)]: dono("a1") }, [inter("a1")]);
  test("reembolso integral e chargeback zeram o faturamento atribuído, mas o pedido segue vinculado", () => {
    for (const status of ["refunded", "charged_back"]) {
      const o = confirmada({ status });
      expect(o.attribution.nivel).toBe("confirmada"); // vínculo é fato histórico
      expect(painel([o]).faturamentoAtribuidoCents).toMatchObject({ valor: 0 });
    }
  });
  test("cancelado depois de pago: zero", () => {
    const pago = pedido([{ price: 100, tag: tag(1) }]);
    const canc = parseWebhook(orderPayload({ reference: "7000000001", status: "canceled", updated_at: "2026-12-12 10:00:00", products: [{ product_id: 1, variant_id: 100, quantity: 1, price: 100, properties: { _valeria: tag(1) } }], price_total: 100, price_subtotal: 100, price_shipment: 0, price_payment_discount: 0 }));
    if (!canc.ok || canc.kind !== "order") throw new Error("fixture");
    const d = applyVerification(applyOrderSnapshot(pago, canc.order, "order_updated", T0 + 2 * DIA_MS), { available: true, order: canc.order }, T0 + 2 * DIA_MS);
    expect(painel([com(d, { [tag(1)]: dono("a1") }, [inter("a1")])]).faturamentoAtribuidoCents).toMatchObject({ valor: 0 });
  });
  test("reembolso parcial (fonte complementar) desconta só a parte reembolsada", () => {
    const o = { ...confirmada(), refundedCents: 3000 };
    expect(painel([o]).faturamentoAtribuidoCents).toMatchObject({ valor: 7000 });
  });
});

describe("conversas de teste", () => {
  test("marca pertence a conversa de teste → não atribui", () => {
    const o = com(pedido([{ price: 100, tag: tag(1) }]), { [tag(1)]: dono("t1", true) }, [inter("t1", 3600e3, { isTeste: true })]);
    expect(o.attribution.nivel).toBe("nao_atribuida");
  });
  test("interação de teste não sustenta atribuição de conversa real; e o painel exclui conversa de teste mesmo que o pedido venha 'verificado'", () => {
    const o = com(pedido([{ price: 100, tag: tag(1) }]), { [tag(1)]: dono("a1") }, [inter("a1", 3600e3, { isTeste: true })]);
    expect(o.attribution.nivel).toBe("nao_atribuida");
    const forcado = { ...pedidosParaEfetividade([com(pedido([{ price: 100, tag: tag(1) }]), { [tag(1)]: dono("a1") }, [inter("a1")])])[0], atendimentoId: "t1" };
    const v = computeEfetividade({ periodo: { de: DIA, ate: DIA }, atendimentos: [{ id: "t1", isTeste: true, createdAt: T0 }], events: [], traces: [], pedidosConfirmados: [forcado] }).camadas.vendaConfirmada;
    expect(v.faturamentoAtribuidoCents).toMatchObject({ valor: 0 });
  });
});

describe("várias conversas disputando o mesmo pedido", () => {
  test("fica com a de maior valor marcado; o pedido é contado UMA vez", () => {
    const d = pedido([{ price: 100, tag: tag(1) }, { price: 300, tag: tag(2) }]);
    const o = com(d, { [tag(1)]: dono("a1"), [tag(2)]: dono("a2") }, [inter("a1"), inter("a2")]);
    expect(o.attribution).toMatchObject({ nivel: "confirmada", atendimentoId: "a2", taggedItemsCents: 30000 });
    const v = painel([o]);
    expect(v.pedidosConfirmadosVinculados).toMatchObject({ valor: 1 });
    expect(v.faturamentoAtribuidoCents).toMatchObject({ valor: 40000 }); // pedido inteiro, uma vez
  });
  test("empate de valor: desempate determinístico por id (menor id), independente da ordem de entrada", () => {
    const d = pedido([{ price: 100, tag: tag(1) }, { price: 100, tag: tag(2) }]);
    const a = attributeOrder({ order: d, tagOwners: { [tag(1)]: dono("a2"), [tag(2)]: dono("a1") }, orderCartTokenHash: null, interacoes: [inter("a1"), inter("a2")], enabled: ON });
    const b = attributeOrder({ order: d, tagOwners: { [tag(2)]: dono("a1"), [tag(1)]: dono("a2") }, orderCartTokenHash: null, interacoes: [inter("a2"), inter("a1")], enabled: ON });
    expect(a.atendimentoId).toBe("a1");
    expect(b.atendimentoId).toBe("a1");
  });
  test("conversa que marcou o item mas sem interação registrada na janela não disputa", () => {
    const d = pedido([{ price: 100, tag: tag(1) }, { price: 300, tag: tag(2) }]);
    const o = attributeOrder({ order: d, tagOwners: { [tag(1)]: dono("a1"), [tag(2)]: dono("a2") }, orderCartTokenHash: null, interacoes: [inter("a1")], enabled: ON });
    expect(o.atendimentoId).toBe("a1");
  });
});

describe("janela de atribuição", () => {
  const tentar = (antesMs: number) => attributeOrder({ order: pedido([{ price: 100, tag: tag(1) }]), tagOwners: { [tag(1)]: dono("a1") }, orderCartTokenHash: null, interacoes: [inter("a1", antesMs)], enabled: ON }).nivel;
  test(`${ATTRIBUTION_WINDOW_DAYS} dias exatos ainda atribui; 1 ms além expira`, () => {
    expect(tentar(ATTRIBUTION_WINDOW_DAYS * DIA_MS)).toBe("confirmada");
    expect(tentar(ATTRIBUTION_WINDOW_DAYS * DIA_MS + 1)).toBe("nao_atribuida");
  });
  test("interação no mesmo instante do pedido conta; depois do pedido não", () => {
    expect(tentar(0)).toBe("confirmada");
    expect(tentar(-1)).toBe("nao_atribuida");
  });
});

describe("frete fora do valor atribuído", () => {
  const comFrete = (over: Record<string, unknown> = {}) => com(pedido([{ price: 100, tag: tag(1) }], { price_shipment: 23, price_total: 123, price_client_final: 123, ...over }), { [tag(1)]: dono("a1") }, [inter("a1")]);
  test("marca no item: valor dos itens marcados não inclui frete; faturamento atribuído também não", () => {
    const o = comFrete();
    expect(o.attribution.taggedItemsCents).toBe(10000);
    expect(o.amounts.totalCents).toBe(12300);
    expect(painel([o]).faturamentoAtribuidoCents).toMatchObject({ valor: 10000 });
  });
  test("frete com desconto: só o frete efetivamente pago sai", () => {
    expect(valorAtribuivelCents(comFrete({ price_shipment: 23, price_shipment_discount: 8, price_total: 115 }))).toBe(10000);
  });
  test("frete grátis (frete = desconto) não altera; pedido não pago ou estornado continua zero", () => {
    expect(valorAtribuivelCents(comFrete({ price_shipment: 23, price_shipment_discount: 23, price_total: 100 }))).toBe(10000);
    expect(valorAtribuivelCents(comFrete({ status: "refunded" }))).toBe(0);
  });
});
