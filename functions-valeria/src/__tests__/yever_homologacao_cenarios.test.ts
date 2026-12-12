/**
 * Homologação da Yever com API/webhook SIMULADOS (Fase 5, passos 5.5/5.6).
 * Exercita o handler REAL (`handleYeverWebhook`) com Firestore em memória e `fetch` falso:
 * nenhuma rede, nenhum Firestore real, nenhuma credencial real, só dados sintéticos.
 */
import { FakeStore, makeFakeAdmin, FieldValueFake } from "./fixtures/fake_firestore";

const mockStore = new FakeStore();
jest.mock("firebase-admin", () => {
  const f = require("./fixtures/fake_firestore");
  return { firestore: () => f.makeFakeAdmin(mockStore).firestore() };
});
jest.mock("firebase-admin/firestore", () => ({ FieldValue: require("./fixtures/fake_firestore").FieldValueFake }));

import { handleYeverWebhook, ORDERS_COL, CARTS_COL, LEDGER_COL, FAILURES_COL, type YeverDeps } from "../commerce_yever/yever_webhook_http";
import { netPaidCents, type OrderDoc } from "../commerce_yever/yever_state";
import { pedidosParaEfetividade } from "../commerce_yever/venda_confirmada";
import { orderPayload, cartPayload, TOKEN_OK, TOKEN_BAD, API_TOKEN_FAKE, uuid } from "./fixtures/yever_fixtures";

void makeFakeAdmin; void FieldValueFake;

const T0 = Date.parse("2026-12-10T13:00:00Z"); // 10:00 BRT = created_at dos pedidos sintéticos
const REF = "5550000001";
const TAG = "vlr_0123456789abcdef";
const FLAGS_ALL = { yeverEvents: true, paymentReconciliation: true, attributionItem: true, abandonmentDetection: true, metricsExtended: true };

type ApiMode = { kind: "ok"; orders: Record<string, unknown>[] } | { kind: "status"; status: number };
let api: ApiMode;
let clock: number;
const fetchCalls: string[] = [];
const fakeFetch: YeverDeps["fetchImpl"] = async (url) => {
  fetchCalls.push(url);
  if (api.kind === "status") return { status: api.status, json: async () => ({}) };
  return { status: 200, json: async () => ({ orders: api.orders }) };
};
const deps = (over: Partial<YeverDeps> = {}): YeverDeps => ({ now: () => clock, webhookToken: () => TOKEN_OK, apiToken: () => API_TOKEN_FAKE, apiBaseUrl: () => undefined, fetchImpl: fakeFetch, ...over });

function mkRes() {
  const r: { code: number; body: unknown } = { code: 0, body: undefined };
  const res = { set: () => res, status: (c: number) => { r.code = c; return res; }, json: (b: unknown) => { r.body = b; return res; }, send: (b: unknown) => { r.body = b; return res; } };
  return { res, r };
}
async function post(body: unknown, d: YeverDeps = deps(), headers: Record<string, string> = { "content-type": "application/json" }) {
  const { res, r } = mkRes();
  await handleYeverWebhook({ method: "POST", headers, body, ip: "203.0.113.9" } as never, res as never, d);
  return r;
}
const line = (props?: Record<string, unknown>) => [{ product_id: 1, variant_id: 2, quantity: 1, price: 100.0, is_order_bump: 0, ...(props ? { properties: props } : {}) }];
const ord = (over: Record<string, unknown> = {}) => orderPayload({ reference: REF, products: line(), price_total: 100, price_client_final: 100, price_subtotal: 100, price_initial: 100, price_shipment: 0, price_payment_discount: 0, ...over });
const stored = () => mockStore.get(ORDERS_COL, `yv_${REF}`) as unknown as OrderDoc & { attribution?: { nivel: string; mecanismo: string | null; atendimentoId: string | null; taggedItemsCents: number } } | undefined;
const setFlags = (flags: Record<string, boolean>) => mockStore.seed("erp_vr", "valeria_yever_config", { flags });
const ledger = () => mockStore.list(LEDGER_COL);

beforeEach(() => {
  mockStore.reset();
  setFlags(FLAGS_ALL);
  api = { kind: "ok", orders: [] };
  clock = T0 + 60_000;
  fetchCalls.length = 0;
});

