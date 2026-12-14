/**
 * ENSAIO REPRODUTÍVEL da Yever (Fase 5b) — ponta a ponta, 100% sintético.
 *
 * Roteiro (um único Firestore em memória, a API da Yever é um `fetch` falso, nenhuma rede, nenhuma credencial real):
 *   1) evento chega no webhook REAL (`handleYeverWebhook`) → 2) consulta do pedido na API (simulada) → 3) pagamento
 *   confirmado → 4) atribuição fica DESLIGADA enquanto a marca `_valeria` não for PROVADA no pedido PAGO →
 *   5) prova feita: liga `attributionItem` → pedido pago com a marca vira "confirmada".
 * Afirma: frete fora do faturamento atribuído; "possível" separado de "confirmada"; reembolso abate; conversa de teste fora.
 *
 * Rodar sozinho:  node scripts/vitre_web_chat/yever_ensaio_reproduzivel.js   (relatório legível dos passos)
 * Ou direto:      cd functions-valeria && npx jest src/__tests__/yever_ensaio_reproduzivel.test.ts
 *
 * NÃO existe sandbox da Yever autorizado (ver YEVER_PERGUNTAS_PARA_ENVIO_2026-12-14.md): este ensaio usa fixtures no formato
 * da documentação pública; o comportamento REAL da Yever (propriedades de item, reenvio, ordem) segue sem prova.
 */
import * as crypto from "crypto";
import * as fs from "fs";
import { FakeStore, makeFakeAdmin, FieldValueFake } from "./fixtures/fake_firestore";

const mockStore = new FakeStore();
jest.mock("firebase-admin", () => {
  const f = require("./fixtures/fake_firestore");
  return { firestore: () => f.makeFakeAdmin(mockStore).firestore() };
});
jest.mock("firebase-admin/firestore", () => ({ FieldValue: require("./fixtures/fake_firestore").FieldValueFake }));

import { handleYeverWebhook, ORDERS_COL, type YeverDeps } from "../commerce_yever/yever_webhook_http";
import { netPaidCents, type OrderDoc } from "../commerce_yever/yever_state";
import { pedidosParaEfetividade, camada4Habilitada, valorAtribuivelCents, fretePagoCents, type PedidoProcessado } from "../commerce_yever/venda_confirmada";
import { parseYeverFlags } from "../commerce_yever/yever_flags";
import { computeEfetividade } from "../painel_ecommerce/efetividade_core";
import { orderPayload, TOKEN_OK, API_TOKEN_FAKE } from "./fixtures/yever_fixtures";

void makeFakeAdmin; void FieldValueFake;

// ---------------------------------------------------------------- relatório (para o script legível) ----------------
type Passo = { fase: string; passo: string; resultado: string };
const relatorio: Passo[] = [];
let faseAtual = "";
const nota = (passo: string, resultado: string) => relatorio.push({ fase: faseAtual, passo, resultado });
afterAll(() => {
  const out = process.env.YEVER_ENSAIO_RELATORIO;
  if (out) fs.writeFileSync(out, JSON.stringify(relatorio, null, 2));
});

// ---------------------------------------------------------------- cenário ----------------------------------------
const T0 = Date.parse("2026-12-10T13:00:00Z"); // = created_at "2026-12-10 10:00:00" (Brasília)
const DIA = "2026-12-10";
const TAG_REAL = "vlr_0123456789abcdef";   // sessão de uma conversa REAL
const TAG_TESTE = "vlr_aaaaaaaaaaaaaaaa";  // sessão de uma conversa de TESTE
const GA = "1689632475.1712345678";        // ga_client_id da fixture
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

const FLAGS_ATRIBUICAO_OFF = { yeverEvents: true, paymentReconciliation: true, attributionItem: false, attributionJourney: false, abandonmentDetection: true, metricsExtended: true };
const FLAGS_ATRIBUICAO_ON = { ...FLAGS_ATRIBUICAO_OFF, attributionItem: true };

let apiOrders: Record<string, unknown>[] = [];
let clock = T0 + 60_000;
let apiCalls = 0;
const fakeFetch: YeverDeps["fetchImpl"] = async () => { apiCalls++; return { status: 200, json: async () => ({ orders: apiOrders }) }; };
const deps = (): YeverDeps => ({ now: () => clock, webhookToken: () => TOKEN_OK, apiToken: () => API_TOKEN_FAKE, apiBaseUrl: () => undefined, fetchImpl: fakeFetch });

