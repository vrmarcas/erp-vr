/**
 * homolog_sequences.js — conversas SEQUENCIAIS (várias mensagens na MESMA sessão)
 * contra a Function de homologação, com GPT-5-mini real e catálogo ao vivo.
 * Ao final lê (somente leitura) os rastros dos turnos da sessão em homolog.
 *
 * Uso: node scripts/vitre_web_chat/homolog_sequences.js <saida.json> <ID[,ID...]>
 * IDs: R (reprodução do teste do Gabriel), A, B, C, D.
 */
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { execSync } = require('child_process');
const FN = 'https://us-central1-erp-vrmarcas-homolog.cloudfunctions.net/valeriaWebChat';
const ORIGIN = 'https://vitredecor.com';
const P = 'erp-vrmarcas-homolog';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SEQ = {
  R: ['Pode me mostrar as opções de porta vinho?', 'Olá, tudo bem?', 'Porta-vinho', 'Estou procurando um presente de até R$ 200. O que você me recomenda?'],
  A: ['Quero um porta-vinho.', 'Qual o mais barato?', 'Agora estou procurando um presente de até R$ 200.', 'Quero algo para organizar perfumes.', 'Qual o mais compacto?'],
  B: ['Quero presentear minha mãe.', 'Meu orçamento é R$ 150.', 'Tem outras opções?', 'Posso comprar três unidades?', 'Consigo desconto?'],
  C: ['Quero um produto personalizado.', 'Quero colocar o nome da minha empresa.', 'Como funciona?', 'Quero falar com uma vendedora.', 'Pode sim: meu nome é Marina Teste e meu WhatsApp é (62) 99999-0000.'],
  D: ['Quero organizar minha maquiagem. O que vocês têm?', 'Qual a diferença entre os dois primeiros?', 'Me fala mais do primeiro.', 'Tem algum parecido, mas mais barato?', 'Está disponível? Quanto fica o frete e em quanto tempo chega em Goiânia?'],
};

async function call(route, { method = 'GET', token, body } = {}) {
  const t0 = Date.now();
  const r = await fetch(FN + route, { method, headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(token ? { 'X-Valeria-Session': token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null), ms: Date.now() - t0 };
}

const dec = (x) => x == null ? null : x.stringValue ?? (x.integerValue != null ? Number(x.integerValue) : undefined) ?? x.doubleValue ?? x.booleanValue ?? (x.arrayValue ? (x.arrayValue.values || []).map(dec) : undefined) ?? (x.mapValue ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, v]) => [k, dec(v)])) : null);

async function traces(token) {
  const tok = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
  const H = { Authorization: `Bearer ${tok}`, 'x-goog-user-project': P, 'Content-Type': 'application/json' };
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const s = await (await fetch(`https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents/valeria_web_sessions/${hash}`, { headers: H })).json();
  const atd = dec(s.fields.atendimentoId);
  const q = await (await fetch(`https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents:runQuery`, { method: 'POST', headers: H, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'valeria_web_turn_traces' }], where: { fieldFilter: { field: { fieldPath: 'atendimentoId' }, op: 'EQUAL', value: { stringValue: atd } } }, limit: 50 } }) })).json();
  const rows = q.filter((r) => r.document).map((r) => Object.fromEntries(Object.entries(r.document.fields).map(([k, v]) => [k, dec(v)]))).sort((a, b) => a.createdAt - b.createdAt);
  return { atendimentoId: atd, rows };
}

(async () => {
  const out = {};
  for (const id of (process.argv[3] || 'R').split(',')) {
    const s = await call('/session', { method: 'POST', body: {} });
    if (s.status !== 201) { out[id] = { erro: s.status + ' ' + JSON.stringify(s.json) }; continue; }
    const token = s.json.token;
    const turnos = [];
    let last = 0;
    for (const m of SEQ[id]) {
      await sleep(3000);
      const r = await call('/message', { method: 'POST', token, body: { text: m, clientMessageId: crypto.randomBytes(8).toString('hex'), pagePath: '/', after: last } });
      const msgs = (r.json && r.json.messages) || [];
      msgs.forEach((x) => { if (x.createdAt > last) last = x.createdAt; });
      const val = msgs.filter((x) => x.from !== 'visitor');
      turnos.push({ visitante: m, status: r.status, latenciaMs: r.ms, aiReplied: r.json && r.json.aiReplied, resposta: val.map((x) => `[${x.from}] ${x.text}`).join('\n'), cartoes: val.flatMap((x) => x.cards || []).map((k) => ({ titulo: k.title, precoCents: k.priceCents, deCents: k.compareAtCents })), offerContact: r.json && r.json.offerContact, estado: r.json && r.json.state });
      console.log(`${id}: ${r.status} ${r.ms}ms — ${m}`);
    }
    await sleep(2000);
    const t = await traces(token);
    out[id] = { atendimentoId: t.atendimentoId, turnos, traces: t.rows.map((x) => ({ stopReason: x.stopReason, guard: x.guardResult, tools: x.tools, costUsd: x.costUsd, durationMs: x.durationMs, debug: x.debug })) };
  }
  fs.writeFileSync(process.argv[2] || 'seq.json', JSON.stringify(out, null, 2));
})();
