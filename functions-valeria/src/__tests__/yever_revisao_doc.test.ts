/**
 * Revisão contra a documentação oficial da Yever (2026-12-10) — dados SINTÉTICOS, nenhuma chamada real.
 * Foco: eventos diferentes do mesmo pedido não duplicam venda; cart_reference liga abandono → pedido posterior;
 * estágios distintos (abandonado / pendente / confirmado / recuperado / estornado).
 */
import { orderPayload, cartPayload } from "./fixtures/yever_fixtures";
import { parseWebhook, type YeverOrder, type YeverCart } from "../commerce_yever/yever_payload";
import { applyOrderSnapshot, applyVerification, type OrderDoc } from "../commerce_yever/yever_state";
import { classifyRecovery } from "../commerce_yever/attribution";
import { computeFunilYever, origemRecuperacao, type CartDoc } from "../commerce_yever/funil_recuperacao";
import { conciliar, type ArmazemPedidos } from "../commerce_yever/conciliacao_diaria";
import { API_TOKEN_FAKE } from "./fixtures/yever_fixtures";

const T0 = Date.parse("2026-12-05T12:00:00-03:00");
const order = (over: Record<string, unknown>): YeverOrder => { const p = parseWebhook(orderPayload(over)); if (!p.ok || p.kind !== "order") throw new Error("fixture"); return p.order; };
const cart = (over: Record<string, unknown>): YeverCart => { const p = parseWebhook(cartPayload(over)); if (!p.ok || p.kind !== "cart") throw new Error("fixture " + JSON.stringify(p)); return p.cart; };
const confirmar = (d: OrderDoc, o: YeverOrder) => applyVerification(d, { available: true, order: o }, T0 + 3600e3);
const semAttr = { nivel: "nao_atribuida" as const, mecanismo: null, atendimentoId: null, taggedItemsCents: 0, itensComMarca: 0, janelaDias: 7, motivo: "" };
const P = { deMs: Date.parse("2026-12-01T00:00:00-03:00"), ateMs: Date.parse("2026-12-10T23:59:59-03:00") };

describe("mesmo pedido, eventos diferentes → UMA venda", () => {
  test("Pix: order_created → order_paid + order_updated (event_ids distintos, mesmo snapshot pago)", () => {
    const criado = order({ reference: "1000000001", status: "pending_payment", payment_method: "pix", created_at: "2026-12-05 10:00:00", updated_at: "2026-12-05 10:00:00" });
    const pago = order({ reference: "1000000001", status: "paid", payment_method: "pix", created_at: "2026-12-05 10:00:00", updated_at: "2026-12-05 10:20:00" });
    let d = applyOrderSnapshot(null, criado, "order_created", T0);
    d = applyOrderSnapshot(d, pago, "order_paid", T0 + 1);
    d = applyOrderSnapshot(d, pago, "order_updated", T0 + 2);
    d = confirmar(d, pago);
    const f = computeFunilYever([d, d, { ...d }], [], P); // mesmo pedido repetido na fonte
    expect(f.pedidos.criados).toBe(1);
    expect(f.pedidos.pagamentoConfirmado.quantidade).toBe(1);
    expect(f.pedidos.pagamentoConfirmado.receitaBrutaCents).toBe(d.amounts.totalCents);
    expect(d.eventTypes.sort()).toEqual(["api_check", "order_created", "order_paid", "order_updated"]);
  });
  test("cartão aprovado direto: order_created + order_paid chegando FORA de ordem → uma venda", () => {
    const pago = order({ reference: "1000000002", status: "paid", payment_method: "credit_card", created_at: "2026-12-06 09:00:00", updated_at: "2026-12-06 09:00:00" });
    let d = applyOrderSnapshot(null, pago, "order_paid", T0);
    d = applyOrderSnapshot(d, pago, "order_created", T0 + 1);
    d = confirmar(d, pago);
    expect(computeFunilYever([d], [], P).pedidos.pagamentoConfirmado.quantidade).toBe(1);
  });
});