// Nenhuma chamada de rede real pode acontecer: o `fetch` global falha e é contado.
let realNetworkCalls = 0;
const realFetch = (globalThis as { fetch?: unknown }).fetch;
beforeAll(() => { (globalThis as { fetch?: unknown }).fetch = () => { realNetworkCalls++; throw new Error("rede real proibida no ensaio"); }; });
afterAll(() => { (globalThis as { fetch?: unknown }).fetch = realFetch; });

function mkRes() {
  const r: { code: number; body: unknown } = { code: 0, body: undefined };
  const res = { set: () => res, status: (c: number) => { r.code = c; return res; }, json: (b: unknown) => { r.body = b; return res; }, send: (b: unknown) => { r.body = b; return res; } };
  return { res, r };
}
async function webhook(body: unknown) {
  const { res, r } = mkRes();
  await handleYeverWebhook({ method: "POST", headers: { "content-type": "application/json" }, body, ip: "203.0.113.9" } as never, res as never, deps());
  return r;
}
const setFlags = (flags: Record<string, boolean>) => mockStore.seed("erp_vr", "valeria_yever_config", { flags });

/** Pedido com 2 linhas (A R$100 pode levar a marca; B R$50 sem marca) + frete R$20 ⇒ total R$170. */
function pedido(reference: string, over: { status?: string; tag?: string | null; updated?: string; event?: string; ga?: boolean } = {}) {
  const status = over.status ?? "paid";
  const products = [
    { product_id: 1, variant_id: 2, quantity: 1, price: 100.0, is_order_bump: 0, ...(over.tag ? { properties: { _valeria: over.tag } } : {}) },
    { product_id: 3, variant_id: 4, quantity: 1, price: 50.0, is_order_bump: 0 },
  ];
  const base = orderPayload({
    reference, cart_reference: null, status, products,
    price_initial: 170, price_subtotal: 150, price_shipment: 20, price_shipment_discount: 0, price_payment_discount: 0, price_total: 170, price_client_final: 170,
    created_at: "2026-12-10 10:00:00", updated_at: over.updated ?? "2026-12-10 10:30:00",
    marketing_tracking: over.ga ? { ga_client_id: GA } : {},
  });
  return { api: { ...base }, evento: { ...base, event_type: over.event ?? (status === "paid" ? "order_paid" : "order_updated") } };
}
/** Entrega o evento e deixa a API simulada devolver o mesmo pedido. */
async function receber(p: ReturnType<typeof pedido>, apiDiz: ReturnType<typeof pedido>["api"] = p.api) {
  apiOrders = [apiDiz];
  const { uuid } = require("./fixtures/yever_fixtures");
  return webhook({ ...p.evento, event_id: uuid() });
}
const doc = (ref: string) => mockStore.get(ORDERS_COL, `yv_${ref}`) as unknown as (OrderDoc & { attribution?: { nivel: string; mecanismo: string | null; atendimentoId: string | null; taggedItemsCents: number } }) | undefined;
const assistidos = () => mockStore.list("valeria_web_events").filter((e) => e.data.type === "assisted_order");

/** O que o painel recebe: `null` ("Aguardando integração") enquanto a camada 4 não está habilitada. */
function painel(refs: string[], flags: ReturnType<typeof parseYeverFlags>) {
  const pedidos = camada4Habilitada(flags) ? pedidosParaEfetividade(refs.map((r) => doc(r)).filter(Boolean) as PedidoProcessado[]) : null;
  return computeEfetividade({
    periodo: { de: DIA, ate: DIA },
    atendimentos: [{ id: "web_vitre_a", createdAt: T0 - 7200e3, isTeste: false }, { id: "web_vitre_t", createdAt: T0 - 7200e3, isTeste: true }],
    events: [], traces: [], pedidosConfirmados: pedidos, usdBrl: 6.5,
  }).camadas.vendaConfirmada;
}

/**
 * CRITÉRIO DE PROVA para ligar `attributionItem` (gate documentado em YEVER_PERGUNTAS_PARA_ENVIO_2026-12-14.md):
 * entre pedidos PAGOS e confirmados na API que vieram de conversa real (houve `cart_add`/clique no chat), TODOS devolvem a
 * marca `_valeria` no item. Um só sem marca = a Yever perde a propriedade em algum caminho (ex.: PIX vs cartão) = não liga.
 */
