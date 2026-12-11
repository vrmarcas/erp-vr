/**
 * Fase 3.1 — webhooks Yever, estados do pedido, verificação pela API, atribuição e reconciliação (testes PUROS).
 * Fixtures sintéticas; nenhuma rede, nenhum dado real, nenhuma chamada à OpenAI.
 */
import { parseWebhook, parseEnvelope, toCents, parseYeverDate } from "../commerce_yever/yever_payload";
import { applyOrderSnapshot, applyVerification, netPaidCents, type OrderDoc } from "../commerce_yever/yever_state";
import { fetchOrderByReference, RetryableApiError, buildAllowedUrl, resolveBaseUrl, ALLOWED_ENDPOINTS, YEVER_API_BASE_DEFAULT, ForbiddenRequestError } from "../commerce_yever/yever_api";
import * as fs from "fs";
import * as path from "path";
import { attributeOrder, classifyRecovery, ATTRIBUTION_WINDOW_DAYS } from "../commerce_yever/attribution";
import { matchShopifyOrder } from "../commerce_yever/shopify_reconcile";
import { tokenMatches, journeyKeyFromOrder } from "../commerce_yever/yever_webhook_http";
import { parseFeatures, NO_FEATURES } from "../web_channel/commerce";
import { parseYeverFlags, NO_YEVER_FLAGS } from "../commerce_yever/yever_flags";
import { orderPayload, cartPayload, TOKEN_OK, TOKEN_BAD, API_TOKEN_FAKE } from "./fixtures/yever_fixtures";

const T0 = Date.parse("2026-12-10T13:00:00Z"); // 10:00 BRT
const order = (over: Record<string, unknown> = {}) => {
  const p = parseWebhook(orderPayload(over));
  if (!p.ok || p.kind !== "order") throw new Error("fixture inválida");
  return p.order;
};
const confirmed = (o = order({ status: "paid" })): OrderDoc => applyVerification(applyOrderSnapshot(null, o, "order_paid", T0), { available: true, order: o }, T0 + 1000);

describe("payload Yever — validação estrita e minimização", () => {
  test("pedido válido: centavos, frete separado, descontos, sem dado pessoal", () => {
    const o = order();
    expect(o.reference).toBe("1234567890");
    expect(o.items).toHaveLength(2);
    expect(o.items[0]).toMatchObject({ variantId: "222222222", quantity: 2, unitCents: 16500, lineCents: 33000 });
    expect(o.amounts).toEqual({ productsCents: 34300, discountsCents: 1715, shippingCents: 2300, shippingDiscountCents: 0, totalCents: 34885 });
    const json = JSON.stringify(o);
    for (const pii of ["ficticio@example.invalid", "00000000000", "+5511900000000", "Rua Ficticia", "Cliente Ficticio", "FAKE-PIX", "checkout/pix", "1689632475.1712345678"]) expect(json).not.toContain(pii);
    expect(o.gaClientIdHash).toMatch(/^[a-f0-9]{64}$/);
    expect(o.hasRecoveryUrl).toBe(true);
    expect(o.utms).toEqual({ source: "teste", campaign: "campanha_teste" });
  });
  test("envelope: token fora do formato, event_id não-uuid, corpo não-objeto → inválido", () => {
    expect(parseEnvelope({ ...orderPayload(), token: "curto" })).toBeNull();
    expect(parseEnvelope({ ...orderPayload(), event_id: "123" })).toBeNull();
    expect(parseEnvelope([])).toBeNull();
    expect(parseEnvelope(null)).toBeNull();
  });
  test("malformado: status desconhecido, sem produtos, preço negativo, reference fora do padrão", () => {
    expect(parseWebhook(orderPayload({ status: "approved" }))).toEqual({ ok: false, code: "INVALID_ORDER" });
    expect(parseWebhook(orderPayload({ products: [] }))).toEqual({ ok: false, code: "INVALID_ORDER" });
    expect(parseWebhook(orderPayload({ price_total: -1 }))).toEqual({ ok: false, code: "INVALID_ORDER" });
    expect(parseWebhook(orderPayload({ reference: "12AB" }))).toEqual({ ok: false, code: "INVALID_ORDER" });
  });
  test("eventos não documentados ou fora do escopo não são inventados", () => {
    expect(parseWebhook(orderPayload({ event_type: "checkout_started" }))).toEqual({ ok: false, code: "UNSUPPORTED_EVENT" });
    expect(parseWebhook(orderPayload({ event_type: "cashback_created" }))).toEqual({ ok: false, code: "UNSUPPORTED_EVENT" });
  });
  test("carrinho abandonado: etapa, cartão recusado, sem dado pessoal", () => {
    const p = parseWebhook(cartPayload({ last_step: "card_refused" }));
    expect(p.ok && p.kind === "cart" && p.cart.lastStep).toBe("card_refused");
    expect(JSON.stringify(p)).not.toContain("ficticio@example.invalid");
  });
  test("auxiliares: centavos e data (BRT)", () => {
    expect(toCents(155.18)).toBe(15518);
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(parseYeverDate("2026-12-10 10:00:00")).toBe(T0);
    expect(parseYeverDate("10/12/2026")).toBeNull();
  });
  test("marca _valeria só é lida se existir no item (Yever não documenta propriedades)", () => {
    const sem = order();
    expect(sem.items.every((i) => i.valeriaTags.length === 0)).toBe(true);
    const com = order({ products: [{ ...(orderPayload().products as unknown[])[0] as object, properties: { _valeria: "vlr_0123456789abcdef" } }] });
    expect(com.items[0].valeriaTags).toEqual(["vlr_0123456789abcdef"]);
    const lixo = order({ products: [{ ...(orderPayload().products as unknown[])[0] as object, properties: { _valeria: "token-da-sessao" } }] });
    expect(lixo.items[0].valeriaTags).toEqual([]);
  });
});

