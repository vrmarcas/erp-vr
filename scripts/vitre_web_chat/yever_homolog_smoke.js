#!/usr/bin/env node
/**
 * yever_homolog_smoke.js — validação CONTROLADA do webhook Yever na HOMOLOGAÇÃO com eventos SINTÉTICOS (Fase 3.1).
 *
 * - Só erp-vrmarcas-homolog. Nunca usa credencial comercial; nenhum evento da conta real da Yever.
 * - Liga temporariamente SÓ as flags da 3.1 (updateMask por campo — não toca nas flags da 2.0) e restaura no fim.
 * - Envia pedidos/carrinho sintéticos (referências 00000000xx, cliente fictício), confere o resultado no Firestore,
 *   confere que nada pessoal foi gravado e APAGA os documentos sintéticos ao final.
 * - Token do webhook de homologação: arquivo local 600 (nunca impresso).
 *
 * Uso: node scripts/vitre_web_chat/yever_homolog_smoke.js --token-file ~/.vitre-valeria-homolog/yever_webhook_token_homolog.txt
 */
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { execSync } = require('child_process');
const P = 'erp-vrmarcas-homolog';
const a = process.argv.slice(2);
const tf = a[a.indexOf('--token-file') + 1];
if (!tf || !fs.existsSync(tf)) { console.error('--token-file obrigatório'); process.exit(2); }
const TOKEN = fs.readFileSync(tf, 'utf8').trim();
const FN = `https://us-central1-${P}.cloudfunctions.net/valeriaYeverWebhook`;
const H = { Authorization: 'Bearer ' + execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim(), 'x-goog-user-project': P, 'Content-Type': 'application/json' };
const B = `https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents`;
const FLAGS = ['yeverEvents', 'paymentReconciliation', 'abandonmentDetection', 'attributionItem', 'attributionJourney', 'metricsExtended'];
const REFS = ['0000000091', '0000000092', '0000000093'];
const CART = '00000000-0000-4000-8000-000000000091';
const PII = ['ficticio.homolog@example.invalid', '00000000191', '+5500900000000', 'Rua Sintetica', 'Cliente Sintetico', 'PIX-SINTETICO', TOKEN];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = 0, bad = 0;
const check = (c, d) => { if (c) { ok++; console.log('  ✅ ' + d); } else { bad++; console.log('  ❌ ' + d); } };

async function patchFlags(values) {
  const fields = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { booleanValue: v }]));
  const mask = Object.keys(values).map((k) => 'updateMask.fieldPaths=features.' + k).join('&');
  const r = await fetch(`${B}/erp_vr/valeria_web_config?${mask}`, { method: 'PATCH', headers: H, body: JSON.stringify({ fields: { features: { mapValue: { fields } } } }) });
  if (!r.ok) throw new Error('patch flags ' + r.status);
}
async function readFlags() {
  const d = await (await fetch(`${B}/erp_vr/valeria_web_config`, { headers: H })).json();
  const f = (d.fields.features && d.fields.features.mapValue.fields) || {};
  return Object.fromEntries(FLAGS.map((k) => [k, !!(f[k] && f[k].booleanValue)]));
}
const getDoc = async (path) => { const r = await fetch(`${B}/${path}`, { headers: H }); return r.status === 200 ? r.json() : null; };
const del = async (path) => fetch(`${B}/${path}`, { method: 'DELETE', headers: H });
const sv = (d, k) => d && d.fields && d.fields[k] ? (d.fields[k].stringValue ?? d.fields[k].booleanValue ?? d.fields[k].integerValue ?? d.fields[k].mapValue) : undefined;

const order = (ref, over = {}) => ({
  token: TOKEN, event_type: 'order_created', event_id: crypto.randomUUID(), reference: ref, cart_reference: null,
  customer: { name: 'Cliente Sintetico', email: 'ficticio.homolog@example.invalid', phone: '+5500900000000', type: 'F', document: '00000000191', birthday: null },
  status: 'pending_payment', products: [{ product_id: 1, product_title: 'Produto Sintetico', variant_id: 900000001, variant_title: null, quantity: 1, price: 100.0, is_order_bump: 0 }],
  shipping_address: { name: 'Cliente Sintetico', phone: '+5500900000000', address1: 'Rua Sintetica, 0', address2: 'X', city: 'X', province_code: 'SP', country: 'Brazil', country_code: 'BR', zip: '00000000' },
  tracking: { code: null, courier: null }, coupon_code: null, currency: 'BRL', price_initial: 110, price_subtotal: 100, price_shipment: 10, price_coupon_discount: 0, price_shipment_discount: 0, price_offer_discount: 0, price_bxgy_discount: 0, price_payment_discount: 0,
  price_total: 110, price_client_final: 110, payment_method: 'pix', billet_code: null, billet_url: null, pix_code: 'PIX-SINTETICO', pix_url: null, checkout_url: 'https://example.invalid/c', payment_url: 'https://example.invalid/p',
  is_upsell: 0, installments: 1, created_at: '2026-12-10 10:00:00', updated_at: '2026-12-10 10:00:00', utms: { source: 'homolog_sintetico' }, marketing_tracking: [], ...over,
});
const post = async (body) => { const r = await fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, text: await r.text() }; };

