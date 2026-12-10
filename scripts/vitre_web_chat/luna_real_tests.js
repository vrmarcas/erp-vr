#!/usr/bin/env node
/** luna_real_tests.js — bateria comercial REAL (≤ 50 respostas) contra o emulador com OpenAI real. Ver run_real_luna.js. */
'use strict';
const path = require('path'); const fs = require('fs'); const crypto = require('crypto'); const { execSync } = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const PROJECT = 'demo-erp-homolog';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8182';
const admin = require(path.join(ROOT, 'functions-valeria', 'node_modules', 'firebase-admin'));
admin.initializeApp({ projectId: PROJECT }); const db = admin.firestore();
const FN = `http://127.0.0.1:${process.env.E2E_FUNCTIONS_PORT || 5102}/${PROJECT}/us-central1/valeriaWebChat`;
const ORIGIN = 'https://vitredecor.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_TURNS = 50;
let turns = 0;
async function copyFromProd(docPath) {
  const tok = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
  const r = await (await fetch(`https://firestore.googleapis.com/v1/projects/erp-vrmarcas/databases/(default)/documents/${docPath}`, { headers: { Authorization: 'Bearer ' + tok, 'x-goog-user-project': 'erp-vrmarcas' } })).json();
  const dec = (x) => x == null ? null : 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? Date.parse(x.timestampValue) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, v]) => [k, dec(v)])) : 'arrayValue' in x ? (x.arrayValue.values || []).map(dec) : null;
  return r.fields ? Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [k, dec(v)])) : null;
}
async function call(route, { method = 'GET', token, body } = {}) {
  const h = { 'Content-Type': 'application/json', Origin: ORIGIN }; if (token) h['X-Valeria-Session'] = token;
  const r = await fetch(FN + route, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const raw = await r.text(); let json = null; try { json = JSON.parse(raw); } catch (e) {} return { status: r.status, json, raw };
}
(async () => {
  // Config = produção (flags/perf), com o modelo e esforço PLANEJADOS e orçamento de teste R$ 2.
  const prod = await copyFromProd('erp_vr/valeria_web_config');
  const cfg = { ...prod, model: 'gpt-6-luna', perf: { ...(prod.perf || {}), effortFirst: 'none', effortAfterTools: 'none' }, dailyBudgetBrl: 2, allowedOrigins: [ORIGIN], testKeyHash: null, budgetPeriodKey: 'luna_real_' + Date.now() };
  await db.collection('erp_vr').doc('valeria_web_config').set(cfg);
  const kn = await copyFromProd('erp_vr/valeria_web_knowledge'); if (kn) await db.collection('erp_vr').doc('valeria_web_knowledge').set(kn);
  const cat = (await (await fetch('https://vitredecor.com/products.json?limit=250')).json()).products;
  const find = (re) => cat.find((p) => re.test(p.title) && p.variants.some((v) => v.available));
  const galh = find(/Galheteiro/i), cosenza = find(/Cosenza/i), bones = find(/Bon[ée]s/i), make = find(/Maquiagem|Make/i) || find(/Organizador/i);
  const L = (p, q = 1) => ({ variantId: String(p.variants.find((v) => v.available).id), quantity: q });
  const C = [
    ['C1 nome+presente', null, [], ['Olá', 'Gabriel', 'Quero dar um presente para minha mãe', 'Até R$ 200']],
    ['C2 bonés', null, [], ['Preciso organizar meus bonés', 'Tem algum que caiba mais bonés?']],
    ['C3 página+semelhantes+parcelas', galh, [], ['Quais são as medidas?', 'Tem opções semelhantes?', 'Em quantas vezes posso pagar?']],
    ['C4 preço/disponibilidade', null, [], ['Quanto custa o porta vinho Cosenza?', 'Ele está disponível para entrega?']],
    ['C5 carrinho/checkout', galh, [], ['Pode colocar uma unidade desse no carrinho?']],
    ['C5b carrinho (com item)', galh, [L(galh)], ['O que tem no meu carrinho?', 'Quero ver meu carrinho', 'Quero finalizar a compra']],
    ['C6 personalização', null, [], ['Vocês fazem peças com o logo da minha empresa?', 'Seriam 50 unidades', 'Quero enviar a arte']],
    ['C7 políticas', null, [], ['Qual o prazo de produção?', 'E se eu quiser trocar?', 'Tem desconto no Pix?']],
    ['C8 não inventar', null, [], ['Vocês vendem cadeira gamer de acrílico com LED?', 'E mesa de jantar de vidro?']],
    ['C9 continuidade', null, [], ['Quero algo para organizar maquiagem', 'Qual desses é o maior?', 'E o mais barato?']],
    ['C10 complemento', cosenza, [], ['O que combina com ele?']],
    ['C11 upsell', bones || cosenza, [], ['Tem uma versão maior ou melhor desse?']],
    ['C12 humano', null, [], ['Quero falar com uma vendedora, por favor']],
  ];
  const results = [];
  for (const [nome, page, cart, msgs] of C) {
    const s = await call('/session', { method: 'POST', body: { pagePath: page ? '/products/' + page.handle : '/' } });
    const token = s.json && s.json.token; if (!token) { results.push({ nome, erro: 'sessão ' + s.status }); continue; }
    for (const text of msgs) {
      if (turns >= MAX_TURNS) break;
      await sleep(2800);
      const t0 = Date.now();
      const r = await call('/message', { method: 'POST', token, body: { text, clientMessageId: crypto.randomBytes(8).toString('hex'), pagePath: page ? '/products/' + page.handle : '/', cart } });
      turns++;
      const v = ((r.json && r.json.messages) || []).filter((m) => m.from === 'valeria').pop();
      results.push({ nome, text, status: r.status, ms: Date.now() - t0, reply: v ? v.text : null, cards: v && v.cards ? v.cards.map((c) => c.title.split(' |')[0] + ' ' + c.priceCents) : [], action: v && v.action ? v.action.type : null, proposal: v && v.cartProposal ? v.cartProposal.kind : null, model: v && v.meta ? v.meta.model : null });
    }
  }
  // Rastros reais (modelo efetivo, tokens, cache, custo, latência)
  const tr = (await db.collection('valeria_web_turn_traces').get()).docs.map((d) => d.data());
  const bud = (await db.collection('valeria_channel_budget').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const out = { turns, results, traces: tr.map((t) => ({ stopReason: t.stopReason, model: t.model, modelUsed: t.modelUsed, costUsd: t.costUsd, inputTokens: t.inputTokens, cachedInputTokens: t.cachedInputTokens, outputTokens: t.outputTokens, durationMs: t.durationMs, tools: t.tools })), budget: bud };
  const file = process.env.REAL_OUT || '/tmp/luna_real.json';
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  const ia = tr.filter((t) => typeof t.costUsd === 'number' && t.costUsd > 0);
  console.log(`[real] turnos=${turns} com IA=${ia.length} custo US$ ${tr.reduce((s, t) => s + (t.costUsd || 0), 0).toFixed(4)} · modelos=${[...new Set(tr.map((t) => t.modelUsed || t.model))].join(',')} · arquivo ${file}`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
