#!/usr/bin/env node
/**
 * check_openai_key.js — confere a chave OpenAI de produção SEM gasto e SEM exibi-la.
 * Lê o secret do Secret Manager para a memória deste processo, chama GET /v1/models
 * (endpoint gratuito, não gera tokens) e imprime só: status HTTP e se gpt-5-mini
 * está acessível. Nunca imprime, grava ou passa a chave como argumento de processo.
 *   node scripts/vitre_web_chat/check_openai_key.js --project erp-vrmarcas
 */
'use strict';
const { execFileSync } = require('child_process');
const a = process.argv.slice(2);
const PROJECT = a.includes('--project') ? a[a.indexOf('--project') + 1] : '';
const SECRET = 'VALERIA_VITRE_OPENAI_API_KEY';
if (!PROJECT) { console.error('Informe --project.'); process.exit(2); }
let key = execFileSync('gcloud', ['secrets', 'versions', 'access', 'latest', '--secret', SECRET, '--project', PROJECT], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
(async () => {
  const r = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer ' + key } });
  key = null;
  const j = await r.json().catch(() => ({}));
  const ids = Array.isArray(j.data) ? j.data.map((m) => m.id) : [];
  console.log(`HTTP ${r.status} — chave ${r.status === 200 ? 'válida' : 'NÃO aceita'}; gpt-5-mini ${ids.some((i) => i.startsWith('gpt-5-mini')) ? 'disponível' : 'NÃO listado (verifique "Allowed models" do projeto)'}`);
  process.exit(r.status === 200 ? 0 : 1);
})();
