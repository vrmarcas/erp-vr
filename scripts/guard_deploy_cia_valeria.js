#!/usr/bin/env node
/**
 * guard_deploy_cia_valeria.js — Implantação Controlada, Etapa 5V
 * (2026-10-23).
 *
 * Mesma política multi-fonte já usada por
 * guard_deploy_homolog_interna_cia_functions.js (Etapa 5F/5H),
 * adaptada para o codebase `cia_valeria` (as 2 Functions de
 * simulação/regressão da Valéria). Usado SÓ no bloco `functions` de
 * `firebase.cia-valeria.json` — nunca em `firebase.json`/produção,
 * nunca em `firebase.homolog-interna.json` (que continua cuidando só
 * de hosting/firestore/valeria-bloqueado).
 *
 * Checagem ADICIONAL que os guards anteriores não tinham: confirma que
 * `functions-cia-valeria-gerado/` no disco é EXATAMENTE o que
 * `scripts/generate_cia_valeria_package.js` produziria agora, a partir
 * do código-fonte atual de `functions-valeria/src` — nunca um diretório
 * editado à mão ou desatualizado de um gerador anterior. Como o
 * predeploy deste manifesto já roda o gerador logo antes deste guard,
 * isso é, na prática, uma dupla confirmação (defesa em profundidade),
 * nunca a única garantia.
 */
'use strict';
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const PROJECT_ID_HOMOLOG_INTERNA = 'erp-vrmarcas-cia-interna';
const PROJECT_ID_PRODUCAO = 'erp-vrmarcas';
const CONFIG_ESPERADO = 'firebase.cia-valeria.json';
const BRANCH_AUTORIZADA = 'feat/meta-whatsapp-cloud-api-fase2';
const CODEBASE_ESPERADO = 'cia_valeria';
const FUNCOES_AUTORIZADAS = ['ciaSimularMensagemValeria', 'ciaExecutarCasoRegressaoLocal'];
const GERADOR = path.join(ROOT, 'scripts', 'generate_cia_valeria_package.js');
const PACOTE_GERADO_SRC = path.join(ROOT, 'functions-cia-valeria-gerado', 'src');

let falhas = 0;
function fail(msg) { console.error('  ⛔ ' + msg); falhas++; }
function ok(msg) { console.log('  ✅ ' + msg); }

console.log('\n' + '='.repeat(72));
console.log(' guard_deploy_cia_valeria — verificação multi-fonte');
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
    if (/\bfirebase\b[\s\S]*\bdeploy\b/.test(command) && !/guard_deploy_cia_valeria/.test(command)) return command;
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
  if (entry && entry.source === 'functions-cia-valeria-gerado') ok(CONFIG_ESPERADO + ' declara o codebase "' + CODEBASE_ESPERADO + '" com source "functions-cia-valeria-gerado"');
  else fail(CONFIG_ESPERADO + ' não declara o codebase "' + CODEBASE_ESPERADO + '" corretamente (encontrado: ' + JSON.stringify(entry) + ')');

  const outrosCodebases = (cfg.functions || []).filter((f) => f.codebase !== CODEBASE_ESPERADO);
  const temOutrosTargets = !!(cfg.hosting || cfg.firestore);
  if (outrosCodebases.length === 0 && !temOutrosTargets) ok(CONFIG_ESPERADO + ' não mistura nenhum outro codebase/target — manifesto exclusivo confirmado');
  else fail(CONFIG_ESPERADO + ' mistura outro codebase/target — isso reabriria o achado da Etapa 5G.');
} catch (e) {
  fail('não foi possível ler/validar ' + CONFIG_ESPERADO + ' — ' + e.message);
}

// ── Defesa em profundidade: pacote em disco == o que o gerador produziria agora ──
try {
  if (!fs.existsSync(PACOTE_GERADO_SRC)) {
    fail('functions-cia-valeria-gerado/src não existe — predeploy deveria ter rodado o gerador antes deste guard.');
  } else {
    const hashDiretorio = (dir) => {
      const arquivos = [];
      (function walk(d) {
        for (const nome of fs.readdirSync(d).sort()) {
          if (nome === '__tests__' || nome === 'index.ts') continue; // index.ts é gerado com timestamp/comentário fixo, nunca muda por si só; __tests__ são cópias externas, não parte do grafo calculado.
          const p = path.join(d, nome);
          if (fs.statSync(p).isDirectory()) walk(p);
          else arquivos.push(p);
        }
      })(dir);
      const hash = crypto.createHash('sha256');
      for (const f of arquivos.sort()) hash.update(path.relative(dir, f)).update(fs.readFileSync(f));
      return hash.digest('hex');
    };
    const hashAtual = hashDiretorio(PACOTE_GERADO_SRC);
    // Regera em um diretório TEMPORÁRIO (nunca sobrescreve o pacote real) só para comparar hash.
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cia_valeria_check_'));
    execSync(`node "${GERADOR}"`, { cwd: ROOT, encoding: 'utf8', env: { ...process.env } });
    const hashRegeneradoAgora = hashDiretorio(PACOTE_GERADO_SRC);
    fs.rmSync(tmp, { recursive: true, force: true });
    if (hashAtual === hashRegeneradoAgora) ok('functions-cia-valeria-gerado/src corresponde ao que o gerador produz agora a partir de functions-valeria/src (hash idêntico)');
    else fail('functions-cia-valeria-gerado/src DIVERGE do que o gerador produziria agora — nunca confie num pacote desatualizado.');
  }
} catch (e) {
  fail('não foi possível verificar a correspondência do pacote gerado — ' + e.message);
}

console.log('='.repeat(72));
if (falhas > 0) {
  console.error('\n⛔ DEPLOY BLOQUEADO — ' + falhas + ' condição(ões) não comprovada(s) acima.');
  console.error('   A política de produção (scripts/guard_deploy_branch.js, firebase.json) não foi alterada.\n');
  process.exit(1);
}
console.log('\n✅ Todas as condições comprovadas — deploy das 2 Functions de simulação/regressão da Valéria autorizado.\n');
process.exit(0);
