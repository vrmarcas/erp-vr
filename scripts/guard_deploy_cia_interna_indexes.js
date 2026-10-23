#!/usr/bin/env node
/**
 * guard_deploy_cia_interna_indexes.js — Implantação Controlada, Etapa
 * 5AA (2026-10-23).
 *
 * Guard fail-closed, multi-fonte, exclusivo para publicar o índice
 * composto da coleção `mensagens` (achado real da Etapa 5Z) —
 * usado SÓ no bloco `firestore` de `firebase.cia-interna-indexes.json`.
 * Nunca em `firebase.json`/produção, nunca em `firebase.homolog-interna.json`
 * (que continua com os índices de marketing, intocado).
 *
 * Exige SIMULTANEAMENTE (fail-closed se qualquer uma não puder ser
 * comprovada):
 *   1. scripts/guard_worktree_fase2.sh passa.
 *   2. GCLOUD_PROJECT === "erp-vrmarcas-cia-interna", nunca "erp-vrmarcas".
 *   3. Linha de comando REAL do `firebase deploy` ancestral (via `ps`):
 *      --project/--config corretos, e --only é EXATAMENTE
 *      "firestore:indexes" — nunca "firestore" bare (publicaria regras
 *      também, mesmo que este manifesto não declare "rules"), nunca
 *      "firestore:rules", nunca mais de um alvo.
 *   4. branch git atual é a branch autorizada.
 *   5. firebase.cia-interna-indexes.json referencia exatamente
 *      firestore.indexes.cia-interna.json (nunca o firestore.indexes.json
 *      original, que tem índices de marketing) e NÃO declara "rules"/
 *      "hosting"/"functions" em lugar nenhum.
 *   6. firestore.indexes.cia-interna.json contém EXATAMENTE o índice
 *      esperado (collectionGroup "mensagens", campos actorType/createdAt)
 *      — nenhum índice adicional, nenhum de marketing/produção.
 */
'use strict';
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PROJECT_ID_HOMOLOG_INTERNA = 'erp-vrmarcas-cia-interna';
const PROJECT_ID_PRODUCAO = 'erp-vrmarcas';
const CONFIG_ESPERADO = 'firebase.cia-interna-indexes.json';
const INDEXES_FILE_ESPERADO = 'firestore.indexes.cia-interna.json';
const BRANCH_AUTORIZADA = 'feat/meta-whatsapp-cloud-api-fase2';
const ONLY_ESPERADO = 'firestore:indexes';

let falhas = 0;
function fail(msg) { console.error('  ⛔ ' + msg); falhas++; }
function ok(msg) { console.log('  ✅ ' + msg); }

console.log('\n' + '='.repeat(72));
console.log(' guard_deploy_cia_interna_indexes — verificação multi-fonte');
console.log('='.repeat(72));

try {
  const out = execSync('bash scripts/guard_worktree_fase2.sh', { cwd: ROOT, encoding: 'utf8' });
  ok('guard_worktree_fase2.sh: ' + out.trim());
} catch (e) {
  fail('guard_worktree_fase2.sh falhou — ' + (e.stdout || e.stderr || e.message).toString().trim());
}

const gcloudProjectEnv = process.env.GCLOUD_PROJECT || null;
if (gcloudProjectEnv === PROJECT_ID_HOMOLOG_INTERNA) ok('GCLOUD_PROJECT (Firebase CLI) = "' + PROJECT_ID_HOMOLOG_INTERNA + '"');
else fail('GCLOUD_PROJECT = "' + gcloudProjectEnv + '", esperado "' + PROJECT_ID_HOMOLOG_INTERNA + '"');
if (gcloudProjectEnv === PROJECT_ID_PRODUCAO) fail('GCLOUD_PROJECT aponta para PRODUÇÃO — bloqueado incondicionalmente.');
else ok('GCLOUD_PROJECT explicitamente diferente de produção ("' + PROJECT_ID_PRODUCAO + '")');

function comandoFirebaseDeployAncestral() {
  let pid = process.pid;
  for (let i = 0; i < 15; i++) {
    let line;
    try { line = execSync(`ps -ww -o pid=,ppid=,command= -p ${pid}`, { encoding: 'utf8' }).trim(); }
    catch (e) { return null; }
    const m = line.match(/^(\d+)\s+(\d+)\s+(.*)$/);
    if (!m) return null;
    const ppid = parseInt(m[2], 10);
    const command = m[3];
    if (/\bfirebase\b[\s\S]*\bdeploy\b/.test(command) && !/guard_deploy_cia_interna_indexes/.test(command)) return command;
    if (!ppid || ppid === pid || ppid <= 1) return null;
    pid = ppid;
  }
  return null;
}

