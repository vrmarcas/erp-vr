#!/usr/bin/env node
/**
 * deploy_yever_homolog.js — ÚNICO caminho de deploy do webhook Yever na HOMOLOGAÇÃO (Fase 3.1).
 * Publica só functions:yeverhomolog:valeriaYeverWebhook. Não toca hosting, rules, Meta, ponte, vitrewebhomolog.
 * Antes/depois compara updateTime de todas as outras Functions da homologação (devem ficar idênticas).
 */
'use strict';
const { execSync, spawnSync } = require('child_process');
const P = 'erp-vrmarcas-homolog';
const snap = () => Object.fromEntries(JSON.parse(execSync(`gcloud functions list --project ${P} --format=json`, { encoding: 'utf8', maxBuffer: 20e6 })).map((f) => [f.name.split('/').pop(), f.updateTime]));
const before = snap();
// A conta de serviço dedicada fica como atalho "valeria-yever-webhook@" no manifesto versionado; a etapa de acesso aos
// secrets do firebase-tools não expande o atalho → durante o deploy o manifesto recebe o e-mail completo do projeto
// e é restaurado ao final (sempre).
const fs = require('fs'); const path = require('path');
const MAN = path.join(__dirname, '..', '..', 'functions-valeria', 'functions.yaml');
const original = fs.readFileSync(MAN, 'utf8');
if (!original.includes('"serviceAccountEmail": "valeria-yever-webhook@"')) { console.error('manifesto sem a conta dedicada'); process.exit(1); }
fs.writeFileSync(MAN, original.replace('"serviceAccountEmail": "valeria-yever-webhook@"', `"serviceAccountEmail": "valeria-yever-webhook@${P}.iam.gserviceaccount.com"`));
let r;
try {
  r = spawnSync('firebase', ['deploy', '--config', 'firebase-yever-homolog.json', '--project', P, '--only', 'functions:yeverhomolog:valeriaYeverWebhook', '--non-interactive'], { stdio: 'inherit', env: { ...process.env, YEVER_HOMOLOG_WRAPPER: '1' } });
} finally { fs.writeFileSync(MAN, original); }
if (r.status !== 0) { console.error('deploy falhou'); process.exit(r.status || 1); }
const after = snap();
const mudou = Object.keys(before).filter((n) => before[n] !== after[n]);
const novos = Object.keys(after).filter((n) => !(n in before));
console.log('\nFunctions alteradas além do alvo:', mudou.filter((n) => n !== 'valeriaYeverWebhook'));
console.log('Functions novas:', novos);
if (mudou.some((n) => n !== 'valeriaYeverWebhook') || novos.some((n) => n !== 'valeriaYeverWebhook')) { console.error('⛔ ALERTA: outra Function mudou'); process.exit(2); }
console.log('✔ Só valeriaYeverWebhook foi publicada na homologação.');
