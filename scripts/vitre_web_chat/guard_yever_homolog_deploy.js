#!/usr/bin/env node
/**
 * guard_yever_homolog_deploy.js — trava do codebase "yeverhomolog" (Fase 3.1).
 *  1. Só erp-vrmarcas-homolog (nunca produção).
 *  2. Só pelo wrapper deploy_yever_homolog.js (que fixa --only valeriaYeverWebhook): deploy direto do codebase
 *     publicaria TODAS as funções do manifesto e poderia colidir com os codebases do App Review.
 *  3. A função alvo não pode existir em OUTRO codebase (nunca sobrescreve Meta/ponte/vitrewebhomolog).
 */
'use strict';
const { execSync } = require('child_process');
const HOMOLOG = 'erp-vrmarcas-homolog';
const TARGETS = ['valeriaYeverWebhook'];
const fail = (m) => { console.error('\n⛔ DEPLOY BLOQUEADO (yeverhomolog) — ' + m + '\n'); process.exit(1); };
const project = process.env.GCLOUD_PROJECT || '';
if (project !== HOMOLOG) fail(`destino "${project || '(ausente)'}" não é ${HOMOLOG}.`);
if (process.env.YEVER_HOMOLOG_WRAPPER !== '1') fail('use node scripts/vitre_web_chat/deploy_yever_homolog.js (deploy direto do codebase não é permitido).');
const list = JSON.parse(execSync(`gcloud functions list --project ${HOMOLOG} --format=json`, { encoding: 'utf8', maxBuffer: 20e6 }));
for (const f of list) {
  const name = f.name.split('/').pop();
  const cb = (f.labels || {})['firebase-functions-codebase'] || 'default';
  if (TARGETS.includes(name) && cb !== 'yeverhomolog') fail(`"${name}" já existe no codebase "${cb}".`);
}
const secrets = execSync(`gcloud secrets list --project ${HOMOLOG} --format="value(name)"`, { encoding: 'utf8' }).split('\n').map((s) => s.split('/').pop());
for (const s of ['YEVER_WEBHOOK_TOKEN', 'YEVER_API_TOKEN']) if (!secrets.includes(s)) fail(`secret ${s} não existe na homologação (crie antes; ver YEVER_HOMOLOGACAO_ISOLADA.md).`);
console.log(`✔ guard yeverhomolog: ${HOMOLOG}; alvo ${TARGETS.join(',')}; sem colisão (${list.length} functions verificadas); secrets presentes.`);
