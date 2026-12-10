#!/usr/bin/env node
/**
 * resumo_metricas_web.js — indicadores do canal web Vitre / ValerIA (SOMENTE LEITURA, nunca escreve).
 *
 * Fase 3.1:
 *  - exclui conversas de teste (isTeste) e os eventos delas;
 *  - respeita o período pedido, em dias de Brasília (custo de IA inclusive);
 *  - separa conversas (sessões) de eventos (ações);
 *  - mostra "não medido" quando a fonte não existe (nunca zero inventado);
 *  - pedidos/receita só aparecem a partir dos registros da integração Yever (valeria_web_orders yv_*).
 *
 * Fontes: atendimentos (channel=site), valeria_web_events, valeria_web_turn_traces, valeria_channel_budget,
 *         valeria_web_orders (yv_*), valeria_commerce_carts (yv_*). Cálculo: lib/metricas_core.js (puro, testado).
 *
 * Uso: node scripts/vitre_web_chat/resumo_metricas_web.js --project erp-vrmarcas[-homolog] [--dias 30 | --de 2026-12-01 --ate 2026-12-31] [--json]
 */
'use strict';
const { execSync } = require('child_process');
const { computeMetrics, periodo } = require('./lib/metricas_core');

const a = process.argv.slice(2);
const opt = (k) => (a.indexOf(k) >= 0 ? a[a.indexOf(k) + 1] : undefined);
const P = opt('--project');
if (!P || !/^erp-vrmarcas(-homolog)?$/.test(P)) { console.error('Informe --project erp-vrmarcas ou erp-vrmarcas-homolog'); process.exit(2); }
const per = periodo({ dias: opt('--dias'), de: opt('--de'), ate: opt('--ate') });
if (!/^\d{4}-\d{2}-\d{2}$/.test(per.de) || !/^\d{4}-\d{2}-\d{2}$/.test(per.ate) || per.de > per.ate) { console.error('Período inválido'); process.exit(2); }

const tok = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
const H = { Authorization: 'Bearer ' + tok, 'x-goog-user-project': P, 'Content-Type': 'application/json' };
const B = `https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents`;
const dec = (x) => {
  if (x == null) return null;
  if ('stringValue' in x) return x.stringValue;
  if ('integerValue' in x) return Number(x.integerValue);
  if ('doubleValue' in x) return x.doubleValue;
  if ('booleanValue' in x) return x.booleanValue;
  if ('nullValue' in x) return null;
  if ('timestampValue' in x) return Date.parse(x.timestampValue);
  if ('mapValue' in x) return Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, v]) => [k, dec(v)]));
  if ('arrayValue' in x) return (x.arrayValue.values || []).map(dec);
  return null;
};
const docOf = (d) => ({ id: d.name.split('/').pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, dec(v)])) });

// Consulta paginada por cursor, sem limite artificial.
async function query(col, where, orderField) {
  const out = []; let cursor = null;
  for (let i = 0; i < 200; i++) {
    const sq = { from: [{ collectionId: col }], orderBy: [{ field: { fieldPath: orderField }, direction: 'ASCENDING' }], limit: 500 };
    if (where) sq.where = where;
    if (cursor) sq.startAt = { values: [cursor], before: false };
    const r = await (await fetch(`${B}:runQuery`, { method: 'POST', headers: H, body: JSON.stringify({ structuredQuery: sq }) })).json();
    if (!Array.isArray(r)) throw new Error('Firestore: ' + JSON.stringify(r).slice(0, 200));
    const docs = r.filter((x) => x.document).map((x) => x.document);
    out.push(...docs.map(docOf));
    if (docs.length < 500) break;
    const last = docs[docs.length - 1];
    cursor = orderField === '__name__' ? { referenceValue: last.name } : last.fields[orderField];
  }
  return out;
}
const geNum = (field, n) => ({ fieldFilter: { field: { fieldPath: field }, op: 'GREATER_THAN_OR_EQUAL', value: { integerValue: String(Math.floor(n)) } } });
const eqStr = (field, s) => ({ fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: s } } });
async function listPrefix(col, prefix) {
  const out = []; let page = '';
  do {
    const r = await (await fetch(`${B}/${col}?pageSize=300${page ? '&pageToken=' + page : ''}`, { headers: H })).json();
    out.push(...(r.documents || []).map(docOf).filter((d) => d.id.startsWith(prefix)));
    page = r.nextPageToken || '';
  } while (page);
  return out;
}