describe("segurança e flags (handler real)", () => {
  test("flags desligadas (ou documento ausente): 204 e NADA é gravado", async () => {
    mockStore.reset();
    expect((await post(ord())).code).toBe(204);
    setFlags({ yeverEvents: false });
    expect((await post(ord())).code).toBe(204);
    expect(mockStore.list(ORDERS_COL)).toHaveLength(0);
    expect(ledger()).toHaveLength(0);
  });
  test("token inválido → 401, nada processado; método/Content-Type errados recusados", async () => {
    expect((await post({ ...ord(), token: TOKEN_BAD })).code).toBe(401);
    expect(stored()).toBeUndefined();
    expect(mockStore.list(FAILURES_COL).some((f) => f.data.code === "TOKEN_INVALIDO")).toBe(true);
    expect((await post(ord(), deps(), { "content-type": "text/plain" })).code).toBe(415);
    const { res, r } = mkRes();
    await handleYeverWebhook({ method: "GET", headers: {} } as never, res as never, deps());
    expect(r.code).toBe(405);
  });
  test("nenhum dado pessoal nem token é persistido em nenhuma coleção", async () => {
    api = { kind: "ok", orders: [ord({ status: "paid" })] };
    await post(ord({ status: "paid", event_type: "order_paid" }));
    const all = JSON.stringify([...mockStore.docs.entries()]);
    for (const pii of ["ficticio@example.invalid", "00000000000", "+5511900000000", "Rua Ficticia", "Cliente Ficticio", TOKEN_OK, API_TOKEN_FAKE]) expect(all).not.toContain(pii);
  });
});

describe("eventos duplicados e fora de ordem", () => {
  test("mesmo event_id reenviado: 200 duplicado, uma única consulta à API, estado inalterado", async () => {
    const body = ord({ status: "paid", event_type: "order_paid" });
    api = { kind: "ok", orders: [ord({ status: "paid" })] };
    expect((await post(body)).body).toEqual({ ok: true });
    const antes = JSON.stringify(stored());
    const r2 = await post(body);
    expect(r2.body).toEqual({ ok: true, duplicate: true });
    expect(fetchCalls).toHaveLength(1);
    expect(JSON.stringify(stored())).toBe(antes);
    expect(ledger()).toHaveLength(1);
  });
  test("event_id diferente com o mesmo conteúdo (reenvio da própria Yever): sem duplicar pedido nem receita", async () => {
    api = { kind: "ok", orders: [ord({ status: "paid" })] };
    await post(ord({ status: "paid", event_type: "order_paid" }));
    await post(ord({ status: "paid", event_type: "order_paid" })); // novo event_id (fixture gera outro)
    expect(mockStore.list(ORDERS_COL)).toHaveLength(1);
    expect(netPaidCents(stored() as OrderDoc)).toBe(10000);
  });
  test("pago chega DEPOIS do reembolso: o estado mais novo prevalece, sem receita", async () => {
    const reemb = ord({ status: "refunded", updated_at: "2026-12-11 09:00:00", event_type: "order_updated" });
    api = { kind: "ok", orders: [ord({ status: "refunded", updated_at: "2026-12-11 09:00:00" })] };
    await post(reemb);
    api = { kind: "ok", orders: [ord({ status: "refunded", updated_at: "2026-12-11 09:00:00" })] };
    await post(ord({ status: "paid", updated_at: "2026-12-10 10:05:00", event_type: "order_paid" })); // atrasado
    const d = stored() as OrderDoc;
    expect(d.status).toBe("refunded");
    expect(d.situacao).toBe("reembolso_integral");
    expect(netPaidCents(d)).toBe(0);
  });
  test("criado depois de pago (ordem trocada): não rebaixa o estado", async () => {
    api = { kind: "ok", orders: [ord({ status: "paid", updated_at: "2026-12-10 10:05:00" })] };
    await post(ord({ status: "paid", updated_at: "2026-12-10 10:05:00", event_type: "order_paid" }));
    await post(ord({ status: "pending_payment", updated_at: "2026-12-10 10:00:00", event_type: "order_created" }));
    const d = stored() as OrderDoc;
    expect(d.status).toBe("paid");
    expect(netPaidCents(d)).toBe(10000);
  });
});

