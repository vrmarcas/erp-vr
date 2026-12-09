#!/usr/bin/env node
/** journeys_real.js — jornadas comerciais completas (multi-turno) em HOMOLOGAÇÃO com GPT-5-mini real. Registra tempo, tokens, chamadas e resposta de cada turno. */
'use strict';
const fs = require('fs'); const { execSync } = require('child_process'); const crypto = require('crypto');
const FN = 'https://us-central1-erp-vrmarcas-homolog.cloudfunctions.net/valeriaWebChat'; const P = 'erp-vrmarcas-homolog';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dec = (x) => x == null ? null : x.stringValue ?? (x.integerValue != null ? Number(x.integerValue) : undefined) ?? x.doubleValue ?? x.booleanValue ?? (x.mapValue ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, v]) => [k, dec(v)])) : x.arrayValue ? (x.arrayValue.values || []).map(dec) : null);
const H0 = { 'Content-Type': 'application/json', Origin: 'https://vitredecor.com' };
async function traces(token) {
  const H = { Authorization: 'Bearer ' + execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim(), 'x-goog-user-project': P, 'Content-Type': 'application/json' };
  const B = `https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents`;
  const s = await (await fetch(`${B}/valeria_web_sessions/${crypto.createHash('sha256').update(token).digest('hex')}`, { headers: H })).json(); const atd = dec(s.fields.atendimentoId);
  const q = await (await fetch(`${B}:runQuery`, { method: 'POST', headers: H, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'valeria_web_turn_traces' }], where: { fieldFilter: { field: { fieldPath: 'atendimentoId' }, op: 'EQUAL', value: { stringValue: atd } } }, limit: 30 } }) })).json();
  const rows = q.filter((x) => x.document).map((x) => Object.fromEntries(Object.entries(x.document.fields).map(([k, v]) => [k, dec(v)]))); const byMsg = {}; rows.forEach((r) => (byMsg[r.messageId] = r));
  const m = await (await fetch(`${B}/atendimentos/${atd}`, { headers: H })).json();
  return { byMsg, atd, atendimento: Object.fromEntries(Object.entries(m.fields || {}).map(([k, v]) => [k, dec(v)])) };
}
async function main() {
  const out = process.argv[2]; const cat = (await (await fetch('https://vitredecor.com/products.json?limit=250')).json()).products;
  const find = (re) => cat.find((p) => re.test(p.title)); const quadro = find(/Quadro Decorativo/i), cosenza = find(/Porta Vinho em Acr[ií]lico Cosenza/i);
  const avi = quadro.variants.find((v) => /avi/i.test(v.title));
  const L = (v, q = 1) => ({ variantId: String(v.id), quantity: q });
  const J = [
    ['J1-nome-presente', [], ['Olá', 'Gabriel', 'Quero dar um presente', 'Até R$ 200']],
    ['J2-quadro-carrinho', [], ['Quero um quadro decorativo', 'Quero a variante Avião, uma unidade. Pode colocar no carrinho?']],
    ['J2b-ver-carrinho', [L(avi)], ['O que tem no meu carrinho?', 'Quero finalizar a compra']],
    ['J3-upsell-complemento-recusa', [], ['Quero o porta vinho Cosenza', 'Tem uma versão melhor? Posso gastar até R$ 300', 'O que combina com ele?', 'Não quero, vou ficar só com o Cosenza']],
    ['J4-personalizacao', [L(avi)], ['Quero outra imagem no quadro, tem como personalizar?', 'Outro, uma imagem de um tênis', 'Quero enviar']],
    ['J5-humano', [], ['Quero falar com uma vendedora, por favor']],
    ['J6-apagar', [], ['Quero apagar minha conversa']],
    ['J7-combinacao-orcamento', [], ['Quero organizar minha penteadeira, tenho R$ 600 no total. Monte uma combinação para mim']],
    ['J8-mais-barato', [], ['Quero um organizador de maquiagem', 'Tem algo mais barato?']],
  ];
  const only = process.argv[3] ? process.argv[3].split(',') : null; const res = [];
  for (const [name, cart, turns] of J) {
    if (only && !only.includes(name.split('-')[0])) continue;
    const s = await (await fetch(FN + '/session', { method: 'POST', headers: H0, body: '{}' })).json(); const tok = s.token; let after = 0; const rec = { name, turns: [] };
    for (const text of turns) {
      await sleep(2800); const cid = 'jr' + Date.now() + Math.random().toString(36).slice(2, 7); const t0 = Date.now();
      const r = await fetch(FN + '/message', { method: 'POST', headers: { ...H0, 'X-Valeria-Session': tok }, body: JSON.stringify({ text, clientMessageId: cid, pagePath: '/collections/all', cart, after }) });
      const j = await r.json(); const ms = Date.now() - t0; const msgs = (j.messages || []); after = Math.max(after, ...msgs.map((m) => m.createdAt || 0));
      const v = msgs.filter((m) => m.from === 'valeria').pop() || {};
      rec.turns.push({ user: text, ms, st: r.headers.get('server-timing'), reason: j.reason, text: v.text, cards: (v.cards || []).map((c) => c.title), proposal: v.cartProposal ? { kind: v.cartProposal.kind, items: v.cartProposal.items.map((i) => i.title + ' x' + i.quantity), total: v.cartProposal.totalCents } : null, action: v.action ? { type: v.action.type, label: v.action.label, url: v.action.url } : null, mid: 'v_' + cid.replace(/^/, '') });
      console.log(name, ms + 'ms', text.slice(0, 40), '→', (v.text || '').slice(0, 70).replace(/\n/g, ' '));
    }
    await sleep(1500); const tr = await traces(tok); rec.atendimento = { nome: tr.atendimento.nome, status: tr.atendimento.status, wa: tr.atendimento.encaminhadoWhatsapp ? { motivo: tr.atendimento.encaminhadoWhatsapp.motivo, produto: tr.atendimento.encaminhadoWhatsapp.produto } : null };
    rec.traces = Object.values(tr.byMsg).sort((a, b) => a.createdAt - b.createdAt).map((t) => ({ stop: t.stopReason, guard: t.guardResult, tools: t.tools, inTok: t.inputTokens, outTok: t.outputTokens, cost: t.costUsd, dur: t.durationMs, calls: t.timings && t.timings.llmCalls }));
    res.push(rec); fs.writeFileSync(out, JSON.stringify(res, null, 1));
  }
  console.log('FIM');
}
main().catch((e) => { console.error(e); process.exit(1); });
