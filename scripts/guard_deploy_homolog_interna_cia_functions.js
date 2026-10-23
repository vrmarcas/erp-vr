#!/usr/bin/env node
/**
 * guard_deploy_homolog_interna_cia_functions.js — Implantação Controlada,
 * Etapa 5F (2026-10-23).
 *
 * Substitui guard_deploy_homolog_interna_functions.js APENAS para o novo
 * codebase `cia_interna` (functions-cia-interna/) — criado porque
 * publicar qualquer função do codebase `default` (functions/) força o
 * Firebase CLI a analisar functions/src/index.ts inteiro, inclusive
 * metaAds.ts::defineSecret, e falhou na Etapa 5E contra um projeto sem
 * Secret Manager habilitada. O codebase `cia_interna` nunca importa esse
 * barrel — só as 3 funções administrativas da Central.
 *
 * Mesma política multi-fonte das Rules/Functions anteriores. Única
 * mudança de conteúdo: a lista de funções autorizadas é só as 3 do
 * codebase `cia_interna` — nunca `default` nem `valeria` (essas 2
 * continuam sob guard_deploy_branch.js, exigindo master, intocadas).
 */
'use strict';
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PROJECT_ID_HOMOLOG_INTERNA = 'erp-vrmarcas-cia-interna';
const PROJECT_ID_PRODUCAO = 'erp-vrmarcas';
const CONFIG_ESPERADO = 'firebase.homolog-interna.json';
const BRANCH_AUTORIZADA = 'feat/meta-whatsapp-cloud-api-fase2';
const CODEBASE_ESPERADO = 'cia_interna';
const FUNCOES_AUTORIZADAS = ['ciaRegistrarFeedback', 'ciaClassificarFeedback', 'ciaGerarCasoRegressao'];

let falhas = 0;
function fail(msg) { console.error('  ⛔ ' + msg); falhas++; }
function ok(msg) { console.log('  ✅ ' + msg); }

console.log('\n' + '='.repeat(72));
console.log(' guard_deploy_homolog_interna_cia_functions — verificação multi-fonte');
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
    if (/\bfirebase\b[\s\S]*\bdeploy\b/.test(command) && !/guard_deploy_homolog_interna_cia_functions/.test(command)) return command;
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

  const onlyLista = onlyFlag ? onlyFlag.split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (onlyLista.length === 0) {
    fail('--only ausente ou vazio — nunca autoriza deploy sem --only explícito.');
  } else {
    let todasValidas = true;
    for (const token of onlyLista) {
      const m = token.match(/^functions:([A-Za-z0-9_]+):([A-Za-z0-9_]+)$/);
      if (!m) { fail('token "' + token + '" em --only não tem o formato "functions:<codebase>:<nome>" — rejeitado.'); todasValidas = false; continue; }
      const [, codebase, nome] = m;
      if (codebase !== CODEBASE_ESPERADO) { fail('token "' + token + '" — codebase "' + codebase + '" não é "' + CODEBASE_ESPERADO + '".'); todasValidas = false; continue; }
      if (!FUNCOES_AUTORIZADAS.includes(nome)) { fail('token "' + token + '" — "' + nome + '" não está na lista autorizada (' + FUNCOES_AUTORIZADAS.join(', ') + ').'); todasValidas = false; }
    }
    if (todasValidas) ok('--only no comando real = "' + onlyFlag + '" — todos os tokens são funções autorizadas do codebase "' + CODEBASE_ESPERADO + '".');
  }
}

let branchReal = null;
try { branchReal = execSync('git branch --show-current', { cwd: ROOT, encoding: 'utf8' }).trim(); }
catch (e) { fail('não foi possível determinar a branch git atual — ' + e.message); }
if (branchReal === BRANCH_AUTORIZADA) ok('branch git atual = "' + BRANCH_AUTORIZADA + '"');
else fail('branch git atual = "' + branchReal + '", esperado "' + BRANCH_AUTORIZADA + '"');

try {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, CONFIG_ESPERADO), 'utf8'));
  const entry = (cfg.functions || []).find((f) => f.codebase === CODEBASE_ESPERADO);
  if (entry && entry.source === 'functions-cia-interna') ok(CONFIG_ESPERADO + ' declara o codebase "' + CODEBASE_ESPERADO + '" com source "functions-cia-interna"');
  else fail(CONFIG_ESPERADO + ' não declara o codebase "' + CODEBASE_ESPERADO + '" corretamente (encontrado: ' + JSON.stringify(entry) + ')');
} catch (e) {
  fail('não foi possível ler/validar ' + CONFIG_ESPERADO + ' — ' + e.message);
}

console.log('='.repeat(72));
if (falhas > 0) {
  console.error('\n⛔ DEPLOY BLOQUEADO — ' + falhas + ' condição(ões) não comprovada(s) acima.');
  console.error('   A política de produção (scripts/guard_deploy_branch.js, firebase.json) não foi alterada.\n');
  process.exit(1);
}
console.log('\n✅ Todas as condições comprovadas — deploy das 3 Functions administrativas da Central autorizado.\n');
process.exit(0);
