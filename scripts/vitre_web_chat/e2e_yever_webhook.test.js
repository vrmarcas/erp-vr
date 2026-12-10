/**
 * e2e_yever_webhook.test.js — Fase 3.1: webhook oficial da Yever contra o Firebase Emulator (projeto demo-*).
 *
 * REAL: a Function `valeriaYeverWebhook` no Functions Emulator (HTTP, secrets do emulador, Firestore Emulator com
 *       transações reais), o código compilado de atribuição/estado/forget.
 * SIMULADO (declarado): a API da Yever (servidor local 127.0.0.1:18091 com o formato da doc oficial) e os payloads
 *       (sintéticos, sem dado real). Nenhum pedido/pagamento real, nenhuma chamada à OpenAI, nenhuma mensagem.
 *
 * Rodar: E2E_CONFIG=yever node scripts/vitre_web_chat/run_e2e.js "node scripts/vitre_web_chat/e2e_yever_webhook.test.js"
 */
'use strict';
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..', '..');
const PROJECT = 'demo-erp-homolog';
if (!/^demo-/.test(PROJECT)) throw new Error('recusado: projeto não-demo');
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8181';
const admin = require(path.join(ROOT, 'functions-valeria', 'node_modules', 'firebase-admin'));
if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT });
const db = admin.firestore();
const store = require(path.join(ROOT, 'functions-valeria', 'lib', 'web_channel', 'web_atendimento_store.js'));

const FN = `http://127.0.0.1:5101/${PROJECT}/us-central1/valeriaYeverWebhook`;
const TOKEN = 'E2eFakeYeverWebhookToken'.padEnd(64, '0'); // igual ao secret FALSO do run_e2e.js
const PII = ['ficticio@example.invalid', '00000000000', '+5511900000000', 'Rua Ficticia', 'Cliente Ficticio', 'FAKE-PIX', 'checkout/pix', '1689632475.1712345678', TOKEN];

let passed = 0, failed = 0; const evid = [];
async function test(desc, fn) {
  try { await fn(); console.log('  ✅ ' + desc); passed++; evid.push({ desc, ok: true }); }
  catch (e) { console.log('  ❌ ' + desc + '\n     ' + (e && e.stack || e)); failed++; evid.push({ desc, ok: false, erro: String(e && e.message || e) }); }
}
const assert = (c, m) => { if (!c) throw new Error(m || 'assert falhou'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID();

// ── API Yever FALSA (formato da doc oficial: GET /api/v1/order/list?reference=) ──
const apiState = { orders: {}, mode: 'ok', calls: [] };
const api = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  apiState.calls.push({ path: u.pathname, ref: u.searchParams.get('reference'), auth: req.headers.authorization, method: req.method });
  if (req.method !== 'GET' || u.pathname !== '/api/v1/order/list') { res.writeHead(404); return res.end('{}'); }
  if (req.headers.authorization !== 'Bearer 999|e2eFakeYeverApiToken') { res.writeHead(401); return res.end('{}'); }
  if (apiState.mode === '503') { res.writeHead(503); return res.end('{}'); }
  const o = apiState.orders[u.searchParams.get('reference')];
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ orders: o ? [o] : [], paginate: { current: 1, last: 1, total: o ? 1 : 0, per_page: 5 } }));
});

