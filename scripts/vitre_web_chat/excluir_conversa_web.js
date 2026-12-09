#!/usr/bin/env node
/**
 * excluir_conversa_web.js — atende um pedido de exclusão de dados do chat do site
 * feito por um titular pelo canal de contato (quando ele não pode usar
 * "Apagar esta conversa" no próprio chat, ex.: trocou de navegador).
 *
 * Mesmo efeito de forgetWebConversation() (functions-valeria/src/web_channel/
 * web_atendimento_store.ts): apaga mensagens, rastros de turno e eventos; remove
 * contato, consentimento, resumo comercial e contexto; mantém só "Visitante #N
 * (dados excluídos)" e a data. SÓ age em atendimentos channel == "site".
 *
 * Padrão DRY-RUN. Uso:
 *   node scripts/vitre_web_chat/excluir_conversa_web.js --project erp-vrmarcas --visitante 1234 [--apply]
 *   node scripts/vitre_web_chat/excluir_conversa_web.js --project erp-vrmarcas --email cliente@x.com [--apply]
 * Nunca imprime o conteúdo das mensagens.
 */
'use strict';
const { execSync } = require('child_process');
const a = process.argv.slice(2);
const arg = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : null);
const PROJECT = arg('--project');
const APPLY = a.includes('--apply');
if (!PROJECT || (!arg('--visitante') && !arg('--email'))) { console.error('Uso: --project <id> (--visitante N | --email e) [--apply]'); process.exit(2); }
const tok = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
const H = { Authorization: 'Bearer ' + tok, 'x-goog-user-project': PROJECT, 'Content-Type': 'application/json' };
const ROOT = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const q = async (col, field, val) => {
  const v = typeof val === 'number' ? { integerValue: String(val) } : { stringValue: val };
  const r = await (await fetch(`${ROOT}:runQuery`, { method: 'POST', headers: H, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: col }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: v } }, select: { fields: [{ fieldPath: 'channel' }, { fieldPath: 'visitanteNumero' }] } } }) })).json();
  return r.filter((x) => x.document).map((x) => x.document);
};
const del = async (name) => { const r = await fetch(`https://firestore.googleapis.com/v1/${name}`, { method: 'DELETE', headers: H }); if (!r.ok) throw new Error('DELETE ' + r.status); };
(async () => {
  let atds = arg('--visitante') ? await q('atendimentos', 'visitanteNumero', Number(arg('--visitante'))) : await q('atendimentos', 'email', arg('--email'));
  atds = atds.filter((d) => d.fields && d.fields.channel && d.fields.channel.stringValue === 'site');
  if (!atds.length) { console.log('Nenhum atendimento do canal site encontrado.'); return; }
  for (const d of atds) {
    const id = d.name.split('/').pop();
    const msgs = []; let pageToken = '';
    do { const r = await (await fetch(`${ROOT}/atendimentos/${id}/mensagens?pageSize=300&mask.fieldPaths=createdAt${pageToken ? '&pageToken=' + pageToken : ''}`, { headers: H })).json(); (r.documents || []).forEach((m) => msgs.push(m.name)); pageToken = r.nextPageToken || ''; } while (pageToken);
    const traces = await q('valeria_web_turn_traces', 'atendimentoId', id);
    const events = await q('valeria_web_events', 'atendimentoId', id);
    const n = d.fields.visitanteNumero ? Number(d.fields.visitanteNumero.integerValue) : null;
    console.log(`${APPLY ? 'EXCLUINDO' : 'DRY-RUN'} ${id} (Visitante #${n}): ${msgs.length} mensagens, ${traces.length} rastros, ${events.length} eventos`);
    if (!APPLY) continue;
    for (const name of [...msgs, ...traces.map((t) => t.name), ...events.map((e) => e.name)]) await del(name);
    const now = Date.now();
    const set = { nome: { stringValue: n ? `Visitante #${n} (dados excluídos)` : 'Visitante (dados excluídos)' }, email: { nullValue: null }, telefoneE164: { nullValue: null }, resumo: { nullValue: null }, ultimaMensagem: { stringValue: '[conversa excluída pela equipe a pedido do titular]' }, exclusaoSolicitadaEm: { integerValue: String(now) }, exclusaoPor: { stringValue: 'equipe' }, status: { stringValue: 'resolvido' }, requiresHuman: { booleanValue: false }, naoLidas: { integerValue: '0' }, updatedAt: { integerValue: String(now) } };
    const removed = ['consentimentoContato', 'contatoInformadoEm', 'resumoComercial', 'webContext', 'encaminhadoWhatsapp'];
    const mask = [...Object.keys(set), ...removed].map((k) => 'updateMask.fieldPaths=' + k).join('&');
    const r = await fetch(`${ROOT}/atendimentos/${id}?${mask}`, { method: 'PATCH', headers: H, body: JSON.stringify({ fields: set }) });
    console.log(r.ok ? '  ✔ excluído.' : '  ✖ falhou HTTP ' + r.status);
  }
})().catch((e) => { console.error('✖', e.message); process.exit(1); });
