/**
 * dev_stack.js — ambiente LOCAL para ver e testar o widget no navegador:
 * Emulator (via run_e2e.js) + modelo roteirizado local + loja local com o
 * snapshot real + servidor estático em http://localhost:5055/demo.html.
 * Uso: node scripts/vitre_web_chat/run_e2e.js "node scripts/vitre_web_chat/dev_stack.js"
 * Encerra sozinho após DEV_STACK_MINUTES (padrão 25).
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const admin = require(path.join(ROOT, 'functions', 'node_modules', 'firebase-admin'));
if (!admin.apps.length) admin.initializeApp({ projectId: 'demo-erp-homolog' });
const { startFakeOpenAI, startFakeShopify } = require('./fake_servers');

(async () => {
  // Portas alternativas (E2E_CONFIG=web-alt) quando outro emulador ocupa as padrão.
  await startFakeOpenAI(Number(process.env.E2E_FAKE_OPENAI_PORT || 18089));
  await startFakeShopify(Number(process.env.E2E_FAKE_SHOP_PORT || 18090));
  const db = admin.firestore();
  await db.collection('erp_vr').doc('valeria_web_config').set({ enabled: true, aiEnabled: true, allowedOrigins: ['http://localhost:5055', 'https://vitredecor.com'], minIntervalMsPerSession: 800, whatsappNumber: '5562900000000', features: { cartAdd: true, cartView: true, complements: true, upsell: true, combos: true, metrics: true } });
  await db.collection('erp_vr_usuarios').doc('e2e_web_vitre_comercial').set({ nome: 'Bruna Vendas', funcao: 'comercial', ativo: 1 });
  // ── Loja SIMULADA (mesma origem do widget): Ajax Cart API como a da Shopify, carrinho por cookie ───────────
  const products = JSON.parse(fs.readFileSync(path.join(ROOT, 'functions-valeria', 'src', '__tests__', 'fixtures', 'vitre_products_raw.json'), 'utf8')).products;
  const byHandle = new Map(products.map((p) => [p.handle, p]));
  const variantIndex = new Map(); products.forEach((p) => p.variants.forEach((v) => variantIndex.set(String(v.id), { p, v })));
  const overrides = { price: new Map(), soldout: new Set() }; // cenários M (indisponível) e N (preço mudou)
  const carts = new Map(); let seq = 0;
  const cents = (v) => overrides.price.has(String(v.id)) ? overrides.price.get(String(v.id)) : Math.round(Number(v.price) * 100);
  const avail = (v) => v.available && !overrides.soldout.has(String(v.id));
  const cartOf = (req, res) => { let id = (/vcart=(\w+)/.exec(req.headers.cookie || '') || [])[1]; if (!id || !carts.has(id)) { id = 'c' + (++seq) + Date.now().toString(36); carts.set(id, []); res.setHeader('Set-Cookie', `vcart=${id}; Path=/`); } return carts.get(id); };
  const cartJson = (lines) => { const items = lines.map((l, i) => { const { p, v } = variantIndex.get(String(l.id)); const price = cents(v); return { id: Number(l.id), variant_id: Number(l.id), key: l.key, quantity: l.quantity, properties: l.properties || {}, product_title: p.title, title: p.title, variant_title: v.title, price, final_price: price, line_price: price * l.quantity, final_line_price: price * l.quantity, image: (p.images && p.images[0] && p.images[0].src) || null, url: '/products/' + p.handle }; }); const total = items.reduce((a, i) => a + i.final_line_price, 0); return { token: 'tok_secret_cart', note: null, attributes: {}, original_total_price: total, total_price: total, total_discount: 0, item_count: items.reduce((a, i) => a + i.quantity, 0), items, items_subtotal_price: total, currency: 'BRL' }; };
  const readBody = (req) => new Promise((r) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => r(d)); });
  const sendJson = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const files = { '/demo.html': [path.join(__dirname, 'demo.html'), 'text/html'], '/vitre-chat/vitre-chat.js': [path.join(ROOT, 'vitre-chat', 'vitre-chat.js'), 'application/javascript'] };
  http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); const pth = u.pathname;
    if (pth === '/cart.js') return sendJson(res, 200, cartJson(cartOf(req, res)));
    if (pth === '/cart/add.js' && req.method === 'POST') {
      const lines = cartOf(req, res); const body = JSON.parse((await readBody(req)) || '{}');
      for (const it of body.items || []) {
        const hit = variantIndex.get(String(it.id));
        if (!hit) return sendJson(res, 422, { status: 422, message: 'Cart Error', description: 'Cannot find variant' });
        if (!avail(hit.v)) return sendJson(res, 422, { status: 422, message: 'Cart Error', description: `The product '${hit.p.title}' is already sold out.` });
      }
      for (const it of body.items || []) { const props = it.properties || {}; const ex = lines.find((l) => String(l.id) === String(it.id) && JSON.stringify(l.properties || {}) === JSON.stringify(props)); if (ex) ex.quantity += it.quantity; else lines.push({ id: it.id, quantity: it.quantity, properties: props, key: it.id + ':' + Math.random().toString(36).slice(2, 8) }); }
      return sendJson(res, 200, { items: body.items });
    }
    if (pth === '/cart/change.js' && req.method === 'POST') {
      const lines = cartOf(req, res); const body = JSON.parse((await readBody(req)) || '{}');
      const i = lines.findIndex((l) => l.key === body.id || String(l.id) === String(body.id));
      if (i < 0) return sendJson(res, 400, { status: 400, message: 'Cart Error', description: 'item not in cart' });
      if (body.quantity <= 0) lines.splice(i, 1); else lines[i].quantity = body.quantity;
      return sendJson(res, 200, cartJson(lines));
    }
    const pm = /^\/products\/([\w.-]+)\.js$/.exec(pth);
    if (pm) { const p = byHandle.get(pm[1]); if (!p) return sendJson(res, 404, {}); return sendJson(res, 200, { id: p.id, handle: p.handle, title: p.title, variants: p.variants.map((v) => ({ id: v.id, title: v.title, price: cents(v), available: avail(v) })) }); }
    if (pth === '/__test/price') { overrides.price.set(u.searchParams.get('variant'), Number(u.searchParams.get('cents'))); return sendJson(res, 200, { ok: true }); }
    if (pth === '/__test/soldout') { overrides.soldout.add(u.searchParams.get('variant')); return sendJson(res, 200, { ok: true }); }
    if (pth === '/__test/reset') { overrides.price.clear(); overrides.soldout.clear(); carts.clear(); return sendJson(res, 200, { ok: true }); }
    if (pth === '/__test/ids') { const s1 = products.find((p) => p.variants.length === 1 && p.variants[0].available); const m1 = products.find((p) => p.variants.length > 1); return sendJson(res, 200, { single: { id: s1.id, handle: s1.handle, variant: s1.variants[0].id }, multi: { id: m1.id, handle: m1.handle, variants: m1.variants.map((v) => v.id) } }); }
    if (pth === '/checkout' || pth === '/cart') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(`<h1>${pth === '/checkout' ? 'CHECKOUT OFICIAL DA SHOPIFY (simulado)' : 'Página do carrinho (simulada)'}</h1>`); }
    const f = files[pth] || files['/demo.html'];
    res.writeHead(200, { 'Content-Type': f[1] + '; charset=utf-8' });
    const fp = process.env.E2E_FUNCTIONS_PORT;
    res.end(fp && f[1] === 'text/html' ? fs.readFileSync(f[0], 'utf8').replace('127.0.0.1:5001/', `127.0.0.1:${fp}/`) : fs.readFileSync(f[0]));
  }).listen(5055);
  console.log('DEV_STACK_READY http://localhost:5055/demo.html');
  setTimeout(() => process.exit(0), Number(process.env.DEV_STACK_MINUTES || 25) * 60000);
})();