describe("confirmação do pagamento pela API simulada", () => {
  test("webhook diz pago, API diz pendente → vale a API; sem receita", async () => {
    api = { kind: "ok", orders: [ord({ status: "pending_payment" })] };
    expect((await post(ord({ status: "paid", event_type: "order_paid" }))).code).toBe(200);
    const d = stored() as OrderDoc;
    expect(d.everPaidClaimed).toBe(true);
    expect(d.everPaid).toBe(false);
    expect(d.status).toBe("pending_payment");
    expect(netPaidCents(d)).toBe(0);
  });
  test("API recusa a credencial (401) → pendente de verificação (indisponível), sem receita, webhook responde 200", async () => {
    api = { kind: "status", status: 401 };
    expect((await post(ord({ status: "paid", event_type: "order_paid" }))).code).toBe(200);
    const d = stored() as OrderDoc;
    expect(d.verification.state).toBe("indisponivel");
    expect(d.situacao).toBe("pagamento_informado_nao_verificado");
    expect(netPaidCents(d)).toBe(0);
  });
  test("sem credencial configurada → nenhuma chamada à API e pendente de verificação", async () => {
    await post(ord({ status: "paid", event_type: "order_paid" }), deps({ apiToken: () => undefined }));
    expect(fetchCalls).toHaveLength(0);
    expect((stored() as OrderDoc).verification.state).toBe("indisponivel");
  });
  test("API instável (503): webhook responde 503 (a Yever reenvia) e o MESMO event_id é reprocessado até confirmar", async () => {
    const body = ord({ status: "paid", event_type: "order_paid" });
    api = { kind: "status", status: 503 };
    expect((await post(body)).code).toBe(503);
    expect(ledger()[0].data.state).toBe("erro_retentavel");
    expect(netPaidCents(stored() as OrderDoc)).toBe(0);
    api = { kind: "ok", orders: [ord({ status: "paid" })] };
    expect((await post(body)).code).toBe(200);
    expect(ledger()[0].data).toMatchObject({ state: "processado", attempts: 2 });
    expect(netPaidCents(stored() as OrderDoc)).toBe(10000);
  });
  test("pedido ausente na API → divergente, nunca receita", async () => {
    api = { kind: "ok", orders: [] };
    await post(ord({ status: "paid", event_type: "order_paid" }));
    expect((stored() as OrderDoc).verification.state).toBe("divergente");
    expect(netPaidCents(stored() as OrderDoc)).toBe(0);
  });
  test("pagamento confirmado: Pix pendente → pago, receita líquida só depois da API", async () => {
    api = { kind: "ok", orders: [ord()] };
    await post(ord({ event_type: "order_created" }));
    expect((stored() as OrderDoc).situacao).toBe("pagamento_pendente");
    expect(netPaidCents(stored() as OrderDoc)).toBe(0);
    api = { kind: "ok", orders: [ord({ status: "paid", updated_at: "2026-12-10 11:00:00" })] };
    await post(ord({ status: "paid", updated_at: "2026-12-10 11:00:00", event_type: "order_paid" }));
    expect((stored() as OrderDoc).situacao).toBe("pagamento_confirmado");
    expect(netPaidCents(stored() as OrderDoc)).toBe(10000);
  });
});

describe("cancelamento, reembolso e chargeback", () => {
  const upd = (status: string, at: string) => ord({ status, updated_at: at });
  test("cancelado ANTES do pagamento: pedido cancelado, nunca pago, sem receita", async () => {
    api = { kind: "ok", orders: [upd("canceled", "2026-12-10 12:00:00")] };
    await post({ ...upd("canceled", "2026-12-10 12:00:00"), event_type: "order_updated" });
    const d = stored() as OrderDoc;
    expect(d.situacao).toBe("pedido_cancelado");
    expect(d.everPaid).toBe(false);
    expect(netPaidCents(d)).toBe(0);
  });
  test("cancelado DEPOIS do pagamento: estorno total, receita líquida zero, histórico de pagamento preservado", async () => {
    api = { kind: "ok", orders: [upd("paid", "2026-12-10 10:30:00")] };
    await post({ ...upd("paid", "2026-12-10 10:30:00"), event_type: "order_paid" });
    expect(netPaidCents(stored() as OrderDoc)).toBe(10000);
    api = { kind: "ok", orders: [upd("canceled", "2026-12-10 15:00:00")] };
    await post({ ...upd("canceled", "2026-12-10 15:00:00"), event_type: "order_updated" });
    const d = stored() as OrderDoc;
    expect(d.everPaid).toBe(true);
    expect(d.situacao).toBe("reembolso_integral");
    expect(netPaidCents(d)).toBe(0);
  });
  test("reembolso e depois chargeback (cada um confirmado na API) zeram a receita", async () => {
    api = { kind: "ok", orders: [upd("paid", "2026-12-10 10:30:00")] };
    await post({ ...upd("paid", "2026-12-10 10:30:00"), event_type: "order_paid" });
    api = { kind: "ok", orders: [upd("refunded", "2026-12-11 10:00:00")] };
    await post({ ...upd("refunded", "2026-12-11 10:00:00"), event_type: "order_updated" });
    expect(stored()).toMatchObject({ situacao: "reembolso_integral", refundedCents: 10000 });
    api = { kind: "ok", orders: [upd("charged_back", "2026-12-12 10:00:00")] };
    await post({ ...upd("charged_back", "2026-12-12 10:00:00"), event_type: "order_updated" });
    expect(stored()).toMatchObject({ situacao: "chargeback", chargebackCents: 10000 });
    expect(netPaidCents(stored() as OrderDoc)).toBe(0);
  });
  test("reembolso informado pelo webhook mas API ainda diz 'pago': o estado confirmado é o da API", async () => {
    api = { kind: "ok", orders: [upd("paid", "2026-12-10 10:30:00")] };
    await post({ ...upd("paid", "2026-12-10 10:30:00"), event_type: "order_paid" });
    api = { kind: "ok", orders: [upd("paid", "2026-12-10 10:30:00")] };
    await post({ ...upd("refunded", "2026-12-11 10:00:00"), event_type: "order_updated" });
    expect((stored() as OrderDoc).status).toBe("paid");
    expect(netPaidCents(stored() as OrderDoc)).toBe(10000);
  });
});

