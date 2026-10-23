#!/usr/bin/env node
/**
 * guard_deploy_homolog_interna_functions.js — Implantação Controlada,
 * Etapa 5B (2026-10-23).
 *
 * Mesma política já aplicada a `guard_deploy_homolog_interna.js` (Rules),
 * adaptada para Cloud Functions — usado só no bloco `functions[valeria]`
 * de `firebase.homolog-interna.json` (nunca em `firebase.json`/
 * produção, nunca no bloco "hosting", que continua exigindo master via
 * `guard_deploy_branch.js`, intocado).
 *
 * ATUALIZAÇÃO (Etapa 5F/5H, 2026-10-23): o codebase `default`
 * (functions/) foi retirado deste guard e deste manifesto — as 3
 * funções administrativas da Central (`ciaRegistrarFeedback`/
 * `ciaClassificarFeedback`/`ciaGerarCasoRegressao`) migraram para um
 * codebase isolado, `cia_interna` (functions-cia-interna/), protegido
 * por `scripts/guard_deploy_homolog_interna_cia_functions.js` num
 * manifesto PRÓPRIO (`firebase.cia-interna.json`) — nunca mais neste
 * arquivo, nunca mais neste guard. Este arquivo agora cuida SÓ do
 * codebase `valeria` (`ciaSimularMensagemValeria`/
 * `ciaExecutarCasoRegressaoLocal`) — que continua sem autorização de
 * deploy.
 *
 * Diferença chave em relação ao guard de Rules: em vez de travar o
 * `--only` num único valor fixo, exige que TODO token do `--only`
 * corresponda a `functions:valeria:<nomeDeFunção>` com o nome
 * pertencendo exatamente à lista autorizada — nunca `functions` nem
 * `functions:valeria` sozinho (que publicaria TODAS as funções do
 * codebase, incluindo as que não fazem parte desta autorização).
 *
 * Exige SIMULTANEAMENTE (fail-closed se qualquer uma não puder ser
 * comprovada):
 *   1. scripts/guard_worktree_fase2.sh passa.
 *   2. GCLOUD_PROJECT (definida pelo Firebase CLI) === "erp-vrmarcas-cia-interna",
 *      nunca "erp-vrmarcas".
 *   3. Linha de comando REAL do `firebase deploy` ancestral (via `ps`,
 *      nunca uma env var isolada): `--project`/`--config` corretos, e
 *      TODO token de `--only` é uma das 2 funções autorizadas do
 *      codebase `valeria`.
 *   4. branch git atual é a branch autorizada.
 *   5. firebase.homolog-interna.json referencia o codebase `valeria`
 *      (source functions-valeria).
 *
 * Nunca valida hash de código-fonte (são muitos arquivos, não um único
 * firestore.rules) — a garantia de "só o código revisado" vem do
 * `npm run build` já presente no predeploy de cada bloco, mais o próprio
 * processo de review/commit antes do deploy.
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

const FUNCOES_AUTORIZADAS = {
  valeria: ['ciaSimularMensagemValeria', 'ciaExecutarCasoRegressaoLocal'],
};

let falhas = 0;
function fail(msg) { console.error('  ⛔ ' + msg); falhas++; }
function ok(msg) { console.log('  ✅ ' + msg); }

console.log('\n' + '='.repeat(72));
console.log(' guard_deploy_homolog_interna_functions — verificação multi-fonte');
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
    if (/\bfirebase\b[\s\S]*\bdeploy\b/.test(command) && !/guard_deploy_homolog_interna_functions/.test(command)) return command;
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
    fail('--only ausente ou vazio — nunca autoriza deploy sem --only explícito (deployaria tudo).');
  } else {
    let todasValidas = true;
    for (const token of onlyLista) {
      const m = token.match(/^functions:(valeria):([A-Za-z0-9_]+)$/);
      if (!m) { fail('token "' + token + '" em --only não tem o formato "functions:<codebase>:<nome>" — rejeitado.'); todasValidas = false; continue; }
      const [, codebase, nome] = m;
      if (!FUNCOES_AUTORIZADAS[codebase].includes(nome)) {
        fail('token "' + token + '" — "' + nome + '" não está na lista autorizada do codebase "' + codebase + '" (' + FUNCOES_AUTORIZADAS[codebase].join(', ') + ').');
        todasValidas = false;
      }
    }
    if (todasValidas) ok('--only no comando real = "' + onlyFlag + '" — todos os tokens são funções autorizadas, com o codebase certo.');
  }
}

let branchReal = null;
try { branchReal = execSync('git branch --show-current', { cwd: ROOT, encoding: 'utf8' }).trim(); }
catch (e) { fail('não foi possível determinar a branch git atual — ' + e.message); }
if (branchReal === BRANCH_AUTORIZADA) ok('branch git atual = "' + BRANCH_AUTORIZADA + '"');
else fail('branch git atual = "' + branchReal + '", esperado "' + BRANCH_AUTORIZADA + '"');

try {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, CONFIG_ESPERADO), 'utf8'));
  const codebases = (cfg.functions || []).map((f) => [f.codebase, f.source]);
  const temValeria = codebases.some(([cb, src]) => cb === 'valeria' && src === 'functions-valeria');
  if (temValeria) ok(CONFIG_ESPERADO + ' declara o codebase "valeria" (source functions-valeria/)');
  else fail(CONFIG_ESPERADO + ' não declara o codebase "valeria" corretamente (encontrado: ' + JSON.stringify(codebases) + ')');
} catch (e) {
  fail('não foi possível ler/validar ' + CONFIG_ESPERADO + ' — ' + e.message);
}

console.log('='.repeat(72));
if (falhas > 0) {
  console.error('\n⛔ DEPLOY BLOQUEADO — ' + falhas + ' condição(ões) não comprovada(s) acima.');
  console.error('   A política de produção (scripts/guard_deploy_branch.js, firebase.json) não foi alterada.\n');
  process.exit(1);
}
console.log('\n✅ Todas as condições comprovadas — deploy das Functions do codebase "valeria" autorizado para este processo.\n');
process.exit(0);
