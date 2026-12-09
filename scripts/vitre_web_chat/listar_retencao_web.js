#!/usr/bin/env node
/**
 * listar_retencao_web.js — SÓ LEITURA. Lista as conversas do chat do site que já
 * passaram do prazo da política interna de retenção, para exclusão manual com
 * excluir_conversa_web.js (o mesmo efeito do "Apagar esta conversa").
 *
 * Política interna inicial (decisão de 2026-12-09):
 *   - sem contato informado: 6 meses após a última interação  (--dias-anonima, padrão 180)
 *   - com contato informado: 12 meses após a última interação (--dias-contato, padrão 365)
 * Nunca lista: conversas já excluídas, conversas vinculadas a orçamento (orcamentoId)
 * e conversas ainda abertas/aguardando a equipe — essas exigem decisão humana.
 *
 *   node scripts/vitre_web_chat/listar_retencao_web.js --project erp-vrmarcas
 * Não imprime mensagens, nomes, e-mails nem telefones: só "Visitante #N", datas e o comando.
 */
'use strict';
const { execSync } = require('child_process');
const a = process.argv.slice(2);
const arg = (k, d) => (a.includes(k) ? a[a.indexOf(k) + 1] : d);
const PROJECT = arg('--project');
const DIAS_ANON = Number(arg('--dias-anonima', 180));
const DIAS_CONTATO = Number(arg('--dias-contato', 365));
if (!PROJECT) { console.error('Informe --project.'); process.exit(2); }
const tok = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
const H = { Authorization: 'Bearer ' + tok, 'x-goog-user-project': PROJECT, 'Content-Type': 'application/json' };
const ROOT = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const F = ['visitanteNumero', 'ultimaInteracaoEm', 'createdAt', 'email', 'telefoneE164', 'consentimentoContato', 'orcamentoId', 'status', 'exclusaoSolicitadaEm', 'isTeste'];
const val = (f) => (f == null ? null : f.integerValue != null ? Number(f.integerValue) : f.doubleValue != null ? f.doubleValue : f.stringValue != null ? f.stringValue : f.booleanValue != null ? f.booleanValue : f.mapValue ? true : f.nullValue !== undefined ? null : null);

(async () => {
  const r = await (await fetch(`${ROOT}:runQuery`, { method: 'POST', headers: H, body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: 'atendimentos' }],
    where: { fieldFilter: { field: { fieldPath: 'channel' }, op: 'EQUAL', value: { stringValue: 'site' } } },
    select: { fields: F.map((fieldPath) => ({ fieldPath })) },
  } }) })).json();
  const now = Date.now();
  const dia = 86400000;
  const docs = r.filter((x) => x.document).map((x) => Object.fromEntries(F.map((k) => [k, val((x.document.fields || {})[k])])));
  const vencidas = [], revisar = [];
  for (const d of docs) {
    if (d.exclusaoSolicitadaEm) continue;
    const ultima = d.ultimaInteracaoEm || d.createdAt || 0;
    const temContato = !!(d.email || d.telefoneE164 || d.consentimentoContato);
    const limite = (temContato ? DIAS_CONTATO : DIAS_ANON) * dia;
    if (now - ultima < limite) continue;
    const item = { n: d.visitanteNumero, ultima: new Date(ultima).toISOString().slice(0, 10), contato: temContato };
    if (d.orcamentoId || d.status === 'aberto' || d.status === 'aguardando_humano') revisar.push({ ...item, motivo: d.orcamentoId ? 'vinculada a orçamento' : 'ainda aberta' });
    else vencidas.push(item);
  }
  console.log(`[${PROJECT}] ${docs.length} conversas do site; ${vencidas.length} vencidas pela política; ${revisar.length} para revisão humana.`);
  for (const v of vencidas) console.log(`  Visitante #${v.n} — última interação ${v.ultima}${v.contato ? ' (com contato)' : ''}\n    node scripts/vitre_web_chat/excluir_conversa_web.js --project ${PROJECT} --visitante ${v.n} --apply`);
  for (const v of revisar) console.log(`  [revisar] Visitante #${v.n} — ${v.motivo} — última interação ${v.ultima}`);
})();
