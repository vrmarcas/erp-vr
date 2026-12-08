/**
 * app_review_fingerprint.js — impressão digital SOMENTE LEITURA do ambiente
 * do App Review da Meta no projeto erp-vrmarcas-homolog. Rodar ANTES e
 * DEPOIS de qualquer publicação do canal web e comparar (prova de
 * preservação). Nunca imprime segredo nem conteúdo de conversa: só
 * existência, campos de controle, horários de atualização e hashes.
 *
 * Uso: node scripts/vitre_web_chat/app_review_fingerprint.js <saida.json>
 * Credencial: a do gcloud do operador (somente leitura nas APIs usadas).
 */
'use strict';
const { execSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const P = 'erp-vrmarcas-homolog';
const REVIEWER_UID = 'nHVUeCIpuqQ3ulkRTwThs4Tm4O83';
const tok = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
const H = { Authorization: `Bearer ${tok}`, 'x-goog-user-project': P };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
// JSON canônico (chaves ordenadas) — a API não garante ordem dos campos.
const canon = (v) => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;

async function doc(path, pick) {
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents/${path}`, { headers: H });
  if (r.status === 404) return { exists: false };
  const d = await r.json();
  if (d.error) return { error: d.error.status };
  const f = d.fields || {};
  const val = (x) => x && (x.stringValue ?? x.booleanValue ?? x.integerValue ?? x.doubleValue ?? (x.nullValue === null ? null : undefined));
  const out = { exists: true, updateTime: d.updateTime, fieldNames: Object.keys(f).sort(), fieldsHash: sha(JSON.stringify(canon(f))) };
  for (const k of pick || []) out[k] = val(f[k]);
  return out;
}

(async () => {
  const fp = { project: P, takenAt: new Date().toISOString() };
  const fnJson = execSync(`gcloud functions list --project ${P} --format=json`, { encoding: 'utf8', maxBuffer: 20e6 });
  fp.functions = JSON.parse(fnJson).map((f) => ({
    name: f.name.split('/').pop(),
    updateTime: f.updateTime,
    codebase: (f.labels || {})['firebase-functions-codebase'] || 'default',
    versionId: f.versionId || null,
    sourceHash: f.labels && f.labels['firebase-functions-hash'] || null,
  })).sort((a, b) => a.name.localeCompare(b.name));
  const rel = await (await fetch(`https://firebaserules.googleapis.com/v1/projects/${P}/releases/cloud.firestore`, { headers: H })).json();
  fp.firestoreRules = { rulesetName: rel.rulesetName, updateTime: rel.updateTime };
  const hostRel = await (await fetch(`https://firebasehosting.googleapis.com/v1beta1/sites/${P}/channels/live`, { headers: H })).json();
  fp.hostingLive = { releaseName: hostRel.release && hostRel.release.name, releaseTime: hostRel.release && hostRel.release.releaseTime };
  fp.metaConfig = await doc('erp_vr/valeria_meta_config', ['provider', 'autoSendEnabled', 'mode']);
  fp.metaBrainConfig = await doc('erp_vr/valeria_meta_brain_config', ['enabled', 'model', 'mode']);
  fp.reviewerUser = await doc(`erp_vr_usuarios/${REVIEWER_UID}`, ['funcao', 'ativo', 'restritoAoAtendimentoId']);
  fp.demoAtendimento = await doc('atendimentos/demo_meta_app_review', ['channel', 'status', 'modoAtendimento']);
  const pb = await (await fetch(`https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents/valeria_meta_pilot_budget?pageSize=20`, { headers: H })).json();
  fp.pilotBudgetDocs = (pb.documents || []).sort((x, y) => x.name.localeCompare(y.name)).map((d) => ({ id: d.name.split('/').pop(), updateTime: d.updateTime, hash: sha(JSON.stringify(canon(d.fields || {}))) }));
  fp.publicPages = {};
  for (const pg of ['privacidade.html', 'exclusao-de-dados.html', 'termos-de-servico.html', '']) {
    const r = await fetch(`https://${P}.web.app/${pg}`);
    const body = await r.text();
    fp.publicPages['/' + pg] = { status: r.status, sha: sha(body), bytes: body.length };
  }
  fs.writeFileSync(process.argv[2] || 'fingerprint.json', JSON.stringify(fp, null, 2));
  console.log(JSON.stringify({
    functions: fp.functions.length,
    codebases: [...new Set(fp.functions.map((f) => f.codebase))],
    rules: fp.firestoreRules.updateTime,
    hostingLive: fp.hostingLive.releaseTime,
    metaConfig: { provider: fp.metaConfig.provider, autoSendEnabled: fp.metaConfig.autoSendEnabled, mode: fp.metaConfig.mode },
    reviewer: fp.reviewerUser,
    demo: fp.demoAtendimento,
    pilotBudgetDocs: fp.pilotBudgetDocs.length,
    pages: Object.fromEntries(Object.entries(fp.publicPages).map(([k, v]) => [k, v.status])),
  }, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