(async () => {
  const before = await readFlags();
  console.log(`\n[smoke Yever homolog] ${FN}\n`);
  try {
    // 1. flags desligadas → nada gravado
    await patchFlags({ yeverEvents: false }); await sleep(17000);
    const r0 = await post(order(REFS[0]));
    check(r0.status === 204 && !(await getDoc(`valeria_web_orders/yv_${REFS[0]}`)), 'flag desligada → 204, nada gravado');

    await patchFlags({ yeverEvents: true, paymentReconciliation: true, abandonmentDetection: true, attributionItem: false, attributionJourney: false });
    await sleep(17000); // cache de config de 15 s na Function

    // 2. token inválido
    const r1 = await post(order(REFS[0], { token: 'Q'.repeat(64) }));
    check(r1.status === 401 && !r1.text.includes(TOKEN), 'token inválido → 401, sem eco de token');

    // 3. pedido criado + duplicado
    const ev = order(REFS[0]);
    const r2 = await post(ev), r3 = await post(ev);
    const d1 = await getDoc(`valeria_web_orders/yv_${REFS[0]}`);
    check(r2.status === 200 && sv(d1, 'situacao') === 'pagamento_pendente', 'pedido sintético criado → pagamento_pendente');
    check(r3.status === 200 && /duplicate/.test(r3.text), 'mesmo event_id → duplicado');

    // 4. "pago" sem credencial real → pendente de verificação (indisponível), SEM chamada externa (credencial placeholder)
    const r4 = await post(order(REFS[0], { event_type: 'order_paid', status: 'paid', updated_at: '2026-12-10 10:05:00' }));
    const d2 = await getDoc(`valeria_web_orders/yv_${REFS[0]}`);
    const ver = sv(d2, 'verification');
    check(r4.status === 200 && sv(d2, 'everPaid') === false && ver && ver.fields.state.stringValue === 'indisponivel' && ver.fields.reason.stringValue === 'credencial_formato_invalido', 'pago informado sem credencial real → não vira receita (pendente de verificação)');

    // 5. carrinho abandonado sintético
    const r5 = await post({ token: TOKEN, event_type: 'cart_abandoned', event_id: crypto.randomUUID(), reference: CART, customer: { name: 'Cliente Sintetico', email: 'ficticio.homolog@example.invalid', phone: '+5500900000000', birthday: null }, last_step: 'card_refused', order_status: null, products: [{ product_title: 'Produto Sintetico', variant_id: 900000001, quantity: 1 }], price_total: 100, checkout_url: 'https://example.invalid/c', abandoned_at: '2026-12-10 09:00:00', utms: [] });
    const c1 = await getDoc(`valeria_commerce_carts/yv_${CART}`);
    check(r5.status === 200 && sv(c1, 'cardRefused') === true, 'carrinho abandonado sintético (cartão recusado) registrado');

    // 6. malformado
    check((await post(order(REFS[1], { status: 'xx' }))).status === 400, 'evento malformado → 400');

    // 7. nada pessoal gravado
    const all = JSON.stringify([await getDoc(`valeria_web_orders/yv_${REFS[0]}`), await getDoc(`valeria_commerce_carts/yv_${CART}`)]);
    check(PII.every((p) => !all.includes(p)), 'nenhum dado pessoal nem token gravado');
  } finally {
    // limpeza dos SINTÉTICOS + restauração das flags originais
    for (const r of REFS) await del(`valeria_web_orders/yv_${r}`);
    await del(`valeria_commerce_carts/yv_${CART}`);
    const lq = await (await fetch(`${B}:runQuery`, { method: 'POST', headers: H, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'valeria_commerce_events' }], limit: 500 } }) })).json();
    for (const x of lq.filter((y) => y.document)) { const ref = x.document.fields.reference && x.document.fields.reference.stringValue; if (REFS.includes(ref) || ref === CART) await del(x.document.name.split('/documents/')[1]); }
    const fq = await (await fetch(`${B}:runQuery`, { method: 'POST', headers: H, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'valeria_commerce_failures' }], limit: 500 } }) })).json();
    for (const x of fq.filter((y) => y.document)) await del(x.document.name.split('/documents/')[1]); // só existem falhas deste smoke
    await patchFlags(before);
    const after = await readFlags();
    check(JSON.stringify(after) === JSON.stringify(before), 'flags restauradas ao estado anterior ' + JSON.stringify(after));
    check(!(await getDoc(`valeria_web_orders/yv_${REFS[0]}`)) && !(await getDoc(`valeria_commerce_carts/yv_${CART}`)), 'documentos sintéticos removidos');
    console.log(`\n[smoke] ${ok} ok, ${bad} falha(s)`);
    process.exit(bad ? 1 : 0);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
