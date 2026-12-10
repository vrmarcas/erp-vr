#!/usr/bin/env node
/**
 * check_openai_key.js — confere a chave OpenAI de produção SEM gasto e SEM exibi-la.
 * Lê o secret do Secret Manager para a memória deste processo, chama GET /v1/models
 * (endpoint gratuito, não gera tokens) e imprime só: status HTTP e quais modelos
 * (gpt-6-luna, gpt-6.1-terra, gpt-5-mini) estão acessíveis. Nunca imprime, grava ou passa a chave como argumento de processo.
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
  const has = (m) => (ids.some((i) => i === m || i.startsWith(m + '-')) ? 'disponível' : 'NÃO listado');
  console.log(`HTTP ${r.status} — chave ${r.status === 200 ? 'válida' : 'NÃO aceita'}; gpt-6-luna ${has('gpt-6-luna')}; gpt-6.1-terra ${has('gpt-6.1-terra')}; gpt-5-mini ${has('gpt-5-mini')} (desativado em 2026-12-11)`);
  process.exit(r.status === 200 ? 0 : 1);
})();
