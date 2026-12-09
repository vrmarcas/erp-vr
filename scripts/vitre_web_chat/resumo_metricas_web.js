#!/usr/bin/env node
/**
 * resumo_metricas_web.js — visão básica da Central de Inteligência para o canal web Vitre (SOMENTE LEITURA).
 * Fonte: agregado diário ANÔNIMO `valeria_web_metrics_daily` + `valeria_channel_budget` (consumo de IA) + contagem de atendimentos site.
 * NÃO mostra receita assistida nem conversão: a atribuição de compra concluída ainda não foi comprovada (ver relatório).
 * Uso: node scripts/vitre_web_chat/resumo_metricas_web.js --project erp-vrmarcas[-homolog] [--dias 30]
 */
'use strict';
const { execSync } = require('child_process');
const a = process.argv.slice(2); const P = a[a.indexOf('--project') + 1]; const D = Number(a[a.indexOf('--dias') + 1]) || 30;
if (!P || !/^erp-vrmarcas/.test(P)) { console.error('Informe --project erp-vrmarcas ou erp-vrmarcas-homolog'); process.exit(2); }
const tok = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
const H = { Authorization: 'Bearer ' + tok, 'x-goog-user-project': P, 'Content-Type': 'application/json' };
const B = `https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents`;
const dec = (x) => x == null ? null : x.stringValue ?? (x.integerValue != null ? Number(x.integerValue) : undefined) ?? x.doubleValue ?? x.booleanValue ?? (x.mapValue ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, v]) => [k, dec(v)])) : null);
const list = async (col) => { const r = await (await fetch(`${B}/${col}?pageSize=300`, { headers: H })).json(); return (r.documents || []).map((d) => ({ id: d.name.split('/').pop(), f: Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, dec(v)])) })); };
(async () => {
  const since = new Date(Date.now() - D * 86400e3).toISOString().slice(0, 10);
  const daily = (await list('valeria_web_metrics_daily')).filter((d) => d.id >= since);
  const t = {}; for (const d of daily) for (const [k, v] of Object.entries(d.f.c || {})) t[k] = (t[k] || 0) + v;
  const budget = (await list('valeria_channel_budget')).filter((d) => d.f.channelId === 'web_vitre');
  const usd = budget.reduce((s, d) => s + (d.f.costUsdActual || 0), 0), calls = budget.reduce((s, d) => s + (d.f.calls || 0), 0);
  const atds = await (await fetch(`${B}:runQuery`, { method: 'POST', headers: H, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'atendimentos' }], where: { fieldFilter: { field: { fieldPath: 'channel' }, op: 'EQUAL', value: { stringValue: 'site' } } }, limit: 5000 } }) })).json();
  const docs = atds.filter((x) => x.document).map((x) => Object.fromEntries(Object.entries(x.document.fields || {}).map(([k, v]) => [k, dec(v)])));
  const recentes = docs.filter((d) => (d.createdAt || d.updatedAt || 0) >= Date.now() - D * 86400e3);
  console.log(`Canal web Vitre — últimos ${D} dias (${P})  [somente comprovado; sem receita/conversão]\n`);
  const row = (n, v) => console.log(n.padEnd(46) + String(v ?? 0));
  row('Conversas (atendimentos do site)', recentes.length);
  row('Encaminhamentos para equipe humana', recentes.filter((d) => d.requiresHuman || d.status === 'aguardando_humano').length);
  row('Intenções de WhatsApp (resumo preparado)', t.whatsappIntents);
  row('Produtos recomendados (cartões)', t.recommended);
  row('Propostas de carrinho exibidas', t.proposalsShown);
  row('Adições ao carrinho pelo chat (ações)', t.cartAdds);
  row('  itens adicionados', t.cartAddedItems);
  row('  a partir de cartão / de proposta', `${t.cartAddsFrom_card || 0} / ${t.cartAddsFrom_proposal || 0}`);
  row('Complementos apresentados / aceitos', `${t.complementsShown || 0} / ${t.cartAddsFrom_complement || 0}`);
  row('Upgrades apresentados / aceitos', `${t.upsellsShown || 0} / ${t.cartAddsFrom_upsell || 0}`);
  row('Combinações apresentadas / adicionadas', `${t.combosShown || 0} / ${t.cartAddsFrom_combo || 0}`);
  row('Visualizações do carrinho no chat', t.cartViews);
  row('Checkouts iniciados pelo chat (clique)', t.checkoutClicks);
  row('Recomendações dispensadas', t.dismissed);
  row('Consumo de IA (US$, orçamentos web)', usd.toFixed(4) + ` em ${calls} chamadas`);
  console.log('\nVenda assistida (Web Pixel): ' + (t.assistedOrders ? `${t.assistedOrders} pedido(s) com a marca da ValerIA — NÃO é venda incremental` : 'sem dados (pixel não instalado/validado)'));
})().catch((e) => { console.error(e.message); process.exit(1); });
