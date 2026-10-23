#!/usr/bin/env node
/**
 * guard_deploy_homolog_interna.js — Implantação Controlada, Etapa 4A-bis
 * (2026-10-22).
 *
 * MOTIVO DESTE ARQUIVO: `scripts/guard_deploy_branch.js` (criado em
 * 2026-08-31 depois de um incidente real de Hosting de produção servido
 * da branch errada) exige, sem exceção, branch=`master` sincronizada com
 * `origin/master`. Isso é correto para `firebase.json` (produção,
 * `erp-vrmarcas`) e PERMANECE EXATAMENTE ASSIM — este arquivo nunca é
 * tocado, nunca é importado por este guard, e `firebase.json` continua
 * usando só `guard_deploy_branch.js`, sozinho, como antes.
 *
 * O deploy de homologação interna (`erp-vrmarcas-cia-interna`), por
 * desenho da Fase 3.7M, roda deliberadamente da branch isolada
 * `feat/meta-whatsapp-cloud-api-fase2` — nunca de `master`. A tentativa
 * real de publicar as Rules (2026-10-22) foi corretamente bloqueada por
 * `guard_deploy_branch.js` por esse motivo. Este arquivo é o substituto
 * usado APENAS em `firebase.homolog-interna.json` (nunca em
 * `firebase.json`) — uma política DIFERENTE e MAIS ESTREITA, não uma
 * flexibilização da política de produção.
 *
 * Em vez de uma única checagem (branch OU projectId), este guard exige
 * TODAS as condições abaixo SIMULTANEAMENTE, com pelo menos duas fontes
 * independentes para o projeto de destino (nunca uma variável de
 * ambiente isolada como prova suficiente, por instrução explícita do
 * usuário):
 *
 *   1. scripts/guard_worktree_fase2.sh passa (worktree + branch exatos,
 *      go-live sem sujeira rastreada).
 *   2. GCLOUD_PROJECT (definida pelo próprio Firebase CLI ao resolver
 *      --project para este processo de predeploy — confirmado por
 *      inspeção direta, nunca assumido) é exatamente
 *      "erp-vrmarcas-cia-interna" E explicitamente diferente de
 *      "erp-vrmarcas" (produção) — cinto e suspensório.
 *   3. A linha de comando REAL do processo `firebase deploy` ancestral
 *      (lida via `ps`, nunca uma variável de ambiente) contém
 *      simultaneamente `--project erp-vrmarcas-cia-interna`,
 *      `--config firebase.homolog-interna.json` E `--only firestore:rules`
 *      — exatamente esse escopo, nunca `--only firestore` (que incluiria
 *      índices), nunca hosting, nunca functions.
 *   4. branch git atual é exatamente a branch autorizada (redundante com
 *      o item 1, verificado de novo aqui porque este arquivo deve ser
 *      autocontido e nunca confiar silenciosamente em outro script para
 *      a condição mais crítica).
 *   5. firestore.rules no disco tem EXATAMENTE o hash SHA-256 já
 *      auditado e aprovado (71/71 testes no Emulator, Implantação
 *      Controlada Etapa 3/4A) — qualquer alteração não revisada no
 *      pacote bloqueia o deploy.
 *   6. firebase.homolog-interna.json (o próprio manifesto que invocou
 *      este guard) ainda referencia "firestore.rules" — nunca um arquivo
 *      trocado por engano.
 *
 * Falha de forma segura (exit 1, mensagem explícita) se QUALQUER
 * condição não puder ser comprovada — nunca assume, nunca deixa passar
 * por omissão.
 */
'use strict';
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const PROJECT_ID_HOMOLOG_INTERNA = 'erp-vrmarcas-cia-interna';
const PROJECT_ID_PRODUCAO = 'erp-vrmarcas';
const CONFIG_ESPERADO = 'firebase.homolog-interna.json';
const BRANCH_AUTORIZADA = 'feat/meta-whatsapp-cloud-api-fase2';
const ONLY_ESPERADO = 'firestore:rules';
const RULES_SHA256_APROVADO = '8bcd3a167d2c67f773fc95e667a5a2a0b192b5467fc904152b337e5325e0dbf3';

let falhas = 0;
function fail(msg) {
  console.error('  ⛔ ' + msg);
  falhas++;
}
function ok(msg) {
  console.log('  ✅ ' + msg);
}

console.log('\n' + '='.repeat(72));
console.log(' guard_deploy_homolog_interna — verificação multi-fonte antes do deploy');
console.log('='.repeat(72));

// ── 1. guard_worktree_fase2.sh ───────────────────────────────────────────
try {
  const out = execSync('bash scripts/guard_worktree_fase2.sh', { cwd: ROOT, encoding: 'utf8' });
  ok('guard_worktree_fase2.sh: ' + out.trim());
} catch (e) {
  fail('guard_worktree_fase2.sh falhou — ' + (e.stdout || e.stderr || e.message).toString().trim());
}

