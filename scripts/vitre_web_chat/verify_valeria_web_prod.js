#!/usr/bin/env node
/**
 * verify_valeria_web_prod.js — verificação pós-deploy (somente leitura) do canal web em produção.
 *  1. valeriaWebChat tem o secret VALERIA_VITRE_OPENAI_API_KEY vinculado (só o nome da chave);
 *  2. GET /status responde e mostra o estado do kill switch (sem chamar IA);
 *  3. valeriaWebhookChatvolt (WhatsApp) continua com os 3 secrets vinculados e NÃO foi republicado agora.
 * Nunca imprime valor de credencial. Uso: node verify_valeria_web_prod.js [--project erp-vrmarcas]
 */
'use strict';
const { execSync } = require('child_process');
const PROJECT = (process.argv.includes('--project') ? process.argv[process.argv.indexOf('--project') + 1] : process.env.GCLOUD_PROJECT) || 'erp-vrmarcas';
const REGION = 'us-central1';
let bad = 0;
const ok = (c, m) => { console.log((c ? '✔ ' : '✖ ') + m); if (!c) bad++; };
function describe(fn) {
  return JSON.parse(execSync(`gcloud functions describe ${fn} --project ${PROJECT} --region ${REGION} --format=json`, { encoding: 'utf8' }));
}
(async () => {
  const web = describe('valeriaWebChat');
  const keys = (web.secretEnvironmentVariables || []).map((s) => s.key);
  ok(keys.includes('VALERIA_VITRE_OPENAI_API_KEY'), 'valeriaWebChat: secret VALERIA_VITRE_OPENAI_API_KEY vinculado');
  ok(!keys.some((k) => /META|CHATVOLT|BEARER/.test(k)), 'valeriaWebChat: nenhum secret de Meta/ChatVolt vinculado');
  const url = (web.httpsTrigger && web.httpsTrigger.url) || `https://${REGION}-${PROJECT}.cloudfunctions.net/valeriaWebChat`;
  const r = await fetch(url + '/status');
  const j = await r.json().catch(() => ({}));
  ok(r.status === 200 && j.ok === true, `GET /status → HTTP ${r.status}; enabled=${j.enabled} aiEnabled=${j.aiEnabled}`);
  if (j.enabled) console.log('  ⚠ canal LIGADO — esperado apenas após a ativação supervisionada.');
  // Fase 5 (descontinuação do ChatVolt): o webhook legado pode já ter sido excluído com autorização. Se ainda
  // existir, a publicação do chat não pode tê-lo alterado; se não existir, isso não é falha do chat do site.
  let cv = null;
  try { cv = describe('valeriaWebhookChatvolt'); } catch (e) { console.log('  ℹ ChatVolt webhook não existe (descontinuado) — nada a verificar.'); }
  if (cv) {
    const cvKeys = (cv.secretEnvironmentVariables || []).map((s) => s.key);
    ok(['CHATVOLT_API_KEY', 'VALERIA_BEARER_SECRET', 'VALERIA_BEARER_SECRET_PREV'].every((k) => cvKeys.includes(k)), 'ChatVolt webhook: 3 secrets continuam vinculados');
    const upd = Date.parse(cv.updateTime || 0);
    ok(Date.now() - upd > 10 * 60_000, `ChatVolt webhook não republicado agora (última atualização ${cv.updateTime})`);
  }
  console.log(bad ? `\n✖ ${bad} verificação(ões) falharam.` : '\n✔ Pós-deploy OK.');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('✖ verificação falhou:', e.message); process.exit(1); });