function order(over = {}) {
  return {
    token: TOKEN, event_type: 'order_created', event_id: uuid(), reference: '1234567890', cart_reference: '41413750-c68f-46f0-ae42-a8f3ad9e4859',
    customer: { name: 'Cliente Ficticio', email: 'ficticio@example.invalid', phone: '+5511900000000', type: 'F', document: '00000000000', birthday: null },
    status: 'pending_payment',
    products: [
      { product_id: 111111, product_title: 'Produto Teste A', variant_id: 222222222, variant_title: '17X8X24', quantity: 2, price: 165.0, is_order_bump: 0 },
      { product_id: 333333, product_title: 'Produto Teste B', variant_id: 444444444, variant_title: null, quantity: 1, price: 13.0, is_order_bump: 0 },
    ],
    shipping_address: { name: 'Cliente Ficticio', phone: '+5511900000000', address1: 'Rua Ficticia, 1', address2: 'B', city: 'C', province_code: 'SP', country: 'Brazil', country_code: 'BR', zip: '00000000' },
    tracking: { code: null, courier: null }, coupon_code: null, currency: 'BRL',
    price_initial: 366.0, price_subtotal: 343.0, price_shipment: 23.0, price_coupon_discount: 0, price_shipment_discount: 0, price_offer_discount: 0, price_bxgy_discount: 0, price_payment_discount: 17.15,
    price_total: 348.85, price_client_final: 348.85, payment_method: 'pix', billet_code: null, billet_url: null, pix_code: '00020126-FAKE-PIX', pix_url: 'https://example.invalid/pix.png',
    checkout_url: 'https://seguro.example.invalid/checkout/products?product_id[0]=1', payment_url: 'https://seguro.example.invalid/checkout/pix/1234567890',
    is_upsell: 0, installments: 1, created_at: '2026-12-10 10:00:00', updated_at: '2026-12-10 10:00:00',
    utms: { source: 'teste', campaign: 'campanha_teste', medium: null, content: null, term: null },
    marketing_tracking: { ga_client_id: '1689632475.1712345678' }, ...over,
  };
}
const cart = (over = {}) => ({
  token: TOKEN, event_type: 'cart_abandoned', event_id: uuid(), reference: '41413750-c68f-46f0-ae42-a8f3ad9e4859',
  customer: { name: 'Cliente Ficticio', email: 'ficticio@example.invalid', phone: '+5511900000000', birthday: null },
  last_step: 'payment', order_status: null, products: [{ product_title: 'Produto Teste A', variant_title: '17X8X24', variant_id: 222222222, quantity: 2 }],
  price_total: 330.0, checkout_url: 'https://seguro.example.invalid/checkout/x', abandoned_at: '2026-12-10 09:30:00', utms: { source: 'teste' }, ...over,
});
const forApi = (o) => { const c = { ...o }; delete c.token; delete c.event_type; delete c.event_id; return c; };

