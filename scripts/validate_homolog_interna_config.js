#!/usr/bin/env node
/**
 * validate_homolog_interna_config.js — Fase 3.7M (2026-10-23).
 *
 * Validação ESTÁTICA (nunca chama a rede/Firebase) de que a configuração
 * de homologação interna está consistente e nunca referencia produção
 * por engano. Roda como passo 2 de scripts/deploy_homolog_interna.sh
 * (nunca executado nesta fase) e pode ser rodado isoladamente a qualquer
 * momento — `node scripts/validate_homolog_interna_config.js`.
 *
 * Checagens:
 *  1. firebase.homolog-interna.json existe, tem a estrutura esperada
 *     (hosting/firestore/functions[valeria]) e nunca menciona
 *     "erp-vrmarcas" (produção) nem "erp-vrmarcas-homolog" (o outro
 *     projeto de homologação) em nenhum campo.
 *  2. .firebaserc continua com "default": "erp-vrmarcas" — nunca
 *     sobrescrito para apontar para homologação interna.
 *  3. index.html declara HOMOLOG_INTERNA_PROJECT_ID_REAL e
 *     HOMOLOG_INTERNA_HOSTNAMES_REAIS coerentes com o projeto esperado.
 *  4. scripts/guard_homolog_interna_project.js e
 *     scripts/guard_no_stale_functions_yaml.js existem e estão
 *     referenciados nos predeploy hooks de firebase.homolog-interna.json.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HOMOLOG_INTERNA_PROJECT_ID = 'erp-vrmarcas-cia-interna';
const PRODUCAO_PROJECT_ID = 'erp-vrmarcas';
const HOMOLOG_ERP_PROJECT_ID = 'erp-vrmarcas-homolog';

let passed = 0, failed = 0;
function check(desc, ok) {
  if (ok) { console.log('  ✅  ' + desc); passed++; }
  else { console.log('  ❌  ' + desc); failed++; }
}

console.log('\n' + '='.repeat(64));
console.log(' validate_homolog_interna_config.js — Fase 3.7M');
console.log('='.repeat(64) + '\n');

// ── 1. firebase.homolog-interna.json ────────────────────────────────────
const configPath = path.join(ROOT, 'firebase.homolog-interna.json');
check('firebase.homolog-interna.json existe', fs.existsSync(configPath));
if (fs.existsSync(configPath)) {
  const raw = fs.readFileSync(configPath, 'utf8');
  const cfg = JSON.parse(raw);
  check('tem bloco "hosting"', !!cfg.hosting);
  check('tem bloco "firestore"', !!cfg.firestore);
  check('tem bloco "functions" com codebase "valeria"', Array.isArray(cfg.functions) && cfg.functions.some((f) => f.codebase === 'valeria'));
  check('tem bloco "functions" com codebase "default" (achado real do pré-deploy — sem isso, deploy seletivo de ciaRegistrarFeedback/ciaClassificarFeedback/ciaGerarCasoRegressao falharia)', Array.isArray(cfg.functions) && cfg.functions.some((f) => f.codebase === 'default'));
  check('NUNCA menciona o projectId de produção ("erp-vrmarcas") em nenhum campo', !raw.includes('"erp-vrmarcas"') && !new RegExp('\\b' + PRODUCAO_PROJECT_ID + '\\.firebaseapp').test(raw));
  check('NUNCA menciona o projectId de homologação do ERP já existente ("erp-vrmarcas-homolog")', !raw.includes(HOMOLOG_ERP_PROJECT_ID));
  check('predeploy de hosting inclui guard_homolog_interna_project.js', JSON.stringify(cfg.hosting && cfg.hosting.predeploy).includes('guard_homolog_interna_project.js'));
  check('predeploy de functions inclui guard_homolog_interna_project.js', Array.isArray(cfg.functions) && cfg.functions.some((f) => JSON.stringify(f.predeploy || []).includes('guard_homolog_interna_project.js')));
  check('predeploy de functions inclui guard_no_stale_functions_yaml.js', Array.isArray(cfg.functions) && cfg.functions.some((f) => JSON.stringify(f.predeploy || []).includes('guard_no_stale_functions_yaml.js')));
}

// ── 2. .firebaserc ────────────────────────────────────────────────────────
const firebasercPath = path.join(ROOT, '.firebaserc');
if (fs.existsSync(firebasercPath)) {
  const rc = JSON.parse(fs.readFileSync(firebasercPath, 'utf8'));
  check('.firebaserc "default" continua apontando para produção ("erp-vrmarcas") — nunca sobrescrito', rc.projects && rc.projects.default === PRODUCAO_PROJECT_ID);
  check('.firebaserc NÃO tem "default" apontando para homolog_interna (deploy nunca pode usar o alias default para isso)', rc.projects && rc.projects.default !== HOMOLOG_INTERNA_PROJECT_ID);
}

// ── 3. index.html ────────────────────────────────────────────────────────
const indexPath = path.join(ROOT, 'index.html');
if (fs.existsSync(indexPath)) {
  const html = fs.readFileSync(indexPath, 'utf8');
  check('index.html declara HOMOLOG_INTERNA_PROJECT_ID_REAL = "' + HOMOLOG_INTERNA_PROJECT_ID + '"', html.includes("HOMOLOG_INTERNA_PROJECT_ID_REAL = '" + HOMOLOG_INTERNA_PROJECT_ID + "'"));
  check('index.html declara os hostnames reais esperados do Hosting de homolog_interna', html.includes(HOMOLOG_INTERNA_PROJECT_ID + '.web.app') && html.includes(HOMOLOG_INTERNA_PROJECT_ID + '.firebaseapp.com'));
}

// ── 4. Scripts de guarda existem ────────────────────────────────────────
check('scripts/guard_homolog_interna_project.js existe', fs.existsSync(path.join(ROOT, 'scripts', 'guard_homolog_interna_project.js')));
check('scripts/guard_no_stale_functions_yaml.js existe', fs.existsSync(path.join(ROOT, 'scripts', 'guard_no_stale_functions_yaml.js')));
check('functions-valeria/functions.yaml NÃO existe (nunca deve ser versionado novamente)', !fs.existsSync(path.join(ROOT, 'functions-valeria', 'functions.yaml')));

console.log('\n' + '='.repeat(64));
console.log(' RESULTADO: ' + passed + ' passed, ' + failed + ' failed');
console.log('='.repeat(64));
if (failed > 0) { console.log('\nConfiguração de homologação interna tem pendências.\n'); process.exit(1); }
console.log('\nConfiguração de homologação interna consistente.\n');
