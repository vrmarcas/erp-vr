#!/usr/bin/env node
/**
 * prod_web_config.js — configuração e KILL SWITCH do canal web Vitre (erp_vr/valeria_web_config).
 *
 * Padrão: DRY-RUN (só mostra o que faria). Escreve apenas com --apply.
 * Exige --project explícito. Nunca toca flags do ChatVolt/Meta.
 *
 *   show                           mostra a config atual (não há credenciais nela)
 *   init                           cria a config DESLIGADA (falha se já existir)
 *   off                            KILL SWITCH: enabled=false, aiEnabled=false
 *   ai-off                         chat aberto só para atendimento humano (sem IA)
 *   on-supervised                  enabled=true, aiEnabled=true (visitantes reais NUNCA são marcados como teste)
 *   test-key <arquivo>             gera credencial de teste, grava SÓ o hash (testKeyHash) na config e a
 *                                  credencial em <arquivo> (permissão 600, fora do git). Sessões criadas com o
 *                                  header X-Valeria-Test-Key = credencial viram teste; nenhuma outra.
 *   test-key-off                   testKeyHash=null — nenhuma sessão nova pode ser de teste
 *   set <campo>=<json> [...]       ex.: set dailyBudgetBrl=5 'teamHours={"days":[1,2,3,4,5],"start":"09:00","end":"18:00","label":"..."}'
 *
 * Exemplo: node scripts/vitre_web_chat/prod_web_config.js --project erp-vrmarcas off --apply
 */
'use strict';
const { execSync } = require('child_process');
const args = process.argv.slice(2);
const pi = args.indexOf('--project');
const PROJECT = pi >= 0 ? args[pi + 1] : '';
const APPLY = args.includes('--apply');
const pos = args.filter((a, i) => !a.startsWith('--') && (pi < 0 || i !== pi + 1));
const cmd = pos[0];
if (!PROJECT) { console.error('Informe --project explicitamente.'); process.exit(2); }

// Config inicial de produção: canal DESLIGADO, teto R$ 5/dia, horário NÃO configurado (decisão da empresa).
const INIT = {
  enabled: false, aiEnabled: false, model: 'gpt-5-mini',
  dailyBudgetBrl: 5, usdBrlRate: 6.5, perTurnReserveUsd: 0.02,
  storeBaseUrl: 'https://vitredecor.com',
  allowedOrigins: ['https://vitredecor.com', 'https://www.vitredecor.com'],
  maxMessageChars: 600, maxMessagesPerSessionPerDay: 40, minIntervalMsPerSession: 2500,
  maxSessionsPerIpPerHour: 20, maxMessagesPerIpPerHour: 120, maxMessagesGlobalPerMinute: 120,
  historyLimit: 12, testKeyHash: null, sessionTtlHours: 72, debugTraces: false,
};
const PRESETS = {
  off: { enabled: false, aiEnabled: false },
  'ai-off': { enabled: true, aiEnabled: false },
  'on-supervised': { enabled: true, aiEnabled: true, debugTraces: false },
  'test-key-off': { testKeyHash: null },
};
const tok = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/erp_vr/valeria_web_config`;
const H = { Authorization: 'Bearer ' + tok, 'x-goog-user-project': PROJECT, 'Content-Type': 'application/json' };
const enc = (v) => v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v }
  : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : typeof v === 'string' ? { stringValue: v }
  : Array.isArray(v) ? { arrayValue: { values: v.map(enc) } }
  : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };
const dec = (f) => { const [t, v] = Object.entries(f)[0]; if (t === 'mapValue') return Object.fromEntries(Object.entries(v.fields || {}).map(([k, x]) => [k, dec(x)])); if (t === 'arrayValue') return (v.values || []).map(dec); if (t === 'integerValue') return Number(v); return v; };

(async () => {
  const cur = await fetch(BASE, { headers: H });
  const exists = cur.status === 200;
  const current = exists ? Object.fromEntries(Object.entries((await cur.json()).fields || {}).map(([k, v]) => [k, dec(v)])) : null;
  if (cmd === 'show' || !cmd) { console.log(`[${PROJECT}] valeria_web_config:`, exists ? JSON.stringify(current, null, 1) : '(não existe — canal desligado por padrão)'); return; }
  let patch;
  if (cmd === 'init') { if (exists) { console.error('Já existe; use "set"/"off".'); process.exit(1); } patch = INIT; }
  else if (PRESETS[cmd]) patch = PRESETS[cmd];
  else if (cmd === 'test-key') {
    const file = pos[1];
    if (!file) { console.error('Informe o arquivo de saída da credencial.'); process.exit(2); }
    if (!APPLY) { console.log(`[${PROJECT}] DRY-RUN: geraria credencial em ${file} e gravaria testKeyHash.`); return; }
    const crypto = require('crypto'), fs = require('fs');
    const key = 'vtk_' + crypto.randomBytes(32).toString('base64url');
    fs.writeFileSync(file, key, { mode: 0o600, flag: 'wx' });
    patch = { testKeyHash: crypto.createHash('sha256').update(key).digest('hex') };
  }
  else if (cmd === 'set') { patch = {}; for (const kv of pos.slice(1)) { const i = kv.indexOf('='); patch[kv.slice(0, i)] = JSON.parse(kv.slice(i + 1)); } }
  else { console.error('Comando desconhecido.'); process.exit(2); }
  if (cmd === 'on-supervised' && !exists) { console.error('Rode "init" antes.'); process.exit(1); }
  console.log(`[${PROJECT}] ${APPLY ? 'APLICANDO' : 'DRY-RUN (use --apply)'}:`, cmd === 'test-key' ? '{"testKeyHash":"<hash>"}' : JSON.stringify(patch));
  if (!APPLY) return;
  const mask = Object.keys(patch).map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  const r = await fetch(`${BASE}?${mask}${cmd === 'init' ? '&currentDocument.exists=false' : ''}`, { method: 'PATCH', headers: H, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, enc(v)])) }) });
  console.log(r.ok ? '✔ gravado.' : '✖ falhou: HTTP ' + r.status + ' ' + (await r.text()).slice(0, 300));
  process.exit(r.ok ? 0 : 1);
})();