describe("carrinho abandonado", () => {
  const CART = "41413750-c68f-46f0-ae42-a8f3ad9e4859";
  test("evento registrado sem dados pessoais; flag de abandono desligada ignora", async () => {
    expect((await post(cartPayload({ last_step: "payment" }))).code).toBe(200);
    const c = mockStore.get(CARTS_COL, `yv_${CART}`) as Record<string, unknown>;
    expect(c).toMatchObject({ reference: CART, lastStep: "payment" });
    expect(JSON.stringify(c)).not.toContain("ficticio@example.invalid");
    mockStore.reset(); setFlags({ ...FLAGS_ALL, abandonmentDetection: false });
    await post(cartPayload({ last_step: "payment" }));
    expect(mockStore.list(CARTS_COL)).toHaveLength(0);
  });
  test("cartão recusado fica marcado e a marca não some em evento posterior", async () => {
    await post(cartPayload({ last_step: "card_refused" }));
    await post(cartPayload({ last_step: "payment" }));
    expect(mockStore.get(CARTS_COL, `yv_${CART}`)).toMatchObject({ cardRefused: true });
  });
  test("compra depois do abandono sem ação rastreável da ValerIA = nativa/espontânea (não creditada à ValerIA)", async () => {
    await post(cartPayload({ last_step: "payment" }));
    api = { kind: "ok", orders: [ord({ status: "paid" })] };
    await post(ord({ status: "paid", event_type: "order_paid" }));
    expect(stored()).toMatchObject({ recovered: { tipo: "nativa_ou_espontanea" } });
    expect(mockStore.get(CARTS_COL, `yv_${CART}`)).toMatchObject({ recuperado: { tipo: "nativa_ou_espontanea" } });
  });
  test("abandono que chega DEPOIS do pedido pago também é ligado ao pedido", async () => {
    api = { kind: "ok", orders: [ord({ status: "paid" })] };
    await post(ord({ status: "paid", event_type: "order_paid" }));
    await post(cartPayload({ last_step: "payment" }));
    expect(mockStore.get(CARTS_COL, `yv_${CART}`)).toMatchObject({ recuperado: { tipo: "nativa_ou_espontanea" } });
  });
});