describe("estágios distintos", () => {
  const pend = applyOrderSnapshot(null, order({ reference: "1000000010", status: "pending_payment", payment_method: "billet", cart_reference: null, created_at: "2026-12-07 10:00:00" }), "order_created", T0);
  const alegado = applyOrderSnapshot(null, order({ reference: "1000000011", status: "paid", cart_reference: null, created_at: "2026-12-07 11:00:00" }), "order_paid", T0); // sem confirmação da API
  const reemb0 = order({ reference: "1000000012", status: "refunded", cart_reference: null, created_at: "2026-12-07 12:00:00", updated_at: "2026-12-08 12:00:00" });
  const reemb = confirmar(applyOrderSnapshot(null, reemb0, "order_updated", T0), reemb0);
  const cb0 = order({ reference: "1000000013", status: "charged_back", cart_reference: null, created_at: "2026-12-07 13:00:00", updated_at: "2026-12-09 12:00:00" });
  const cb = confirmar(applyOrderSnapshot(null, cb0, "order_updated", T0), cb0);
  const f = computeFunilYever([pend, alegado, reemb, cb], [], P);
  test("pedido pendente (boleto) e 'pago' só alegado pelo webhook NÃO são receita", () => {
    expect(f.pedidos.pendentes.quantidade).toBe(2); expect(f.pedidos.pendentes.pagoSoAlegado).toBe(1);
    expect(f.pedidos.pendentes.porMetodo.billet).toBe(1);
  });
  test("reembolso e chargeback: confirmados, mas receita líquida 0", () => {
    expect(f.pedidos.pagamentoConfirmado.quantidade).toBe(2);
    expect(f.pedidos.pagamentoConfirmado.receitaLiquidaCents).toBe(0);
    expect(f.pedidos.estornados).toMatchObject({ quantidade: 2, reembolsos: 1, chargebacks: 1 });
  });
});

describe("cart_reference: abandono → pedido posterior", () => {
  const ref = "41413750-c68f-46f0-ae42-a8f3ad9e0001";
  const c = cart({ reference: ref, last_step: "payment", abandoned_at: "2026-12-05 10:00:00", order_status: null });
  const cDoc: CartDoc = { reference: c.reference, lastStep: c.lastStep, totalCents: c.totalCents, abandonedAtMs: c.abandonedAtMs };
  const depois0 = order({ reference: "1000000020", status: "paid", cart_reference: ref, created_at: "2026-12-05 12:00:00", updated_at: "2026-12-05 12:00:00" });
  const depois = confirmar(applyOrderSnapshot(null, depois0, "order_paid", T0), depois0);
  test("pedido pago DEPOIS do abandono → recuperado (origem nativa/espontânea sem atribuição da ValerIA)", () => {
    expect(classifyRecovery(depois, { reference: ref, abandonedAtMs: c.abandonedAtMs }, null, semAttr)).toEqual({ tipo: "nativa_ou_espontanea", cartReference: ref });
    const f = computeFunilYever([depois], [cDoc], P);
    expect(f.abandono).toMatchObject({ carrinhosAbandonados: 1, recuperados: { quantidade: 1, semOrigemConfirmada: 1, valeriaComprovada: 0, minutosMedianaAteCompra: 120 }, emAberto: { quantidade: 0 }, taxaRecuperacaoPct: 100 });
    expect(f.abandono.porEtapa).toEqual({ payment: 1 });
  });
  test("pedido ANTERIOR ao abandono não conta como recuperação", () => {
    const antes0 = order({ reference: "1000000021", status: "paid", cart_reference: ref, created_at: "2026-12-05 08:00:00", updated_at: "2026-12-05 08:00:00" });
    const antes = confirmar(applyOrderSnapshot(null, antes0, "order_paid", T0), antes0);
    expect(classifyRecovery(antes, { reference: ref, abandonedAtMs: c.abandonedAtMs }, null, semAttr)).toBeNull();
    const f = computeFunilYever([antes], [cDoc], P).abandono;
    expect(f.recuperados.quantidade).toBe(0); expect(f.pagamentoTardio.quantidade).toBe(1); expect(f.emAberto.quantidade).toBe(0);
  });
  test("sem pedido: carrinho segue em aberto com valor em risco; cartão recusado é etapa própria", () => {
    const r = cart({ reference: "41413750-c68f-46f0-ae42-a8f3ad9e0002", last_step: "card_refused", abandoned_at: "2026-12-06 10:00:00" });
    const f = computeFunilYever([], [cDoc, { reference: r.reference, lastStep: r.lastStep, totalCents: r.totalCents, abandonedAtMs: r.abandonedAtMs }], P);
    expect(f.abandono.emAberto.quantidade).toBe(2); expect(f.abandono.porEtapa.card_refused).toBe(1);
    expect(f.abandono.emAberto.valorEmRiscoCents).toBeGreaterThan(0);
  });
  test("pedido sem cart_reference (nulo, documentado) nunca é ligado a carrinho", () => {
    const s0 = order({ reference: "1000000022", status: "paid", cart_reference: null, created_at: "2026-12-05 12:00:00" });
    const s = confirmar(applyOrderSnapshot(null, s0, "order_paid", T0), s0);
    expect(computeFunilYever([s], [cDoc], P).abandono.recuperados.quantidade).toBe(0);
  });
});

