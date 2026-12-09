#!/usr/bin/env node
/**
 * conhecimento_admin.js — base comercial ADMINISTRÁVEL da ValerIA (documento erp_vr/valeria_web_knowledge), sem painel novo.
 *   list   --project P                         lista assuntos, estado e datas
 *   seed   --project P [--apply]               grava/atualiza as entradas oficiais de conhecimento_oficial.json (dry-run sem --apply)
 *   set    --project P <id> --texto "..." [--apply]   altera o texto de uma entrada (atualiza data; mantém confirmação anterior)
 *   active --project P <id> on|off [--apply]  liga/desliga uma entrada (inativa = a ValerIA deixa de usar)
 * Cada entrada: id, assunto, titulo, texto, palavrasChave, fonte, confirmadoEm, confirmadoPor, ativo, atualizadoEm.
 * Só entradas ATIVAS e com confirmadoEm entram na base; o conteúdo é DADO e nunca sobrescreve as regras de segurança do prompt.
 */
'use strict';
const fs = require('fs'); const path = require('path'); const { execSync } = require('child_process');
const a = process.argv.slice(2); const cmd = a[0]; const P = a[a.indexOf('--project') + 1]; const APPLY = a.includes('--apply');
if (!/^erp-vrmarcas/.test(P || '')) { console.error('Informe --project erp-vrmarcas[-homolog]'); process.exit(2); }
const tok = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
const H = { Authorization: 'Bearer ' + tok, 'x-goog-user-project': P, 'Content-Type': 'application/json' };
const URL = `https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents/erp_vr/valeria_web_knowledge`;
const enc = (v) => v === null || v === undefined ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? { integerValue: String(Math.round(v)) } : typeof v === 'string' ? { stringValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(enc) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };
const dec = (x) => x == null ? null : x.stringValue ?? (x.integerValue != null ? Number(x.integerValue) : undefined) ?? x.booleanValue ?? (x.mapValue ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, v]) => [k, dec(v)])) : x.arrayValue ? (x.arrayValue.values || []).map(dec) : null);
async function load() { const r = await fetch(URL, { headers: H }); if (r.status === 404) return []; const j = await r.json(); return (dec(j.fields.entries) || []); }
async function save(entries) { if (!APPLY) { console.log('(dry-run) use --apply para gravar', entries.length, 'entradas'); return; } const r = await fetch(URL + '?updateMask.fieldPaths=entries&updateMask.fieldPaths=updatedAt', { method: 'PATCH', headers: H, body: JSON.stringify({ fields: { entries: enc(entries), updatedAt: enc(Date.now()) } }) }); console.log(r.ok ? '✔ gravado' : '✖ ' + (await r.text()).slice(0, 200)); }
(async () => {
  const cur = await load();
  if (cmd === 'list') { cur.forEach((e) => console.log((e.ativo === false ? '[inativo] ' : '[ativo]   ') + e.id.padEnd(22) + (e.assunto || '').padEnd(28) + 'confirmado ' + (e.confirmadoEm ? new Date(e.confirmadoEm).toISOString().slice(0, 10) : '—') + ' por ' + (e.confirmadoPor || '—') + ' | atualizado ' + (e.atualizadoEm ? new Date(e.atualizadoEm).toISOString().slice(0, 10) : '—'))); return; }
  if (cmd === 'seed') {
    const seed = JSON.parse(fs.readFileSync(path.join(__dirname, 'conhecimento_oficial.json'), 'utf8')); const now = Date.now(); const by = Object.fromEntries(cur.map((e) => [e.id, e]));
    const next = seed.entries.map((e) => ({ ...e, confirmadoEm: by[e.id]?.confirmadoEm ?? seed.confirmadoEm, confirmadoPor: seed.confirmadoPor, fonte: seed.fonte + (e.fonteExtra ? ' | ' + e.fonteExtra : ''), ativo: by[e.id]?.ativo ?? true, atualizadoEm: now, fonteExtra: undefined }));
    const keep = cur.filter((e) => !next.some((n) => n.id === e.id)); await save([...next, ...keep]); return;
  }
  const id = a[1]; const e = cur.find((x) => x.id === id); if (!e) { console.error('id não encontrado'); process.exit(1); }
  if (cmd === 'set') { e.texto = a[a.indexOf('--texto') + 1]; e.atualizadoEm = Date.now(); await save(cur); return; }
  if (cmd === 'active') { e.ativo = a[2] === 'on'; e.atualizadoEm = Date.now(); await save(cur); return; }
  console.error('comando desconhecido');
})();