describe("vínculo entre conversa do chat e pedido (atribuição pelo handler)", () => {
  const seedChat = (isTeste = false, minAntes = 60) => {
    mockStore.seed("atendimentos", "web_vitre_a", { webSessionHash: "0123456789abcdef" + "f".repeat(48), isTeste, webMetrics: {} });
    mockStore.seed("valeria_web_events", "ev1", { atendimentoId: "web_vitre_a", type: "cart_add", isTeste, createdAt: T0 - minAntes * 60_000 });
  };
  const pago = (props: Record<string, unknown> | undefined, over: Record<string, unknown> = {}) => ord({ status: "paid", products: line(props), ...over });
  test("marca _valeria preservada + conversa real + interação na janela → atribuição CONFIRMADA e evento de pedido assistido", async () => {
    seedChat();
    api = { kind: "ok", orders: [pago({ _valeria: TAG })] };
    await post({ ...pago({ _valeria: TAG }), event_type: "order_paid" });
    expect(stored()?.attribution).toMatchObject({ nivel: "confirmada", mecanismo: "item_tag", atendimentoId: "web_vitre_a", taggedItemsCents: 10000 });
    expect(mockStore.get("valeria_web_events", `c_yv_${REF}`)).toMatchObject({ type: "assisted_order", orderTotalCents: 10000 });
    expect((mockStore.get("atendimentos", "web_vitre_a") as { webMetrics: Record<string, number> }).webMetrics.assistedOrders).toBe(1);
  });
  test("reprocessar o mesmo pedido não duplica o pedido assistido (dedupe)", async () => {
    seedChat();
    api = { kind: "ok", orders: [pago({ _valeria: TAG })] };
    await post({ ...pago({ _valeria: TAG }), event_type: "order_paid" });
    await post({ ...pago({ _valeria: TAG }), event_type: "order_updated" });
    expect(mockStore.list("valeria_web_events").filter((e) => e.data.type === "assisted_order")).toHaveLength(1);
    expect((mockStore.get("atendimentos", "web_vitre_a") as { webMetrics: Record<string, number> }).webMetrics.assistedOrders).toBe(1);
  });
  test("a Yever NÃO devolve a marca (propriedade perdida no checkout) → não atribuída; nada de pedido assistido", async () => {
    seedChat();
    api = { kind: "ok", orders: [pago(undefined)] };
    await post({ ...pago(undefined), event_type: "order_paid" });
    expect(stored()?.attribution).toMatchObject({ nivel: "nao_atribuida", mecanismo: null });
    expect(mockStore.list("valeria_web_events").some((e) => e.data.type === "assisted_order")).toBe(false);
  });
  test("conversa de teste nunca atribui", async () => {
    seedChat(true);
    api = { kind: "ok", orders: [pago({ _valeria: TAG })] };
    await post({ ...pago({ _valeria: TAG }), event_type: "order_paid" });
    expect(stored()?.attribution?.nivel).toBe("nao_atribuida");
  });
  test("interação fora da janela de 7 dias → não atribuída", async () => {
    seedChat(false, 8 * 24 * 60);
    api = { kind: "ok", orders: [pago({ _valeria: TAG })] };
    await post({ ...pago({ _valeria: TAG }), event_type: "order_paid" });
    expect(stored()?.attribution?.nivel).toBe("nao_atribuida");
  });
  test("API não confirma o pagamento → nem tenta atribuir", async () => {
    seedChat();
    api = { kind: "ok", orders: [pago({ _valeria: TAG }, { status: "pending_payment" })] };
    await post({ ...pago({ _valeria: TAG }), event_type: "order_paid" });
    expect(stored()?.attribution).toBeUndefined();
  });
  test("ciclo completo: criado → pago → atribuído → reembolsado: entra no painel como vínculo verificado e sai do líquido", async () => {
    seedChat();
    api = { kind: "ok", orders: [pago({ _valeria: TAG }, { status: "pending_payment" })] };
    await post({ ...pago({ _valeria: TAG }, { status: "pending_payment" }), event_type: "order_created" });
    expect(pedidosParaEfetividade([stored() as OrderDoc])[0]).toMatchObject({ pagoConfirmado: false, vinculo: null, totalCents: 0 });
    api = { kind: "ok", orders: [pago({ _valeria: TAG }, { updated_at: "2026-12-10 11:00:00" })] };
    await post({ ...pago({ _valeria: TAG }, { updated_at: "2026-12-10 11:00:00" }), event_type: "order_paid" });
    expect(pedidosParaEfetividade([stored() as OrderDoc])[0]).toMatchObject({ pagoConfirmado: true, vinculo: "verificado", atendimentoId: "web_vitre_a", totalCents: 10000 });
    api = { kind: "ok", orders: [pago({ _valeria: TAG }, { status: "refunded", updated_at: "2026-12-11 11:00:00" })] };
    await post({ ...pago({ _valeria: TAG }, { status: "refunded", updated_at: "2026-12-11 11:00:00" }), event_type: "order_updated" });
    expect(pedidosParaEfetividade([stored() as OrderDoc])[0].totalCents).toBe(0);
  });
});

void uuid;