(async () => {
  // margem de 1 dia antes do início (fuso) — o filtro exato por dia de Brasília é feito no núcleo
  const desdeMs = Date.parse(per.de + 'T03:00:00Z') - 86400e3;
  const [atendimentos, events, traces, budgets, cfgDoc] = await Promise.all([
    query('atendimentos', eqStr('channel', 'site'), '__name__'),
    query('valeria_web_events', geNum('createdAt', desdeMs), 'createdAt'),
    query('valeria_web_turn_traces', geNum('createdAt', desdeMs), 'createdAt'),
    listPrefix('valeria_channel_budget', 'web_vitre__'),
    fetch(`${B}/erp_vr/valeria_web_config`, { headers: H }).then((r) => r.json()).then((d) => (d.fields ? docOf(d) : {})),
  ]);
  const f = cfgDoc.features || {};
  const orders = await listPrefix('valeria_web_orders', 'yv_');
  const carts = await listPrefix('valeria_commerce_carts', 'yv_');
  const m = computeMetrics({
    periodo: per,
    atendimentos, events, traces, budgets,
    orders: f.yeverEvents || orders.length ? orders : null,
    carts: f.abandonmentDetection || carts.length ? carts : null,
  });
  if (a.includes('--json')) { console.log(JSON.stringify(m, null, 2)); return; }
  print(m, P, f);
})().catch((e) => { console.error(e.message); process.exit(1); });

function fmt(v) {
  if (v && typeof v === 'object' && v.medido === false) return `não medido (${v.motivo})`;
  if (v && typeof v === 'object' && 'valor' in v) return String(v.valor) + (v.unidade || '');
  if (v && typeof v === 'object' && 'eventos' in v) return `${v.conversas} conversas · ${v.eventos} eventos`;
  return String(v);
}
const brl = (c) => (c && typeof c === 'object' && c.medido === false) ? fmt(c) : 'R$ ' + ((c && c.valor != null ? c.valor : c) / 100).toFixed(2).replace('.', ',');
function print(m, P, f) {
  const row = (n, v) => console.log('  ' + n.padEnd(48) + v);
  console.log(`Canal web Vitre — ${m.periodo.de} a ${m.periodo.ate} (dias de Brasília) — ${P}`);
  console.log('Somente conversas reais: testes excluídos. Receita só com pagamento confirmado pela Yever.\n');
  console.log('ATENDIMENTO');
  row('Conversas reais', m.atendimento.conversasReais);
  row('  (conversas de teste excluídas)', m.atendimento.conversasTesteExcluidas);
  row('Conversas com intenção comercial', m.atendimento.conversasComIntencaoComercial);
  row('Visitantes que informaram o nome', m.atendimento.visitantesQueInformaramNome);
  row('Encaminhamentos à equipe', m.atendimento.encaminhamentosHumanos);
  row('Pedidos de personalização (resumo p/ WhatsApp)', fmt(m.atendimento.solicitacoesPersonalizacao));
  console.log('\nFUNIL NO CHAT');
  row('Recomendações', fmt(m.funil.recomendacoes));
  row('Cliques em cartões', fmt(m.funil.cliquesEmCartoes));
  row('Adições ao carrinho', fmt(m.funil.adicoesAoCarrinho) + ` · ${m.funil.adicoesAoCarrinho.itens} itens`);
  row('  valor de catálogo adicionado', brl(m.funil.adicoesAoCarrinho.valorCatalogo));
  row('Visualizações do carrinho', fmt(m.funil.visualizacoesDoCarrinho));
  row('Cliques em "Finalizar minha compra"', fmt(m.funil.cliquesFinalizarCompra));
  row('Recomendação → adição (conversas)', fmt(m.funil.conversao.recomendacaoParaAdicao));
  row('Adição → clique finalizar (conversas)', fmt(m.funil.conversao.adicaoParaCliqueCheckout));
  console.log('\nCUSTO DE IA');
  row('Conversas reais (US$)', fmt(m.custo.conversasReaisUsd));
  row('Canal total p/ limite diário (US$)', fmt(m.custo.canalTotalUsd));
  console.log('\nVENDAS (Yever)');
  for (const [k, v] of Object.entries(m.financeiro)) row(k, /Cents$/.test(k) ? brl(v) : fmt(v));
  console.log('\nABANDONO');
  for (const [k, v] of Object.entries(m.abandono)) row(k, fmt(v));
  console.log(`\nFlags: yeverEvents=${!!f.yeverEvents} paymentReconciliation=${!!f.paymentReconciliation} attributionItem=${!!f.attributionItem} attributionJourney=${!!f.attributionJourney} abandonmentDetection=${!!f.abandonmentDetection}`);
  console.log('Receita assistida NÃO é receita incremental nem lucro.');
}