const cmdLine = comandoFirebaseDeployAncestral();
if (!cmdLine) {
  fail('não foi possível localizar a linha de comando real do `firebase deploy` ancestral — falha segura.');
} else {
  console.log('     linha de comando real encontrada: ' + cmdLine);

  function extrairValorFlag(cmd, flag) {
    const re = new RegExp(flag + '(?:=|\\s+)("[^"]+"|\'[^\']+\'|[^\\s]+)');
    const m = cmd.match(re);
    if (!m) return null;
    return m[1].replace(/^["']|["']$/g, '');
  }

  const projectFlag = extrairValorFlag(cmdLine, '--project');
  const configFlag = extrairValorFlag(cmdLine, '--config');
  const onlyFlag = extrairValorFlag(cmdLine, '--only');

  if (projectFlag === PROJECT_ID_HOMOLOG_INTERNA) ok('--project no comando real = "' + PROJECT_ID_HOMOLOG_INTERNA + '"');
  else fail('--project no comando real = "' + projectFlag + '", esperado "' + PROJECT_ID_HOMOLOG_INTERNA + '"');

  if (configFlag && path.basename(configFlag) === CONFIG_ESPERADO) ok('--config no comando real = "' + configFlag + '"');
  else fail('--config no comando real = "' + configFlag + '", esperado terminar em "' + CONFIG_ESPERADO + '"');

  if (onlyFlag === ONLY_ESPERADO) ok('--only no comando real = "' + ONLY_ESPERADO + '" (exatamente — nunca "firestore" bare, nunca "firestore:rules")');
  else fail('--only no comando real = "' + onlyFlag + '", esperado exatamente "' + ONLY_ESPERADO + '"');
}

let branchReal = null;
try { branchReal = execSync('git branch --show-current', { cwd: ROOT, encoding: 'utf8' }).trim(); }
catch (e) { fail('não foi possível determinar a branch git atual — ' + e.message); }
if (branchReal === BRANCH_AUTORIZADA) ok('branch git atual = "' + BRANCH_AUTORIZADA + '"');
else fail('branch git atual = "' + branchReal + '", esperado "' + BRANCH_AUTORIZADA + '"');

try {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, CONFIG_ESPERADO), 'utf8'));
  const keys = Object.keys(cfg).filter((k) => k !== '_comentario');
  if (keys.length === 1 && keys[0] === 'firestore') ok(CONFIG_ESPERADO + ' declara SÓ o bloco "firestore" (nunca hosting/functions)');
  else fail(CONFIG_ESPERADO + ' declara blocos inesperados: ' + JSON.stringify(keys));

  if (cfg.firestore && cfg.firestore.indexes === INDEXES_FILE_ESPERADO && !cfg.firestore.rules) {
    ok(CONFIG_ESPERADO + ' referencia só "' + INDEXES_FILE_ESPERADO + '", nunca "rules"');
  } else {
    fail(CONFIG_ESPERADO + ' não referencia o arquivo de índices esperado corretamente (encontrado: ' + JSON.stringify(cfg.firestore) + ')');
  }
} catch (e) {
  fail('não foi possível ler/validar ' + CONFIG_ESPERADO + ' — ' + e.message);
}

try {
  const idx = JSON.parse(fs.readFileSync(path.join(ROOT, INDEXES_FILE_ESPERADO), 'utf8'));
  const esperado = {
    indexes: [
      {
        collectionGroup: 'mensagens',
        queryScope: 'COLLECTION',
        fields: [
          { fieldPath: 'actorType', order: 'ASCENDING' },
          { fieldPath: 'createdAt', order: 'DESCENDING' },
        ],
      },
    ],
    fieldOverrides: [],
  };
  if (JSON.stringify(idx) === JSON.stringify(esperado)) {
    ok(INDEXES_FILE_ESPERADO + ' contém EXATAMENTE o índice esperado (mensagens/actorType+createdAt) — nenhum índice adicional, nenhum de marketing/produção.');
  } else {
    fail(INDEXES_FILE_ESPERADO + ' diverge do conteúdo esperado — nunca publicar sem revisão manual. Encontrado: ' + JSON.stringify(idx));
  }
} catch (e) {
  fail('não foi possível ler/validar ' + INDEXES_FILE_ESPERADO + ' — ' + e.message);
}

console.log('='.repeat(72));
if (falhas > 0) {
  console.error('\n⛔ DEPLOY BLOQUEADO — ' + falhas + ' condição(ões) não comprovada(s) acima.');
  console.error('   A política de produção (scripts/guard_deploy_branch.js, firebase.json) não foi alterada.\n');
  process.exit(1);
}
console.log('\n✅ Todas as condições comprovadas — publicação do índice de "mensagens" autorizada.\n');
process.exit(0);