function provaMarcaNoPedidoPago(amostra: OrderDoc[]): { pagosVerificados: number; comMarca: number; pode: boolean } {
  const pagos = amostra.filter((d) => d.everPaid && d.verification.state === "confirmado");
  const comMarca = pagos.filter((d) => d.items.some((i) => i.valeriaTags.length > 0)).length;
  return { pagosVerificados: pagos.length, comMarca, pode: pagos.length > 0 && comMarca === pagos.length };
}

beforeAll(() => {
  mockStore.reset();
  // Conversa REAL (dona de TAG_REAL) com interação na janela de 7 dias, e conversa de TESTE (dona de TAG_TESTE).
  mockStore.seed("atendimentos", "web_vitre_a", { webSessionHash: "0123456789abcdef" + "f".repeat(48), isTeste: false, webMetrics: {} });
  mockStore.seed("atendimentos", "web_vitre_t", { webSessionHash: "aaaaaaaaaaaaaaaa" + "f".repeat(48), isTeste: true, webMetrics: {} });
  mockStore.seed("valeria_web_events", "ev_real", { atendimentoId: "web_vitre_a", type: "cart_add", isTeste: false, createdAt: T0 - 3600e3, gaClientIdHash: sha(GA) });
  mockStore.seed("valeria_web_events", "ev_teste", { atendimentoId: "web_vitre_t", type: "cart_add", isTeste: true, createdAt: T0 - 3600e3 });
  setFlags(FLAGS_ATRIBUICAO_OFF);
});