describe("origem da recuperação (determinística)", () => {
  const ref = "41413750-c68f-46f0-ae42-a8f3ad9e0003";
  const c: CartDoc = { reference: ref, lastStep: "payment", totalCents: 10000, abandonedAtMs: Date.parse("2026-12-05T10:00:00-03:00") };
  const mk = (utms: Record<string, unknown>) => { const o0 = order({ reference: "1000000030", status: "paid", cart_reference: ref, created_at: "2026-12-05 12:00:00", utms }); return confirmar(applyOrderSnapshot(null, o0, "order_paid", T0), o0); };
  const regras = [{ campo: "source" as const, valor: "yever-recuperacao", canal: "e-mail de recuperação da Yever" }];
  test("ValerIA só com recuperação comprovada (atribuição confirmada gravada no carrinho)", () => expect(origemRecuperacao(mk({}), { ...c, recuperado: { tipo: "valeria" } }, regras).origem).toBe("valeria_comprovada"));
  test("outro canal só com regra explícita de UTM configurada", () => expect(origemRecuperacao(mk({ source: "yever-recuperacao" }), c, regras)).toEqual({ origem: "outro_canal_comprovado", canal: "e-mail de recuperação da Yever" }));
  test("sem regra/sem marca → sem origem confirmada (nunca por probabilidade)", () => {
    expect(origemRecuperacao(mk({ source: "instagram" }), c, regras).origem).toBe("sem_origem_confirmada");
    expect(origemRecuperacao(mk({ source: "yever-recuperacao" }), c, []).origem).toBe("sem_origem_confirmada");
  });
});

describe("conciliação diária pela API (fetch simulado)", () => {
  const mem = (): ArmazemPedidos & { m: Map<string, OrderDoc> } => { const m = new Map<string, OrderDoc>(); return { m, carregar: async (r) => m.get(r) ?? null, salvar: async (d) => { m.set(d.reference, d); } }; };
  const raw = (ref: string, status: string) => { const p = orderPayload({ reference: ref, status, created_at: "2026-12-09 10:00:00", updated_at: "2026-12-10 09:00:00" }); delete p.token; delete p.event_type; delete p.event_id; return p; };
  const paginas = (pgs: unknown[][]) => { const urls: string[] = []; return { urls, f: async (u: string) => { urls.push(u); const page = Number(new URL(u).searchParams.get("page")); return { status: 200, json: async () => ({ orders: pgs[page - 1], paginate: { current: page, last: pgs.length, total: 0, per_page: 500 } }) }; } }; };
  test("pagina, confirma pela API e nunca duplica (reexecução = sem mudança)", async () => {
    const a = mem(); const { urls, f } = paginas([[raw("2000000001", "paid"), raw("2000000002", "pending_payment")], [raw("2000000003", "refunded")]]);
    const r1 = await conciliar({ agora: T0, token: API_TOKEN_FAKE, armazem: a, fetchImpl: f as never, de: "2026-12-09", ate: "2026-12-10" });
    expect(r1).toMatchObject({ disponivel: true, recebidos: 3, novos: 3, paginas: 2 });
    expect(urls[0]).toMatch(/order\/list\?updated_at_inicial=2026-12-09&updated_at_final=2026-12-10&per_page=500&page=1/);
    expect(a.m.size).toBe(3); expect(a.m.get("2000000001")!.verification.state).toBe("confirmado");
    const r2 = await conciliar({ agora: T0, token: API_TOKEN_FAKE, armazem: a, fetchImpl: paginas([[raw("2000000001", "paid"), raw("2000000002", "pending_payment")], [raw("2000000003", "refunded")]]).f as never, de: "2026-12-09", ate: "2026-12-10" });
    expect(r2).toMatchObject({ novos: 0, semMudanca: 3 }); expect(a.m.size).toBe(3);
  });
  test("evento perdido corrigido: pendente → pago pela conciliação", async () => {
    const a = mem(); const p0 = order({ reference: "2000000004", status: "pending_payment", updated_at: "2026-12-09 10:00:00" }); await a.salvar(applyOrderSnapshot(null, p0, "order_created", T0));
    const r = await conciliar({ agora: T0, token: API_TOKEN_FAKE, armazem: a, fetchImpl: paginas([[raw("2000000004", "paid")]]).f as never, de: "2026-12-09", ate: "2026-12-10" });
    expect(r).toMatchObject({ atualizados: 1, mudancasDeStatus: 1 }); expect(a.m.get("2000000004")!.everPaid).toBe(true);
  });
  test("sem credencial / 401 / período inválido → nada é gravado", async () => {
    const a = mem();
    expect((await conciliar({ agora: T0, token: null, armazem: a })).motivo).toBe("sem_credencial_api");
    expect((await conciliar({ agora: T0, token: API_TOKEN_FAKE, armazem: a, fetchImpl: (async () => ({ status: 401, json: async () => ({}) })) as never, de: "2026-12-09", ate: "2026-12-10" })).motivo).toBe("api_recusou_401");
    expect((await conciliar({ agora: T0, token: API_TOKEN_FAKE, armazem: a, de: "2026-12-10", ate: "2026-12-01" })).motivo).toBe("periodo_invalido");
    expect(a.m.size).toBe(0);
  });
});