async function post(body, { ctype = 'application/json', raw } = {}) {
  const r = await fetch(FN, { method: 'POST', headers: { 'Content-Type': ctype }, body: raw ?? JSON.stringify(body) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {}
  return { status: r.status, json: j, raw: t };
}
const FEATURES_ALL_OFF = { cartAdd: false, cartView: false, complements: false, upsell: false, combos: false, metrics: true, knowledge: false, attribution: false, yeverEvents: false, paymentReconciliation: false, attributionItem: false, attributionJourney: false, metricsExtended: false, abandonmentDetection: false };
async function setFlags(patch) {
  await db.collection('erp_vr').doc('valeria_web_config').set({ enabled: true, aiEnabled: false, features: { ...FEATURES_ALL_OFF, ...patch } }, { merge: true });
  await sleep(300);
}
const getOrder = async (ref = '1234567890') => (await db.collection('valeria_web_orders').doc('yv_' + ref).get()).data();
async function count(col) { return (await db.collection(col).get()).size; }
async function wipe() {
  for (const col of ['valeria_web_orders', 'valeria_commerce_events', 'valeria_commerce_failures', 'valeria_commerce_carts', 'valeria_web_events', 'atendimentos', 'valeria_web_ratelimits']) {
    const s = await db.collection(col).get(); for (const d of s.docs) await d.ref.delete();
  }
  apiState.orders = {}; apiState.mode = 'ok'; apiState.calls = [];
}

// Conversa REAL sintética com a marca técnica: tag = vlr_ + 16 hex do sessionHash.
const SESSION_HASH = crypto.createHash('sha256').update('sessao-sintetica-e2e').digest('hex');
const TAG = 'vlr_' + SESSION_HASH.slice(0, 16);
const ATD = 'web_vitre_e2e_atribuicao';
async function seedConversation({ isTeste = false, addAt = Date.parse('2026-12-10T12:00:00Z') } = {}) {
  await db.collection('atendimentos').doc(ATD).set({ channel: 'site', webSessionHash: SESSION_HASH, isTeste, nome: 'Visitante #1001', visitanteNumero: 1001, createdAt: addAt - 60000, updatedAt: addAt });
  await db.collection('valeria_web_events').doc('c_e2e_add').set({ channelId: 'web_vitre', atendimentoId: ATD, type: 'cart_add', productId: '111111', variantId: '222222222', quantity: 2, valueCents: 33000, createdAt: addAt, dayKey: '2026-12-10', ...(isTeste ? { isTeste: true } : {}) });
}
const taggedProducts = () => [
  { product_id: 111111, product_title: 'Produto Teste A', variant_id: 222222222, quantity: 2, price: 165.0, is_order_bump: 0, properties: { _valeria: TAG } },
  { product_id: 333333, product_title: 'Produto Teste B', variant_id: 444444444, quantity: 1, price: 13.0, is_order_bump: 0 },
];

(async () => {
  await new Promise((r) => api.listen(18091, '127.0.0.1', r));
  console.log('\n[E2E] Webhook Yever — Fase 3.1 (emulador; API Yever simulada)\n');
  await wipe();

  await test('flag yeverEvents desligada → 204 e NADA gravado', async () => {
    await setFlags({});
    const r = await post(order());
    assert(r.status === 204, 'status ' + r.status);
    assert((await count('valeria_web_orders')) === 0 && (await count('valeria_commerce_events')) === 0, 'gravou algo');
  });

  await test('token inválido → 401, falha registrada sem o token, nenhum pedido', async () => {
    await setFlags({ yeverEvents: true });
    const r = await post(order({ token: 'Z'.repeat(64) }));
    assert(r.status === 401, 'status ' + r.status);
    assert((await count('valeria_web_orders')) === 0, 'criou pedido');
    const f = await db.collection('valeria_commerce_failures').get();
    assert(f.docs.some((d) => d.get('code') === 'TOKEN_INVALIDO'), 'falha não registrada');
    assert(!JSON.stringify(f.docs.map((d) => d.data())).includes('Z'.repeat(64)), 'token gravado');
    assert(!r.raw.includes(TOKEN), 'token na resposta');
  });

  await test('evento malformado / content-type errado / método errado → 400/415/405', async () => {
    assert((await post(order({ status: 'aprovado' }))).status === 400, 'status inválido aceito');
    assert((await post(null, { raw: '{not json' })).status === 400, 'json quebrado');
    assert((await post(order(), { ctype: 'text/plain' })).status === 415, 'content-type');
    assert((await fetch(FN)).status === 405, 'GET');
  });

  await test('evento fora do escopo (cashback) → 200 ignorado, sem pedido', async () => {
    const r = await post({ ...order(), event_type: 'cashback_created' });
    assert(r.status === 200 && r.json.ignored === true, JSON.stringify(r.json));
  });

  const ev1 = order();
  await test('pedido criado (Pix pendente) → pagamento_pendente, sem confirmação, sem dado pessoal', async () => {
    const r = await post(ev1);
    assert(r.status === 200, 'status ' + r.status);
    const o = await getOrder();
    assert(o.situacao === 'pagamento_pendente' && o.everPaid === false && o.verification.state === 'pendente', JSON.stringify(o.situacao));
    const all = JSON.stringify(o);
    for (const p of PII) assert(!all.includes(p), 'dado pessoal/token persistido: ' + p.slice(0, 12));
  });

  await test('mesmo evento recebido duas vezes → duplicado, sem reprocessar', async () => {
    const r = await post(ev1);
    assert(r.status === 200 && r.json.duplicate === true, JSON.stringify(r.json));
    const l = await db.collection('valeria_commerce_events').get();
    assert(l.size === 1 && l.docs[0].get('attempts') === 1, 'ledger ' + l.size);
    assert(!JSON.stringify(l.docs.map((d) => d.data())).includes(TOKEN), 'token no ledger');
  });

  await test('webhook "pago" sem reconciliação → informado, não verificado; nenhuma chamada à API', async () => {
    const r = await post(order({ event_type: 'order_paid', status: 'paid', updated_at: '2026-12-10 10:05:00' }));
    assert(r.status === 200, 'status');
    const o = await getOrder();
    assert(o.situacao === 'pagamento_informado_nao_verificado' && o.everPaid === false, o.situacao);
    assert(apiState.calls.length === 0, 'chamou a API');
  });

  await test('API indisponível (503) → webhook 503 (Yever reenvia); reenvio do MESMO evento processa quando a API volta', async () => {
    await setFlags({ yeverEvents: true, paymentReconciliation: true });
    const paid = order({ event_type: 'order_updated', status: 'paid', updated_at: '2026-12-10 10:06:00' });
    apiState.orders['1234567890'] = forApi(paid);
    apiState.mode = '503';
    const r1 = await post(paid);
    assert(r1.status === 503, 'esperava 503, veio ' + r1.status);
    const led = (await db.collection('valeria_commerce_events').get()).docs.find((d) => d.get('state') === 'erro_retentavel');
    assert(led, 'ledger sem erro_retentavel');
    apiState.mode = 'ok';
    const r2 = await post(paid);
    assert(r2.status === 200, 'reenvio ' + r2.status);
    const o = await getOrder();
    assert(o.verification.state === 'confirmado' && o.everPaid === true && o.situacao === 'pagamento_confirmado', JSON.stringify(o.verification));
    assert(apiState.calls.every((c) => c.method === 'GET' && c.path === '/api/v1/order/list' && c.ref === '1234567890'), 'chamada fora do contrato');
  });

  await test('pedido não confirmado pela API (inexistente) → divergente, sem receita', async () => {
    const r = await post(order({ reference: '5555555555', event_type: 'order_paid', status: 'paid' }));
    assert(r.status === 200, 'status');
    const o = await getOrder('5555555555');
    assert(o.verification.state === 'divergente' && o.everPaid === false, JSON.stringify(o.verification));
  });

  await test('fora de ordem: reembolso integral confirmado; "pago" antigo atrasado não reverte', async () => {
    const reemb = order({ event_type: 'order_updated', status: 'refunded', updated_at: '2026-12-11 09:00:00' });
    apiState.orders['1234567890'] = forApi(reemb);
    assert((await post(reemb)).status === 200, 'reembolso');
    assert((await post(order({ event_type: 'order_paid', status: 'paid', updated_at: '2026-12-10 10:05:00' }))).status === 200, 'atrasado');
    const o = await getOrder();
    assert(o.status === 'refunded' && o.situacao === 'reembolso_integral' && o.refundedCents === 34885, `${o.status}/${o.situacao}/${o.refundedCents}`);
  });

  await test('chargeback confirmado', async () => {
    const cb = order({ reference: '7777777777', event_type: 'order_updated', status: 'charged_back', updated_at: '2026-12-12 09:00:00' });
    apiState.orders['7777777777'] = forApi(cb);
    assert((await post(cb)).status === 200, 'status');
    const o = await getOrder('7777777777');
    assert(o.situacao === 'chargeback' && o.chargebackCents === 34885, o.situacao);
  });

  await test('atribuição direta comprovada (camada 1): marca no item pago + interação no chat → confirmada; evento único', async () => {
    await seedConversation();
    await setFlags({ yeverEvents: true, paymentReconciliation: true, attributionItem: true, metrics: true });
    const p = order({ reference: '8888888888', event_type: 'order_paid', status: 'paid', products: taggedProducts(), cart_reference: null });
    apiState.orders['8888888888'] = forApi(p);
    assert((await post(p)).status === 200, 'status');
    const p2 = { ...p, event_type: 'order_updated', event_id: uuid() }; // mesmo snapshot por outro evento (doc oficial)
    assert((await post(p2)).status === 200, 'status 2');
    const o = await getOrder('8888888888');
    assert(o.attribution && o.attribution.nivel === 'confirmada' && o.attribution.mecanismo === 'item_tag' && o.attribution.atendimentoId === ATD && o.attribution.taggedItemsCents === 33000, JSON.stringify(o.attribution));
    const evs = (await db.collection('valeria_web_events').where('type', '==', 'assisted_order').get()).docs;
    assert(evs.length === 1, 'assisted_order ' + evs.length);
  });

  await test('conversa de teste nunca atribui (mesmo com marca)', async () => {
    await seedConversation({ isTeste: true });
    const p = order({ reference: '8888888881', event_type: 'order_paid', status: 'paid', products: taggedProducts(), cart_reference: null });
    apiState.orders['8888888881'] = forApi(p);
    assert((await post(p)).status === 200, 'status');
    assert((await getOrder('8888888881')).attribution.nivel === 'nao_atribuida', 'atribuiu teste');
    await seedConversation();
  });

  await test('compra sem marca técnica → não atribuída', async () => {
    const p = order({ reference: '8888888882', event_type: 'order_paid', status: 'paid', cart_reference: null });
    apiState.orders['8888888882'] = forApi(p);
    assert((await post(p)).status === 200, 'status');
    assert((await getOrder('8888888882')).attribution.nivel === 'nao_atribuida', 'atribuiu sem marca');
  });

  await test('atribuição desligada (attributionItem=false) não atribui mesmo com marca', async () => {
    await setFlags({ yeverEvents: true, paymentReconciliation: true, attributionItem: false, metrics: true });
    const p = order({ reference: '8888888883', event_type: 'order_paid', status: 'paid', products: taggedProducts(), cart_reference: null });
    apiState.orders['8888888883'] = forApi(p);
    assert((await post(p)).status === 200, 'status');
    assert(!(await getOrder('8888888883')).attribution, 'decidiu atribuição com flag desligada');
  });

  await test('checkout abandonado (flag) → registrado; depois pago → abandono seguido de compra (não creditado à ValerIA)', async () => {
    await setFlags({ yeverEvents: true, paymentReconciliation: true, abandonmentDetection: true });
    const c = cart({ reference: '11111111-2222-3333-4444-555555555555', last_step: 'card_refused' });
    assert((await post(c)).status === 200, 'cart');
    const cd = (await db.collection('valeria_commerce_carts').doc('yv_11111111-2222-3333-4444-555555555555').get()).data();
    assert(cd && cd.lastStep === 'card_refused' && cd.cardRefused === true, JSON.stringify(cd && cd.lastStep));
    assert(!JSON.stringify(cd).includes('ficticio@example.invalid') && !JSON.stringify(cd).includes('seguro.example.invalid'), 'PII/URL no carrinho');
    const p = order({ reference: '9999999990', event_type: 'order_paid', status: 'paid', cart_reference: '11111111-2222-3333-4444-555555555555' });
    apiState.orders['9999999990'] = forApi(p);
    assert((await post(p)).status === 200, 'pedido');
    const o = await getOrder('9999999990');
    assert(o.recovered && o.recovered.tipo === 'nativa_ou_espontanea', JSON.stringify(o.recovered));
  });

  await test('carrinho abandonado com flag desligada → processado como ignorado, sem documento', async () => {
    await setFlags({ yeverEvents: true });
    const c = cart({ reference: '99999999-2222-3333-4444-555555555555' });
    assert((await post(c)).status === 200, 'status');
    assert(!(await db.collection('valeria_commerce_carts').doc('yv_99999999-2222-3333-4444-555555555555').get()).exists, 'gravou carrinho');
  });

  await test('exclusão da conversa pelo titular desfaz o vínculo (pedido da loja preservado)', async () => {
    await store.forgetWebConversation(ATD, 'visitante');
    const o = await getOrder('8888888888');
    assert(o && o.attribution.nivel === 'nao_atribuida' && o.attribution.motivo === 'vinculo_excluido_pelo_titular', JSON.stringify(o && o.attribution));
    assert(o.items.every((i) => (i.valeriaTags || []).length === 0), 'marca ficou nos itens');
    assert(o.amounts.totalCents === 34885, 'registro financeiro alterado');
  });

  await test('visão do ERP (buildEcommerceView): agregados reais do emulador, integrações verificadas, sem dado pessoal', async () => {
    const view = require(path.join(ROOT, 'functions-valeria', 'lib', 'commerce_yever', 'ecommerce_metrics_callable.js'));
    await setFlags({ yeverEvents: true, paymentReconciliation: true, abandonmentDetection: true });
    require(path.join(ROOT, 'functions-valeria', 'lib', 'web_channel', 'web_config.js'))._resetWebConfigCacheForTests();
    const v = await view.buildEcommerceView({ de: '2026-12-01', ate: '2026-12-31' }, Date.parse('2026-12-15T12:00:00Z'));
    const fin = v.metricas.financeiro;
    assert(fin.pedidosPagos.medido === true && fin.pedidosPagos.valor >= 3, 'pedidos pagos ' + JSON.stringify(fin.pedidosPagos));
    assert(fin.pedidosAssistidos.valor === 0, 'assistido após exclusão do vínculo deveria ser 0: ' + fin.pedidosAssistidos.valor);
    assert(v.integracoes.yeverWebhooks.estado === 'ok' && v.integracoes.yeverApi.estado === 'ok', JSON.stringify(v.integracoes));
    assert(v.integracoes.recuperacao.estado === 'desligado' && v.integracoes.atribuicao.estado === 'desligado', 'status');
    const all = JSON.stringify(v);
    for (const p of PII) assert(!all.includes(p), 'visão expõe ' + p.slice(0, 10));
    assert(!/web_vitre_/.test(all), 'visão expõe id de conversa');
    await setFlags({});
    require(path.join(ROOT, 'functions-valeria', 'lib', 'web_channel', 'web_config.js'))._resetWebConfigCacheForTests(); // cache de 15 s do processo de teste
    const off = await view.buildEcommerceView({ de: '2026-12-01', ate: '2026-12-31' }, Date.parse('2026-12-15T12:00:00Z'));
    assert(off.integracoes.yeverWebhooks.estado === 'aguardando' && off.integracoes.yeverApi.estado === 'aguardando', 'flags off');
  });

  await test('nenhum dado pessoal, URL de pagamento ou token persistido em nenhuma coleção da integração', async () => {
    for (const col of ['valeria_web_orders', 'valeria_commerce_events', 'valeria_commerce_failures', 'valeria_commerce_carts']) {
      const all = JSON.stringify((await db.collection(col).get()).docs.map((d) => d.data()));
      for (const p of PII) assert(!all.includes(p), `${col} contém ${p.slice(0, 10)}…`);
    }
  });

  console.log(`\n[E2E Yever] ${passed} ok, ${failed} falha(s)`);
  require('fs').writeFileSync(path.join(__dirname, 'e2e_yever_last_result.json'), JSON.stringify({ when: new Date().toISOString(), passed, failed, evid }, null, 2));
  api.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