describe("Ensaio Yever ponta a ponta (sintético)", () => {
  test("0. premissas: nenhum sandbox Yever autorizado, nenhuma credencial real, nenhuma rede real", () => {
    faseAtual = "0. Premissas";
    expect(TOKEN_OK).toMatch(/^[A-Za-z0-9]{64}$/);
    expect(API_TOKEN_FAKE).toContain("fake");
    nota("sandbox Yever autorizado?", "NÃO (nenhuma autorização em docs/config; ver YEVER_HOMOLOGACAO_ISOLADA.md) → só fixtures");
    nota("flags de atribuição no início", "attributionItem=false, attributionJourney=false");
    expect(parseYeverFlags(mockStore.get("erp_vr", "valeria_yever_config")?.flags)).toMatchObject({ attributionItem: false, attributionJourney: false });
  });

  describe("FASE A — atribuição DESLIGADA (estado atual): evento → API → pagamento confirmado, sem atribuir", () => {
    beforeAll(() => { faseAtual = "A. Atribuição DESLIGADA"; });

    test("A1. pedido criado (Pix pendente) entra, mas não é receita", async () => {
      const p = pedido("5550000101", { status: "pending_payment", event: "order_created", updated: "2026-12-10 10:00:00" });
      expect((await receber(p)).code).toBe(200);
      expect(doc("5550000101")).toMatchObject({ situacao: "pagamento_pendente" });
      expect(netPaidCents(doc("5550000101") as OrderDoc)).toBe(0);
      nota("webhook order_created + API (pending_payment)", "situação=pagamento_pendente, receita=0");
    });

    test("A2. pagamento chega; a API confirma; receita líquida passa a existir", async () => {
      const antes = apiCalls;
      expect((await receber(pedido("5550000101", { tag: TAG_REAL }))).code).toBe(200);
      const d = doc("5550000101") as OrderDoc;
      expect(apiCalls).toBeGreaterThan(antes);
      expect(d).toMatchObject({ everPaid: true, situacao: "pagamento_confirmado" });
      expect(d.verification.state).toBe("confirmado");
      expect(netPaidCents(d)).toBe(17000);
      nota("webhook order_paid + API (paid, com _valeria no item)", "everPaid=true, verificação=confirmado, líquido pago R$170,00");
    });

    test("A3. mesmo com a marca no pedido pago, a atribuição NÃO acontece (flags desligadas)", () => {
      const d = doc("5550000101");
      expect(d?.items.some((i) => i.valeriaTags.includes(TAG_REAL))).toBe(true);
      expect(d?.attribution).toBeUndefined();
      expect(assistidos()).toHaveLength(0);
      nota("atribuição gravada?", "NÃO — attribution ausente, nenhum evento assisted_order");
    });

    test("A4. painel recebe null ('Aguardando integração'), nunca zero nem estimativa", () => {
      const f = parseYeverFlags(FLAGS_ATRIBUICAO_OFF);
      expect(camada4Habilitada(f)).toBe(false);
      const vc = painel(["5550000101"], f);
      expect(vc.pedidosConfirmadosVinculados.medido).toBe(false);
      expect(vc.faturamentoAtribuidoCents.medido).toBe(false);
      nota("camada 4 (venda confirmada) no painel", "medido=false (Aguardando integração)");
    });

    test("A5. frete já está separado no estado: R$20 de frete, R$150 de produto", () => {
      const d = doc("5550000101") as OrderDoc;
      expect(fretePagoCents(d)).toBe(2000);
      expect(valorAtribuivelCents(d)).toBe(15000);
      nota("frete", "frete pago R$20,00 excluído → valor atribuível R$150,00 (do total R$170,00)");
    });
  });

  describe("FASE B — prova do identificador antes de ligar", () => {
    beforeAll(() => { faseAtual = "B. Prova do identificador"; });

    test("B1. Yever PERDE a marca em um pedido pago de conversa real → prova reprovada, flag fica desligada", async () => {
      await receber(pedido("5550000102", { tag: null })); // a API devolve o pedido sem properties
      const d = doc("5550000102") as OrderDoc;
      expect(d.everPaid).toBe(true);
      const prova = provaMarcaNoPedidoPago([d]);
      expect(prova).toEqual({ pagosVerificados: 1, comMarca: 0, pode: false });
      expect(doc("5550000102")?.attribution).toBeUndefined();
      nota("pedido pago sem a marca devolvida", "prova reprovada (0/1) → attributionItem permanece false");
    });

    test("B2. mistura (um com marca, um sem) também reprova: precisa de TODOS os pagos de conversa real", () => {
      const prova = provaMarcaNoPedidoPago([doc("5550000101") as OrderDoc, doc("5550000102") as OrderDoc]);
      expect(prova).toMatchObject({ pagosVerificados: 2, comMarca: 1, pode: false });
      nota("amostra mista", "1/2 com marca → reprovada");
    });

    test("B3. amostra só com pedidos que trouxeram a marca (pagos e confirmados) → prova aprovada", async () => {
      await receber(pedido("5550000103", { tag: TAG_REAL }));
      const prova = provaMarcaNoPedidoPago([doc("5550000101") as OrderDoc, doc("5550000103") as OrderDoc]);
      expect(prova).toEqual({ pagosVerificados: 2, comMarca: 2, pode: true });
      expect(doc("5550000103")?.attribution).toBeUndefined(); // provar ≠ ligar: ainda nada atribuído
      nota("2 pedidos pagos reais, ambos com a marca", "prova aprovada (2/2) — ainda NÃO atribui; falta autorização para ligar a flag");
    });
  });

  describe("FASE C — flag ligada (prova feita): o que muda", () => {
    beforeAll(() => { faseAtual = "C. attributionItem LIGADA"; setFlags(FLAGS_ATRIBUICAO_ON); });

    test("C1. reprocessar o pedido já pago (novo evento) agora ATRIBUI: confirmada, só o valor da linha marcada", async () => {
      await receber(pedido("5550000101", { tag: TAG_REAL, event: "order_updated" }));
      expect(doc("5550000101")?.attribution).toMatchObject({ nivel: "confirmada", mecanismo: "item_tag", atendimentoId: "web_vitre_a", taggedItemsCents: 10000 });
      expect(assistidos()).toHaveLength(1);
      nota("pedido 5550000101 reprocessado", "confirmada via item_tag; itens com marca = R$100,00 (linha B de R$50 e frete fora)");
    });

    test("C2. pedido novo que chega com a marca já nasce confirmado (e não duplica o 'pedido assistido')", async () => {
      await receber(pedido("5550000103", { tag: TAG_REAL }));
      expect(doc("5550000103")?.attribution?.nivel).toBe("confirmada");
      await receber(pedido("5550000103", { tag: TAG_REAL, event: "order_updated" }));
      expect(assistidos()).toHaveLength(2);
      nota("pedido 5550000103", "confirmada; reenvio não duplica evento assistido");
    });

    test("C3. pago sem a marca devolvida continua NÃO atribuído (identificador é o único critério)", async () => {
      await receber(pedido("5550000102", { tag: null, event: "order_updated" }));
      expect(doc("5550000102")?.attribution).toMatchObject({ nivel: "nao_atribuida", mecanismo: null });
      nota("pedido 5550000102 (sem marca)", "nao_atribuida");
    });

    test("C4. 'possível' (só cookie de analytics coincide) fica separado da 'confirmada'", async () => {
      await receber(pedido("5550000104", { tag: null, ga: true }));
      expect(doc("5550000104")?.attribution).toMatchObject({ nivel: "possivel", mecanismo: "ga_cookie" });
      nota("pedido 5550000104 (só ga_client_id igual)", "possivel — registrado, nunca contabilizado");
    });

    test("C5. conversa de TESTE nunca atribui, mesmo com marca e interação", async () => {
      await receber(pedido("5550000105", { tag: TAG_TESTE }));
      expect(doc("5550000105")?.attribution).toMatchObject({ nivel: "nao_atribuida" });
      nota("pedido 5550000105 (marca de conversa de teste)", "nao_atribuida");
    });

    test("C6. painel: só 'confirmada' soma; frete excluído; possível contado à parte; teste fora", () => {
      const f = parseYeverFlags(FLAGS_ATRIBUICAO_ON);
      expect(camada4Habilitada(f)).toBe(true);
      const vc = painel(["5550000101", "5550000102", "5550000103", "5550000104", "5550000105"], f);
      expect(vc.pedidosConfirmadosVinculados).toMatchObject({ medido: true, valor: 2, possiveisNaoContabilizados: 1 });
      // 2 pedidos confirmados × (R$170 − frete R$20) = R$300,00 ; possível (R$150) e sem-marca NÃO entram.
      expect(vc.faturamentoAtribuidoCents).toMatchObject({ medido: true, valor: 30000 });
      nota("painel (camada 4)", "2 vinculados, 1 possível à parte, faturamento atribuído R$300,00 (2 × R$150 sem frete)");
    });

    test("C7. reembolso integral confirmado na API abate: o pedido sai do faturamento atribuído", async () => {
      const p = pedido("5550000103", { tag: TAG_REAL, status: "refunded", updated: "2026-12-11 11:00:00", event: "order_updated" });
      await receber(p);
      const d = doc("5550000103") as OrderDoc;
      expect(d).toMatchObject({ situacao: "reembolso_integral", refundedCents: 17000 });
      expect(netPaidCents(d)).toBe(0);
      const vc = painel(["5550000101", "5550000103"], parseYeverFlags(FLAGS_ATRIBUICAO_ON));
      expect(vc.faturamentoAtribuidoCents.valor).toBe(15000);
      nota("reembolso do pedido 5550000103", "líquido R$0; faturamento atribuído cai de R$300,00 para R$150,00");
    });

    test("C8. desligar a flag de novo (rollback) volta o painel para 'Aguardando', sem apagar dados", () => {
      setFlags(FLAGS_ATRIBUICAO_OFF);
      const f = parseYeverFlags(mockStore.get("erp_vr", "valeria_yever_config")?.flags);
      expect(camada4Habilitada(f)).toBe(false);
      expect(painel(["5550000101"], f).faturamentoAtribuidoCents.medido).toBe(false);
      expect(doc("5550000101")?.attribution?.nivel).toBe("confirmada"); // histórico preservado
      nota("rollback attributionItem=false", "painel volta a 'Aguardando integração'; atribuições já gravadas permanecem");
    });
  });

  describe("FASE Z — garantias finais", () => { test("Z. nenhuma rede real foi usada e nenhum dado pessoal/token foi persistido", () => {
    faseAtual = "Z. Garantias";
    expect(realNetworkCalls).toBe(0);
    const tudo = JSON.stringify([...mockStore.docs.entries()]);
    for (const pii of ["ficticio@example.invalid", "00000000000", "+5511900000000", "Cliente Ficticio", TOKEN_OK, API_TOKEN_FAKE]) expect(tudo).not.toContain(pii);
    nota("rede real / PII / tokens", "0 chamadas de rede real; nenhum dado pessoal nem token persistido");
  }); });
});