// ── 2. GCLOUD_PROJECT (fonte 1: variável definida pelo próprio Firebase CLI) ─
const gcloudProjectEnv = process.env.GCLOUD_PROJECT || null;
if (gcloudProjectEnv === PROJECT_ID_HOMOLOG_INTERNA) {
  ok('GCLOUD_PROJECT (definida pelo Firebase CLI) = "' + PROJECT_ID_HOMOLOG_INTERNA + '"');
} else {
  fail('GCLOUD_PROJECT = "' + gcloudProjectEnv + '", esperado "' + PROJECT_ID_HOMOLOG_INTERNA + '"');
}
if (gcloudProjectEnv === PROJECT_ID_PRODUCAO) {
  fail('GCLOUD_PROJECT aponta para PRODUÇÃO ("' + PROJECT_ID_PRODUCAO + '") — bloqueado incondicionalmente.');
} else {
  ok('GCLOUD_PROJECT explicitamente diferente de produção ("' + PROJECT_ID_PRODUCAO + '")');
}

// ── 3. Linha de comando real do `firebase deploy` ancestral (fonte 2: ps) ──
function comandoFirebaseDeployAncestral() {
  let pid = process.pid;
  for (let i = 0; i < 15; i++) {
    let line;
    try {
      line = execSync(`ps -ww -o pid=,ppid=,command= -p ${pid}`, { encoding: 'utf8' }).trim();
    } catch (e) {
      return null;
    }
    const m = line.match(/^(\d+)\s+(\d+)\s+(.*)$/);
    if (!m) return null;
    const ppid = parseInt(m[2], 10);
    const command = m[3];
    if (/\bfirebase\b[\s\S]*\bdeploy\b/.test(command) && !/_diag_predeploy_context|guard_deploy_homolog_interna/.test(command)) {
      return command;
    }
    if (!ppid || ppid === pid || ppid <= 1) return null;
    pid = ppid;
  }
  return null;
}

const cmdLine = comandoFirebaseDeployAncestral();
if (!cmdLine) {
  fail('não foi possível localizar, na árvore de processos (ps), a linha de comando real do `firebase deploy` ancestral — falha segura (não assumo o escopo).');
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
  if (onlyLista.length === 1 && onlyLista[0] === ONLY_ESPERADO) ok('--only no comando real = "' + ONLY_ESPERADO + '" (exatamente, sem índices/hosting/functions)');
  else fail('--only no comando real = "' + onlyFlag + '" (lista: [' + onlyLista.join(', ') + ']), esperado exatamente ["' + ONLY_ESPERADO + '"]');
}

// ── 4. Branch git (redundante com o item 1, verificado de novo aqui) ──────
let branchReal = null;
try {
  branchReal = execSync('git branch --show-current', { cwd: ROOT, encoding: 'utf8' }).trim();
} catch (e) {
  fail('não foi possível determinar a branch git atual — ' + e.message);
}
if (branchReal === BRANCH_AUTORIZADA) ok('branch git atual = "' + BRANCH_AUTORIZADA + '"');
else fail('branch git atual = "' + branchReal + '", esperado "' + BRANCH_AUTORIZADA + '"');

// ── 5. Hash do firestore.rules idêntico ao pacote já auditado ────────────
const rulesPath = path.join(ROOT, 'firestore.rules');
let rulesHashReal = null;
try {
  rulesHashReal = crypto.createHash('sha256').update(fs.readFileSync(rulesPath)).digest('hex');
} catch (e) {
  fail('não foi possível ler/hashear firestore.rules — ' + e.message);
}
if (rulesHashReal === RULES_SHA256_APROVADO) ok('SHA-256 de firestore.rules = ' + rulesHashReal + ' (idêntico ao pacote auditado)');
else fail('SHA-256 de firestore.rules = ' + rulesHashReal + ', esperado ' + RULES_SHA256_APROVADO + ' — arquivo mudou desde a auditoria, deploy bloqueado.');

// ── 6. O manifesto que invocou este guard ainda referencia firestore.rules ─
try {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, CONFIG_ESPERADO), 'utf8'));
  if (cfg.firestore && cfg.firestore.rules === 'firestore.rules') ok(CONFIG_ESPERADO + ' referencia "firestore.rules" como esperado');
  else fail(CONFIG_ESPERADO + ' não referencia "firestore.rules" (encontrado: ' + JSON.stringify(cfg.firestore && cfg.firestore.rules) + ')');
} catch (e) {
  fail('não foi possível ler/validar ' + CONFIG_ESPERADO + ' — ' + e.message);
}

console.log('='.repeat(72));
if (falhas > 0) {
  console.error('\n⛔ DEPLOY BLOQUEADO — ' + falhas + ' condição(ões) não comprovada(s) acima.');
  console.error('   A política de produção (scripts/guard_deploy_branch.js, firebase.json) não foi alterada.\n');
  process.exit(1);
}
console.log('\n✅ Todas as condições comprovadas — deploy de homologação interna autorizado para este processo.\n');
process.exit(0);
