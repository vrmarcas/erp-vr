import { parseWebhook } from "../commerce_yever/yever_payload";
import { applyOrderSnapshot, applyVerification, type OrderDoc } from "../commerce_yever/yever_state";
import { attributeOrder } from "../commerce_yever/attribution";
import { pedidosParaEfetividade, camada4Habilitada } from "../commerce_yever/venda_confirmada";
import { NO_YEVER_FLAGS } from "../commerce_yever/yever_flags";
import { computeEfetividade } from "../painel_ecommerce/efetividade_core";
import { orderPayload } from "./fixtures/yever_fixtures";

// Homologação com dados FICTÍCIOS: payloads no formato oficial da Yever → estado → verificação na API (simulada) →
// atribuição → camada 4 da Etapa 5. Nenhuma credencial, chamada externa ou dado real.
const T0 = Date.parse("2026-12-10T13:00:00Z");
const DIA = "2026-12-10";
const tagDe = (n: number) => `vlr_${String(n).padStart(16, "0")}`;
function processar(ref: string, opts: { pago: boolean; apiConfirma: boolean; tag?: string; dono?: { atendimentoId: string; isTeste: boolean }; ga?: boolean; reembolso?: number }) {
  const products = [{ product_id: 1, variant_id: 2, quantity: 1, price: 100.0, is_order_bump: 0, ...(opts.tag ? { properties: { _valeria: opts.tag } } : {}) }];
  const raw = orderPayload({ reference: ref, status: opts.pago ? "paid" : "pending_payment", products, price_total: 100.0, price_client_final: 100.0, price_shipment: 0, created_at: "2026-12-10 10:00:00" });
  const p = parseWebhook(raw);
  if (!p.ok || p.kind !== "order") throw new Error("fixture inválida");
  let d: OrderDoc = applyOrderSnapshot(null, p.order, opts.pago ? "order_paid" : "order_created", T0);
  d = applyVerification(d, { available: true, order: opts.apiConfirma ? p.order : null }, T0 + 1000);
  if (opts.reembolso) d = { ...d, refundedCents: opts.reembolso };
  const owners = opts.tag && opts.dono ? { [opts.tag]: opts.dono } : {};
  const inter = opts.dono ? [{ atendimentoId: opts.dono.atendimentoId, isTeste: opts.dono.isTeste, type: "checkout_click" as const, createdAtMs: T0 - 3600e3, gaClientIdHash: opts.ga ? d.gaClientIdHash : null }] : [];
  const attribution = attributeOrder({ order: d, tagOwners: owners, orderCartTokenHash: null, interacoes: inter, enabled: { item: true, journey: false } });
  return { ...d, attribution };
}

describe("Fase 5 — Yever → venda confirmada (camada 4 da Etapa 5), dados fictícios", () => {
  const atds = [{ id: "a1", createdAt: T0 - 7200e3, isTeste: false }, { id: "a2", createdAt: T0 - 7200e3, isTeste: false }, { id: "t1", createdAt: T0 - 7200e3, isTeste: true }];
  const pedidos = [
    processar("1000000001", { pago: true, apiConfirma: true, tag: tagDe(1), dono: { atendimentoId: "a1", isTeste: false } }), // confirmada
    processar("1000000002", { pago: true, apiConfirma: true, tag: tagDe(2), dono: { atendimentoId: "a2", isTeste: false }, reembolso: 3000 }), // confirmada, líquido 70
    processar("1000000003", { pago: true, apiConfirma: false, tag: tagDe(3), dono: { atendimentoId: "a1", isTeste: false } }), // webhook diz pago, API não confirma
    processar("1000000004", { pago: true, apiConfirma: true, dono: { atendimentoId: "a2", isTeste: false }, ga: true }), // só cookie → possível
    processar("1000000005", { pago: true, apiConfirma: true, tag: tagDe(5), dono: { atendimentoId: "t1", isTeste: true } }), // conversa de teste
    processar("1000000006", { pago: false, apiConfirma: true, tag: tagDe(6), dono: { atendimentoId: "a1", isTeste: false } }), // não pago
  ];

  test("ponte: só pagamento confirmado na API + atribuição confirmada vira vínculo verificado", () => {
    const m = Object.fromEntries(pedidosParaEfetividade(pedidos).map((p) => [p.id, p]));
    expect(m.yv_1000000001).toMatchObject({ pagoConfirmado: true, vinculo: "verificado", atendimentoId: "a1", totalCents: 10000 });
    expect(m.yv_1000000002).toMatchObject({ pagoConfirmado: true, vinculo: "verificado", totalCents: 7000 });
    expect(m.yv_1000000003.pagoConfirmado).toBe(false);
    expect(m.yv_1000000004).toMatchObject({ pagoConfirmado: true, vinculo: "possivel" });
    expect(m.yv_1000000006).toMatchObject({ pagoConfirmado: false, totalCents: 0 });
  });

  test("painel: 2 pedidos vinculados, R$ 170,00 líquidos; possível à parte; teste, não confirmado e não pago fora", () => {
    const ef = computeEfetividade({ periodo: { de: DIA, ate: DIA }, atendimentos: atds, events: [], traces: [], pedidosConfirmados: pedidosParaEfetividade(pedidos), usdBrl: 6.5 });
    expect(ef.camadas.vendaConfirmada.pedidosConfirmadosVinculados).toMatchObject({ medido: true, valor: 2, possiveisNaoContabilizados: 1 });
    expect(ef.camadas.vendaConfirmada.faturamentoAtribuidoCents).toMatchObject({ medido: true, valor: 17000 });
  });

  test("sem integração (null) o painel continua 'Aguardando', nunca zero", () => {
    const ef = computeEfetividade({ periodo: { de: DIA, ate: DIA }, atendimentos: atds, events: [], traces: [], pedidosConfirmados: null });
    expect(ef.camadas.vendaConfirmada.pedidosConfirmadosVinculados.medido).toBe(false);
  });

  test("camada 4 só habilita com eventos + conferência de pagamento + atribuição (tudo desligado hoje)", () => {
    expect(camada4Habilitada(NO_YEVER_FLAGS)).toBe(false);
    expect(camada4Habilitada({ ...NO_YEVER_FLAGS, yeverEvents: true, attributionItem: true })).toBe(false);
    expect(camada4Habilitada({ ...NO_YEVER_FLAGS, yeverEvents: true, paymentReconciliation: true, attributionItem: true })).toBe(true);
  });
});