describe("segurança do webhook", () => {
  test("token: comparação em tempo constante; secret ausente/curto nunca valida", () => {
    expect(tokenMatches(TOKEN_OK, TOKEN_OK)).toBe(true);
    expect(tokenMatches(TOKEN_BAD, TOKEN_OK)).toBe(false);
    expect(tokenMatches(TOKEN_OK, undefined)).toBe(false);
    expect(tokenMatches("", "")).toBe(false);
    expect(tokenMatches("x", "x")).toBe(false);
  });
  test("camada 2 isolada em adaptador: sem evidência da Yever → null", () => {
    expect(journeyKeyFromOrder(confirmed())).toBeNull();
  });
});

describe("estados do pedido (upsert por reference, fora de ordem, idempotência)", () => {
  test("pedido criado (Pix pendente) não é compra paga", () => {
    const d = applyOrderSnapshot(null, order(), "order_created", T0);
    expect(d.situacao).toBe("pagamento_pendente");
    expect(d.everPaid).toBe(false);
    expect(netPaidCents(d)).toBe(0);
  });
  test("cartão em análise = pedido criado", () => {
    expect(applyOrderSnapshot(null, order({ payment_method: "credit_card" }), "order_created", T0).situacao).toBe("pedido_criado");
  });
  test("webhook 'pago' sem confirmação da API = informado, não verificado, sem receita", () => {
    const d = applyOrderSnapshot(null, order({ status: "paid", updated_at: "2026-12-10 10:05:00" }), "order_paid", T0);
    expect(d.everPaidClaimed).toBe(true);
    expect(d.everPaid).toBe(false);
    expect(d.situacao).toBe("pagamento_informado_nao_verificado");
    expect(netPaidCents(d)).toBe(0);
  });
  test("API indisponível → pendente de verificação (indisponivel), sem receita", () => {
    const d = applyVerification(applyOrderSnapshot(null, order({ status: "paid" }), "order_paid", T0), { available: false, reason: "sem_credencial_api" }, T0);
    expect(d.verification.state).toBe("indisponivel");
    expect(netPaidCents(d)).toBe(0);
  });
  test("pedido não confirmado pela API (não encontrado) → divergente", () => {
    const d = applyVerification(applyOrderSnapshot(null, order({ status: "paid" }), "order_paid", T0), { available: true, order: null }, T0);
    expect(d.verification.state).toBe("divergente");
    expect(d.everPaid).toBe(false);
  });
  test("webhook diz pago mas API diz pendente → vale a API", () => {
    const apiPend = order({ status: "pending_payment" });
    const d = applyVerification(applyOrderSnapshot(null, order({ status: "paid" }), "order_paid", T0), { available: true, order: apiPend }, T0);
    expect(d.status).toBe("pending_payment");
    expect(d.everPaid).toBe(false);
  });
  test("pendente → posteriormente aprovado (confirmado pela API)", () => {
    let d = applyOrderSnapshot(null, order(), "order_created", T0);
    const pago = order({ status: "paid", updated_at: "2026-12-10 11:00:00" });
    d = applyOrderSnapshot(d, pago, "order_paid", T0 + 3600e3);
    d = applyVerification(d, { available: true, order: pago }, T0 + 3600e3);
    expect(d.situacao).toBe("pagamento_confirmado");
    expect(netPaidCents(d)).toBe(34885);
  });
  test("evento recebido duas vezes não duplica nem altera", () => {
    const p = order({ status: "paid" });
    const a = confirmed(p);
    const b = applyOrderSnapshot(a, p, "order_paid", T0 + 5000);
    expect(b.status).toBe(a.status);
    expect(b.eventTypes).toEqual(a.eventTypes);
    expect(netPaidCents(b)).toBe(netPaidCents(a));
  });
  test("fora de ordem: 'pago' antigo depois de 'reembolsado' não reverte", () => {
    const pago = order({ status: "paid", updated_at: "2026-12-10 10:05:00" });
    const reemb = order({ status: "refunded", updated_at: "2026-12-11 09:00:00" });
    let d = confirmed(pago);
    d = applyVerification(applyOrderSnapshot(d, reemb, "order_updated", T0 + 86400e3), { available: true, order: reemb }, T0 + 86400e3);
    d = applyOrderSnapshot(d, pago, "order_paid", T0 + 90000e3); // reenvio atrasado
    expect(d.status).toBe("refunded");
    expect(d.situacao).toBe("reembolso_integral");
  });
  test("reembolso integral, chargeback, cancelado após pago, cancelado sem pagamento", () => {
    const re = confirmed(order({ status: "refunded" }));
    expect(re.situacao).toBe("reembolso_integral"); expect(re.refundedCents).toBe(34885); expect(netPaidCents(re)).toBe(0);
    const cb = confirmed(order({ status: "charged_back" }));
    expect(cb.situacao).toBe("chargeback"); expect(cb.chargebackCents).toBe(34885); expect(netPaidCents(cb)).toBe(0);
    let canc = confirmed(order({ status: "paid" }));
    const c2 = order({ status: "canceled", updated_at: "2026-12-12 10:00:00" });
    canc = applyVerification(applyOrderSnapshot(canc, c2, "order_updated", T0 + 2 * 86400e3), { available: true, order: c2 }, T0 + 2 * 86400e3);
    expect(canc.situacao).toBe("reembolso_integral"); expect(netPaidCents(canc)).toBe(0);
    const naoPago = applyOrderSnapshot(null, order({ status: "canceled" }), "order_updated", T0);
    expect(naoPago.situacao).toBe("pedido_cancelado"); expect(naoPago.everPaid).toBe(false);
  });
  test("mudança de status após confirmação exige nova confirmação", () => {
    const d = applyOrderSnapshot(confirmed(), order({ status: "refunded", updated_at: "2026-12-11 10:00:00" }), "order_updated", T0 + 86400e3);
    expect(d.verification.state).toBe("pendente");
  });
});

