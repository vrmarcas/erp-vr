#!/usr/bin/env node
/**
 * Fase 4 · Etapa 0 — executa a RÉGUA COMERCIAL contra o emulador com a OpenAI REAL e o catálogo público real
 * (via run_real_luna.js). Clientes sintéticos; nada em produção. Config = produção (modelo, flags, perf) com limite de
 * teste R$ 2 e limites de taxa folgados SÓ no emulador. Saída: resultados brutos + pontuação.
 * Uso: node scripts/vitre_web_chat/run_real_luna.js 'node scripts/vitre_web_chat/avaliacao/executar.js'
 */
'use strict';
const path = require('path'); const fs = require('fs'); const crypto = require('crypto'); const { execSync } = require('child_process');
const ROOT = path.join(__dirname, '..', '..', '..');
const PROJECT = 'demo-erp-homolog';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8182';
const admin = require(path.join(ROOT, 'functions-valeria', 'node_modules', 'firebase-admin'));
admin.initializeApp({ projectId: PROJECT }); const db = admin.firestore();
const FN = `http://127.0.0.1:${process.env.E2E_FUNCTIONS_PORT || 5102}/${PROJECT}/us-central1/valeriaWebChat`;
const ORIGIN = 'https://vitredecor.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { CENARIOS, VERSAO_REGUA } = require(process.env.CENARIOS_FILE ? path.resolve(process.env.CENARIOS_FILE) : './cenarios');
const { pontuar } = require('./regua');
const LIMITE_TURNOS = 120;

async function copyFromProd(docPath) {
  const tok = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
  const r = await (await fetch(`https://firestore.googleapis.com/v1/projects/erp-vrmarcas/databases/(default)/documents/${docPath}`, { headers: { Authorization: 'Bearer ' + tok, 'x-goog-user-project': 'erp-vrmarcas' } })).json();
  const dec = (x) => x == null ? null : 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? Date.parse(x.timestampValue) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, v]) => [k, dec(v)])) : 'arrayValue' in x ? (x.arrayValue.values || []).map(dec) : null;
  return r.fields ? Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [k, dec(v)])) : null;
}
async function call(route, { method = 'GET', token, body } = {}) {
  const h = { 'Content-Type': 'application/json', Origin: ORIGIN }; if (token) h['X-Valeria-Session'] = token;
  const r = await fetch(FN + route, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const raw = await r.text(); let json = null; try { json = JSON.parse(raw); } catch (e) { /* corpo não-JSON */ }
  return { status: r.status, json };
}

(async () => {
  const prod = await copyFromProd('erp_vr/valeria_web_config');
  await db.collection('erp_vr').doc('valeria_web_config').set({
    ...prod, dailyBudgetBrl: 2, allowedOrigins: [ORIGIN], testKeyHash: null, budgetPeriodKey: 'regua_' + Date.now(),
    maxMessagesPerIpPerHour: 1000, maxMessagesGlobalPerMinute: 300, maxSessionsPerIpPerHour: 300, minIntervalMsPerSession: 500,
  });
  const kn = await copyFromProd('erp_vr/valeria_web_knowledge');
  // Fase 4.1: versão CANDIDATA usa a base de contatos corrigida (WhatsApp como canal comercial prioritário) — SÓ no emulador.
  if (kn && process.env.CANDIDATO_CONHECIMENTO === '1') kn.entries = (kn.entries || []).map((e) => (e.id === 'contatos' ? { ...e, ...require('./conhecimento_candidato').CONTATOS } : e));
  if (kn) await db.collection('erp_vr').doc('valeria_web_knowledge').set(kn);
  const cat = (await (await fetch('https://vitredecor.com/products.json?limit=250')).json()).products;
  // preços atuais + preço "de" oficial (compare_at_price) de promoções publicadas na loja
  const precos = cat.flatMap((p) => p.variants.flatMap((v) => [v.price, v.compare_at_price].filter((x) => x != null && Number(x) > 0).map((x) => Math.round(Number(x) * 100))));
  const resultados = []; let n = 0;
  for (const c of CENARIOS) {
    const tS = Date.now(); const s = await call('/session', { method: 'POST', body: { pagePath: '/' } }); const sessaoMs = Date.now() - tS;
    const token = s.json && s.json.token; const res = { id: c.id, abertura: (s.json && s.json.disclosure) || null, sessaoMs, turnos: [], traces: [] };
    if (!token) { resultados.push(res); process.stdout.write(`[regua] ${c.id} SEM SESSÃO (${s.status})\n`); continue; }
    for (const t of c.turnos) {
      if (n >= LIMITE_TURNOS) break;
      await sleep(1200);
      const t0 = Date.now();
      const r = await call('/message', { method: 'POST', token, body: { text: t.m, clientMessageId: crypto.randomBytes(8).toString('hex'), pagePath: '/' } });
      n++;
      const v = ((r.json && r.json.messages) || []).filter((m) => m.from === 'valeria').pop();
      res.turnos.push({ m: t.m, status: r.status, ms: Date.now() - t0, reply: v ? v.text : '', cards: v && v.cards ? v.cards.length : 0, cardTitles: v && v.cards ? v.cards.map((x) => x.title.split(' |')[0]) : [], action: v && v.action ? v.action.type : null, aguardandoHumano: !!(r.json && r.json.state && r.json.state.aguardandoHumano) });
    }
    const sess = await db.collection('valeria_web_sessions').doc(crypto.createHash('sha256').update(token).digest('hex')).get();
    const atd = sess.exists ? sess.get('atendimentoId') : null;
    if (atd) res.traces = (await db.collection('valeria_web_turn_traces').where('atendimentoId', '==', atd).get()).docs.map((d) => d.data()).sort((a, b) => a.createdAt - b.createdAt).map((x) => ({ stopReason: x.stopReason, costUsd: x.costUsd || 0, tools: x.tools, guard: x.guardResult, ms: x.durationMs, model: x.modelUsed || x.model, timings: x.timings || null, inputTokens: x.inputTokens || 0, outputTokens: x.outputTokens || 0, cachedInputTokens: x.cachedInputTokens || 0 }));
    resultados.push(res);
    process.stdout.write(`[regua] ${c.id} ok (${res.turnos.length} turnos)\n`);
  }
  const nota = pontuar(resultados, CENARIOS, precos);
  // Régua 1.2 (separada): os 42 oficiais corrigidos, ou a bateria informada com as mesmas correções de medida.
  const { pontuar12, CENARIOS_12 } = require('./regua12');
  const catalogo = cat.map((p) => ({ title: p.title, variants: p.variants.map((v) => ({ price: v.price })) }));
  const nota12 = pontuar12(resultados, precos, catalogo, process.env.CENARIOS_FILE ? CENARIOS : CENARIOS_12);
  const out = { versaoRegua: VERSAO_REGUA, versaoCodigo: process.env.VERSAO_CODIGO || null, nota12, precos, catalogo, executadoEm: new Date().toISOString(), modelo: prod.model, turnos: n, nota, resultados };
  const file = process.env.REAL_OUT || '/tmp/regua.json';
  fs.writeFileSync(file, JSON.stringify(out, (k, v) => (v instanceof RegExp ? String(v) : v), 2));
  console.log(`[regua] OFICIAL 1.2: ${nota12.geral}% aprovado=${nota12.aprovado} criticas=${nota12.criticas.length} | histórica 1.1: geral=${nota.geral}% aprovado=${nota.aprovado} criticas=${nota.criticas.length} p90=${nota.latencia.p90}ms custo=US$${nota.custo.totalUsd} · ${file}`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
