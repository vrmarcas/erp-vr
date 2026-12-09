#!/usr/bin/env node
/**
 * perf_experiment.js — compara configurações de velocidade (perf.*) em HOMOLOGAÇÃO com GPT-5-mini real.
 * Mesmos prompts, uma sessão nova por turno (sem histórico acumulado), braços intercalados entre repetições.
 * Mede: tempo total (navegador→resposta), Server-Timing, tokens, chamadas ao modelo, custo e resposta (para revisão de qualidade).
 * Uso: node perf_experiment.js <saida.json> <reps> <armA,armB,...>   (braços: A,B,C — ver ARMS)
 */
'use strict';
const fs = require('fs'); const { execSync } = require('child_process'); const crypto = require('crypto');
const FN = 'https://us-central1-erp-vrmarcas-homolog.cloudfunctions.net/valeriaWebChat'; const P = 'erp-vrmarcas-homolog';
const ARMS = {
  A: { leanTools: false, preSearch: false, effortFirst: 'low', effortAfterTools: 'minimal' },
  B: { leanTools: true, preSearch: true, effortFirst: 'low', effortAfterTools: 'minimal' },
  C: { leanTools: true, preSearch: true, effortFirst: 'minimal', effortAfterTools: 'minimal' },
};
const PROMPTS = [
  ['presente', 'Quero dar um presente'],
  ['porta-vinho', 'Quero um porta-vinho até R$ 300'],
  ['combinacao', 'Quero organizar minha penteadeira, tenho R$ 400 no total. Pode montar uma combinação?'],
  ['comparar', 'Qual a diferença entre o porta vinho Cosenza e o Lyon?'],
  ['upgrade', 'Tem algo mais completo que o porta vinho Cosenza? Posso gastar até R$ 300'],
  ['bandeja', 'Quais as opções de bandeja até R$ 150?'],
];
const out = process.argv[2], reps = Number(process.argv[3] || 1), arms = (process.argv[4] || 'A,B,C').split(',');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tok = () => execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
const dec = (x) => x == null ? null : x.stringValue ?? (x.integerValue != null ? Number(x.integerValue) : undefined) ?? x.doubleValue ?? x.booleanValue ?? (x.mapValue ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, v]) => [k, dec(v)])) : x.arrayValue ? (x.arrayValue.values || []).map(dec) : null);
async function trace(token) {
  const H = { Authorization: 'Bearer ' + tok(), 'x-goog-user-project': P, 'Content-Type': 'application/json' };
  const B = `https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents`;
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const s = await (await fetch(`${B}/valeria_web_sessions/${hash}`, { headers: H })).json(); const atd = dec(s.fields.atendimentoId);
  const q = await (await fetch(`${B}:runQuery`, { method: 'POST', headers: H, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'valeria_web_turn_traces' }], where: { fieldFilter: { field: { fieldPath: 'atendimentoId' }, op: 'EQUAL', value: { stringValue: atd } } }, limit: 5 } }) })).json();
  return q.filter((x) => x.document).map((x) => Object.fromEntries(Object.entries(x.document.fields).map(([k, v]) => [k, dec(v)])))[0] || null;
}
async function setArm(name) {
  execSync(`node scripts/vitre_web_chat/prod_web_config.js --project ${P} set 'perf=${JSON.stringify(ARMS[name])}' --apply`, { stdio: 'ignore' });
  await sleep(20000); // cache de configuração (15 s)
}
async function turn(arm, key, text) {
  const H = { 'Content-Type': 'application/json', Origin: 'https://vitredecor.com' };
  const s = await (await fetch(FN + '/session', { method: 'POST', headers: H, body: '{}' })).json();
  const t0 = Date.now();
  const r = await fetch(FN + '/message', { method: 'POST', headers: { ...H, 'X-Valeria-Session': s.token }, body: JSON.stringify({ text, clientMessageId: 'exp' + Date.now() + Math.random().toString(36).slice(2, 8), pagePath: '/collections/all' }) });
  const j = await r.json(); const ms = Date.now() - t0;
  await sleep(1500);
  const tr = await trace(s.token); const v = (j.messages || []).filter((m) => m.from === 'valeria').pop() || {};
  return { arm, key, ms, serverTiming: r.headers.get('server-timing'), reason: j.reason, text: v.text, cards: (v.cards || []).map((c) => c.title), proposal: v.cartProposal ? v.cartProposal.kind : null, trace: tr && { stopReason: tr.stopReason, guard: tr.guardResult, tools: tr.tools, inTok: tr.inputTokens, outTok: tr.outputTokens, cost: tr.costUsd, dur: tr.durationMs, timings: tr.timings } };
}
(async () => {
  const res = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : [];
  for (let rep = 0; rep < reps; rep++) {
    const order = rep % 2 ? [...arms].reverse() : arms;
    for (const arm of order) {
      await setArm(arm);
      for (const [key, text] of PROMPTS) { const x = await turn(arm, key, text); x.rep = rep; res.push(x); fs.writeFileSync(out, JSON.stringify(res, null, 1)); console.log(arm, rep, key, x.ms + 'ms', x.trace && (x.trace.inTok + '/' + x.trace.outTok), (x.trace && x.trace.tools || []).join(',')); await sleep(2700); }
    }
  }
  console.log('FIM');
})().catch((e) => { console.error(e); process.exit(1); });