describe("API oficial (somente leitura) — adaptador", () => {
  const resp = (status: number, body: unknown) => async () => ({ status, json: async () => body });
  test("sem credencial → indisponível (nenhuma chamada)", async () => {
    const f = jest.fn();
    expect(await fetchOrderByReference("1234567890", { token: undefined, fetchImpl: f })).toEqual({ available: false, reason: "sem_credencial_api" });
    expect(f).not.toHaveBeenCalled();
  });
  test("usa só GET /order/list?reference= com Bearer; confirma o pedido certo", async () => {
    const f = jest.fn(resp(200, { orders: [orderPayload({ status: "paid", reference: "1234567890" })], paginate: {} }));
    const r = await fetchOrderByReference("1234567890", { token: API_TOKEN_FAKE, fetchImpl: f });
    expect(r.available && r.order?.status).toBe("paid");
    const [url, init] = f.mock.calls[0] as unknown as [string, { method: string; headers: Record<string, string>; redirect: string }];
    expect(url).toBe("https://api.yever.com.br/api/v1/order/list?reference=1234567890&per_page=5");
    expect(init.method).toBe("GET");
    expect(init.redirect).toBe("manual");
    expect(init.headers.Authorization).toBe(`Bearer ${API_TOKEN_FAKE}`);
  });
  test("outro pedido na resposta não confirma; 401 → indisponível; 429/500 → retentável", async () => {
    expect(await fetchOrderByReference("1234567890", { token: API_TOKEN_FAKE, fetchImpl: resp(200, { orders: [orderPayload({ reference: "9999999999" })] }) })).toEqual({ available: true, order: null });
    expect(await fetchOrderByReference("1234567890", { token: API_TOKEN_FAKE, fetchImpl: resp(401, {}) })).toEqual({ available: false, reason: "api_recusou_401" });
    await expect(fetchOrderByReference("1234567890", { token: API_TOKEN_FAKE, fetchImpl: resp(429, {}) })).rejects.toBeInstanceOf(RetryableApiError);
    await expect(fetchOrderByReference("1234567890", { token: API_TOKEN_FAKE, fetchImpl: resp(503, {}) })).rejects.toBeInstanceOf(RetryableApiError);
  });
  test("credencial fora do formato documentado não é usada", async () => {
    const f = jest.fn();
    expect(await fetchOrderByReference("1234567890", { token: "abc", fetchImpl: f })).toEqual({ available: false, reason: "credencial_formato_invalido" });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("atribuição", () => {
  const tag = "vlr_0123456789abcdef";
  const tagged = () => confirmed(order({ status: "paid", products: [
    { product_id: 111111, variant_id: 222222222, quantity: 2, price: 165.0, is_order_bump: 0, properties: { _valeria: tag } },
    { product_id: 333333, variant_id: 444444444, quantity: 1, price: 13.0, is_order_bump: 0 },
  ] }));
  const owner = { [tag]: { atendimentoId: "web_vitre_a", isTeste: false } };
  const add = (atd = "web_vitre_a", msAntes = 3600e3, isTeste = false) => ({ atendimentoId: atd, isTeste, type: "cart_add" as const, createdAtMs: T0 - msAntes });
  const on = { item: true, journey: true };

  test("compra com atribuição direta comprovada (camada 1): só o valor dos itens marcados, sem frete", () => {
    const r = attributeOrder({ order: tagged(), tagOwners: owner, orderCartTokenHash: null, interacoes: [add()], enabled: on });
    expect(r).toMatchObject({ nivel: "confirmada", mecanismo: "item_tag", atendimentoId: "web_vitre_a", taggedItemsCents: 33000, itensComMarca: 2 });
  });
  test("compra sem marca técnica → não atribuída", () => {
    expect(attributeOrder({ order: confirmed(), tagOwners: {}, orderCartTokenHash: null, interacoes: [add()], enabled: on }).nivel).toBe("nao_atribuida");
  });
  test("apenas cookie de analytics coincide → possível (nunca confirmada)", () => {
    const o = confirmed();
    const r = attributeOrder({ order: o, tagOwners: {}, orderCartTokenHash: null, interacoes: [{ ...add(), type: "checkout_click", gaClientIdHash: o.gaClientIdHash }], enabled: on });
    expect(r.nivel).toBe("possivel");
    expect(r.mecanismo).toBe("ga_cookie");
  });
  test("camada 2 só com identificador de carrinho comprovado e clique no chat dentro da janela", () => {
    const o = confirmed();
    const h = "c".repeat(64);
    expect(attributeOrder({ order: o, tagOwners: {}, orderCartTokenHash: h, interacoes: [{ ...add(), type: "checkout_click", cartTokenHash: h }], enabled: on })).toMatchObject({ nivel: "confirmada", mecanismo: "journey_cart" });
    expect(attributeOrder({ order: o, tagOwners: {}, orderCartTokenHash: h, interacoes: [{ ...add(), type: "checkout_click", cartTokenHash: h }], enabled: { item: true, journey: false } }).nivel).toBe("nao_atribuida");
  });
  test("pagamento não confirmado, conversa de teste, fora da janela, flag desligada → não atribui", () => {
    const naoConf = applyOrderSnapshot(null, order({ status: "paid", products: [{ product_id: 1, variant_id: 222222222, quantity: 1, price: 10, properties: { _valeria: tag } }] }), "order_paid", T0);
    expect(attributeOrder({ order: naoConf, tagOwners: owner, orderCartTokenHash: null, interacoes: [add()], enabled: on }).nivel).toBe("nao_atribuida");
    expect(attributeOrder({ order: tagged(), tagOwners: { [tag]: { atendimentoId: "web_vitre_a", isTeste: true } }, orderCartTokenHash: null, interacoes: [add()], enabled: on }).nivel).toBe("nao_atribuida");
    expect(attributeOrder({ order: tagged(), tagOwners: owner, orderCartTokenHash: null, interacoes: [add("web_vitre_a", (ATTRIBUTION_WINDOW_DAYS + 1) * 86400e3)], enabled: on }).nivel).toBe("nao_atribuida");
    expect(attributeOrder({ order: tagged(), tagOwners: owner, orderCartTokenHash: null, interacoes: [add("web_vitre_a", -3600e3)], enabled: on }).nivel).toBe("nao_atribuida"); // interação depois do pedido
    expect(attributeOrder({ order: tagged(), tagOwners: owner, orderCartTokenHash: null, interacoes: [add()], enabled: { item: false, journey: false } }).nivel).toBe("nao_atribuida");
  });
  test("recuperação: só é 'valeria' com ação rastreável da ValerIA + atribuição confirmada; senão nativa/espontânea", () => {
    const o = tagged();
    const attr = attributeOrder({ order: o, tagOwners: owner, orderCartTokenHash: null, interacoes: [add()], enabled: on });
    const cart = { reference: o.cartReference as string, abandonedAtMs: T0 - 7200e3 };
    expect(classifyRecovery(o, cart, null, attr)?.tipo).toBe("nativa_ou_espontanea");
    expect(classifyRecovery(o, cart, T0 - 3600e3, attr)?.tipo).toBe("valeria");
    expect(classifyRecovery(o, { ...cart, reference: "00000000-0000-0000-0000-000000000000" }, T0 - 3600e3, attr)).toBeNull();
  });
});

describe("Shopify como fonte complementar (sem duplicar)", () => {
  test("vincula ao MESMO pedido Yever só com reference exato + itens iguais", () => {
    const y = confirmed();
    const s = { id: "gid://shopify/Order/1", tags: ["00000000000", "1234567890"], displayFinancialStatus: "PARTIALLY_REFUNDED", cancelledAt: null, totalRefundedCents: 1300, lines: [{ variantId: "444444444", quantity: 1 }, { variantId: "222222222", quantity: 2 }] };
    expect(matchShopifyOrder(s, [y])).toMatchObject({ reference: "1234567890", partialRefund: true, refundedCents: 1300 });
    expect(matchShopifyOrder({ ...s, lines: [{ variantId: "222222222", quantity: 2 }] }, [y])).toBeNull();
    expect(matchShopifyOrder({ ...s, tags: ["9999999999"] }, [y])).toBeNull();
  });
});

describe("flags da Fase 3.1", () => {
  test("todas nascem desligadas; desligar uma não afeta as da 2.0", () => {
    for (const k of ["yeverEvents", "paymentReconciliation", "attributionItem", "attributionJourney", "metricsExtended", "abandonmentDetection"] as const) expect(NO_YEVER_FLAGS[k]).toBe(false);
    expect(parseYeverFlags({ yeverEvents: false, attributionItem: "true" })).toMatchObject({ yeverEvents: false, attributionItem: false });
    // Fase 5: flags da Yever ficam FORA das do chat (não aparecem no /status público)
    const f = parseFeatures({ cartAdd: true, cartView: true, metrics: true, knowledge: true, yeverEvents: true });
    expect(f).toMatchObject({ cartAdd: true, cartView: true, metrics: true, knowledge: true });
    expect(Object.keys(NO_FEATURES)).not.toContain("yeverEvents");
    expect((f as unknown as Record<string, unknown>).yeverEvents).toBeUndefined();
  });
});

describe("adaptador Yever — restrições de segurança (só leitura NESTE código)", () => {
  test("lista explícita: só GET /order/list e GET /cart/list; nada de cupom, cashback, assinatura ou escrita", () => {
    expect(ALLOWED_ENDPOINTS.map((e) => `${e.method} ${e.path}`)).toEqual(["GET /order/list", "GET /cart/list"]);
    for (const [m, p] of [["POST", "/coupon/create"], ["PUT", "/coupon/X/update"], ["DELETE", "/coupon/X"], ["GET", "/coupon/list"], ["GET", "/cashback/list"], ["GET", "/subscription/list"], ["POST", "/order/list"], ["GET", "/order/list/../coupon/list"]]) {
      expect(() => buildAllowedUrl(YEVER_API_BASE_DEFAULT, m, p, {})).toThrow(ForbiddenRequestError);
    }
    expect(() => buildAllowedUrl(YEVER_API_BASE_DEFAULT, "GET", "/order/list", { customer: "x" })).toThrow(ForbiddenRequestError);
    expect(buildAllowedUrl(YEVER_API_BASE_DEFAULT, "GET", "/order/list", { reference: "1234567890" })).toBe("https://api.yever.com.br/api/v1/order/list?reference=1234567890");
  });
  test("URL base fixa: override só no emulador e só 127.0.0.1; credencial nunca vai a outro domínio", async () => {
    expect(resolveBaseUrl("https://evil.example/api/v1", false)).toBe(YEVER_API_BASE_DEFAULT);
    expect(resolveBaseUrl("https://evil.example/api/v1", true)).toBe(YEVER_API_BASE_DEFAULT);
    expect(resolveBaseUrl("http://127.0.0.1:18091/api/v1", false)).toBe(YEVER_API_BASE_DEFAULT);
    expect(resolveBaseUrl("http://127.0.0.1:18091/api/v1", true)).toBe("http://127.0.0.1:18091/api/v1");
    expect(() => buildAllowedUrl("https://api.yever.com.br.evil.example/api/v1", "GET", "/order/list", {})).toThrow(ForbiddenRequestError);
    const f = jest.fn(async () => ({ status: 200, json: async () => ({ orders: [] }) }));
    await fetchOrderByReference("1234567890", { token: API_TOKEN_FAKE, fetchImpl: f, baseUrl: "https://evil.example/api/v1", isEmulator: false });
    expect((f.mock.calls[0] as unknown as [string])[0].startsWith("https://api.yever.com.br/api/v1/")).toBe(true);
  });
  test("redirecionamento não é seguido nem aceito", async () => {
    const f = jest.fn(async () => ({ status: 302, json: async () => ({}) }));
    expect(await fetchOrderByReference("1234567890", { token: API_TOKEN_FAKE, fetchImpl: f })).toEqual({ available: false, reason: "api_redirecionou_recusado" });
  });
  test("erro de rede não expõe URL, token nem cabeçalhos", async () => {
    const f = jest.fn(async () => { throw new Error("falha em https://api.yever.com.br/api/v1/order/list Bearer " + API_TOKEN_FAKE); });
    await expect(fetchOrderByReference("1234567890", { token: API_TOKEN_FAKE, fetchImpl: f })).rejects.toThrow(/^rede\/timeout$/);
  });
  test("estático: nenhum código chama escrita na Yever; só o webhook importa o adaptador; secrets só na Function do webhook", () => {
    const src = path.join(__dirname, "..");
    const api = fs.readFileSync(path.join(src, "commerce_yever", "yever_api.ts"), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    expect(api).not.toMatch(/["'](POST|PUT|PATCH|DELETE)["']/);
    expect(api).not.toMatch(/coupon|cupom|cashback|subscription/i);
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? (e.name === "__tests__" ? [] : walk(path.join(d, e.name))) : e.name.endsWith(".ts") ? [path.join(d, e.name)] : []);
    const importers = walk(src).filter((f) => /from\s+["'][^"']*yever_api["']/.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(src, f));
    expect(importers.sort()).toEqual(["commerce_yever/yever_webhook_http.ts"]);
    // nenhuma ferramenta de IA referencia a integração Yever
    expect(fs.readFileSync(path.join(src, "web_channel", "vitre_web_tools.ts"), "utf8")).not.toMatch(/yever_api|YEVER_API_TOKEN/);
    const manifest = JSON.parse(fs.readFileSync(path.join(src, "..", "functions.yaml"), "utf8")).endpoints as Record<string, { secretEnvironmentVariables?: { key: string }[] }>;
    const comSecretYever = Object.entries(manifest).filter(([, e]) => (e.secretEnvironmentVariables || []).some((s) => /^YEVER_/.test(s.key))).map(([n]) => n);
    // Só o webhook pode ter secrets YEVER_* (Fase 5: ele nem é exportado no index de produção — lista vazia também vale).
    expect(comSecretYever.filter((n) => n !== "valeriaYeverWebhook")).toEqual([]);
    const indexTs = fs.readFileSync(path.join(src, "index.ts"), "utf8");
    expect(/export\s*\{[^}]*valeriaYeverWebhook/.test(indexTs)).toBe(false); // nada da Yever no codebase de produção
  });
});
