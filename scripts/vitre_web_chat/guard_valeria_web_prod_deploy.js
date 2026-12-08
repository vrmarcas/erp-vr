#!/usr/bin/env node
/**
 * guard_valeria_web_prod_deploy.js — trava do deploy de PRODUÇÃO do canal web Vitre.
 *
 * Usado SOMENTE por firebase-valeria-web-prod.json, que existe para publicar
 * valeriaWebChat + valeriaWebCatalogSync SEM o postdeploy do
 * firebase-valeria.json (rebind_chatvolt_api_key.sh), que REPUBLICA o webhook
 * do ChatVolt (valeriaWebhookChatvolt). O canal web nunca toca o WhatsApp.
 *
 * Bloqueia se:
 *  1. --project não for explicitamente erp-vrmarcas;
 *  2. o secret dedicado VALERIA_VITRE_OPENAI_API_KEY não existir (só o NOME é
 *     consultado — o valor nunca é lido);
 *  3. valeriaWebChat/valeriaWebCatalogSync já existirem em outro codebase.
 * O --only correto é responsabilidade do operador e está no procedimento:
 *   --only functions:valeria:valeriaWebChat,functions:valeria:valeriaWebCatalogSync
 */
'use strict';
const { execSync } = require('child_process');
const PROD = 'erp-vrmarcas';
const SECRET = 'VALERIA_VITRE_OPENAI_API_KEY';
const MINE = ['valeriaWebChat', 'valeriaWebCatalogSync'];
function fail(m) { console.error('\n⛔ DEPLOY BLOQUEADO (ValerIA Web produção) — ' + m + '\n'); process.exit(1); }

const project = process.env.GCLOUD_PROJECT || '';
if (project !== PROD) fail('destino "' + (project || '(ausente)') + '" — este config só publica em ' + PROD + ' com --project explícito.');

try {
  execSync(`gcloud secrets describe ${SECRET} --project ${PROD} --format="value(name)"`, { stdio: ['ignore', 'pipe', 'pipe'] });
} catch (e) {
  fail(`secret ${SECRET} não existe em ${PROD}. Crie-o antes (procedimento C do relatório).`);
}
const list = JSON.parse(execSync(`gcloud functions list --project ${PROD} --format=json`, { encoding: 'utf8', maxBuffer: 20e6 }));
for (const f of list) {
  const name = f.name.split('/').pop();
  const cb = (f.labels || {})['firebase-functions-codebase'] || 'default';
  if (MINE.includes(name) && cb !== 'valeria') fail(`"${name}" já existe no codebase "${cb}".`);
}
console.log(`✔ guard ValerIA Web produção: destino ${PROD}; secret ${SECRET} existe (valor não lido); sem colisão (${list.length} functions verificadas).`);
console.log('  Lembrete: use --only functions:valeria:valeriaWebChat,functions:valeria:valeriaWebCatalogSync');
