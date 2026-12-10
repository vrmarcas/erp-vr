#!/usr/bin/env node
/**
 * verificar_yever_setup.js — conferência SOMENTE LEITURA da integração Yever (Fase 3.1). Nunca escreve nada.
 *
 * Mostra: flags da 3.1 no `features`, existência (só o NOME, nunca o valor) dos secrets YEVER_WEBHOOK_TOKEN e
 * YEVER_API_TOKEN no Secret Manager, se a Function `valeriaYeverWebhook` está publicada, e contagens das coleções
 * da integração (pedidos por situação/verificação, carrinhos, falhas recentes por código).
 *
 * Uso: node scripts/vitre_web_chat/verificar_yever_setup.js --project erp-vrmarcas-homolog|erp-vrmarcas
 */
'use strict';
const { execSync } = require('child_process');
const a = process.argv.slice(2);
const P = a[a.indexOf('--project') + 1];
if (!P || !/^erp-vrmarcas(-homolog)?$/.test(P)) { console.error('Informe --project erp-vrmarcas ou erp-vrmarcas-homolog'); process.exit(2); }
const sh = (c) => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { return ''; } };
const tok = sh('gcloud auth print-access-token');
const H = { Authorization: 'Bearer ' + tok, 'x-goog-user-project': P };
const B = `https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents`;
const KEYS = ['yeverEvents', 'paymentReconciliation', 'attributionItem', 'attributionJourney', 'metricsExtended', 'abandonmentDetection', 'attribution'];

(async () => {
  const cfg = await (await fetch(`${B}/erp_vr/valeria_web_config`, { headers: H })).json();
  const f = (cfg.fields && cfg.fields.features && cfg.fields.features.mapValue && cfg.fields.features.mapValue.fields) || {};
  console.log(`Integração Yever — ${P} (somente leitura)\n\nFlags:`);
  for (const k of KEYS) console.log('  ' + k.padEnd(24) + (f[k] && f[k].booleanValue === true ? 'LIGADA' : 'desligada'));
  const secrets = sh(`gcloud secrets list --project ${P} --format="value(name)"`).split('\n').map((s) => s.split('/').pop());
  console.log('\nSecrets (só existência):');
  for (const s of ['YEVER_WEBHOOK_TOKEN', 'YEVER_API_TOKEN']) console.log('  ' + s.padEnd(24) + (secrets.includes(s) ? 'existe' : 'não existe'));
  const fn = sh(`gcloud functions list --project ${P} --format="value(name)" --filter="name~valeriaYeverWebhook"`);
  console.log('\nFunction valeriaYeverWebhook: ' + (fn ? 'publicada' : 'não publicada'));
  const list = async (col) => { const out = []; let pt = ''; do { const r = await (await fetch(`${B}/${col}?pageSize=300${pt ? '&pageToken=' + pt : ''}`, { headers: H })).json(); out.push(...(r.documents || [])); pt = r.nextPageToken || ''; } while (pt); return out; };
  const val = (d, k) => { const x = d.fields && d.fields[k]; return x ? (x.stringValue ?? x.booleanValue ?? x.integerValue ?? (x.mapValue ? x.mapValue.fields : null)) : null; };
  const orders = (await list('valeria_web_orders')).filter((d) => d.name.split('/').pop().startsWith('yv_'));
  const by = {}; for (const o of orders) { const k = `${val(o, 'situacao')}/${(val(o, 'verification') || {}).state ? val(o, 'verification').state.stringValue : '?'}`; by[k] = (by[k] || 0) + 1; }
  console.log(`\nPedidos Yever registrados: ${orders.length}`); for (const [k, v] of Object.entries(by)) console.log('  ' + k.padEnd(40) + v);
  console.log(`Carrinhos abandonados registrados: ${(await list('valeria_commerce_carts')).length}`);
  const fails = await list('valeria_commerce_failures'); const fc = {};
  for (const d of fails) { const c = val(d, 'code'); fc[c] = (fc[c] || 0) + 1; }
  console.log(`Falhas registradas: ${fails.length}`); for (const [k, v] of Object.entries(fc)) console.log('  ' + k.padEnd(24) + v);
})().catch((e) => { console.error(e.message); process.exit(1); });
