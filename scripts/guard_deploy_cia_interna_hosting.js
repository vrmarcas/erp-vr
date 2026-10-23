#!/usr/bin/env node
/**
 * guard_deploy_cia_interna_hosting.js — Implantação Controlada, Etapa
 * 5AG (2026-10-23).
 *
 * Guard fail-closed, multi-fonte, exclusivo para publicar a interface
 * estática da Central de Inteligência (hosting-cia-interna/) — usado SÓ
 * no bloco `hosting` de `firebase.cia-interna-hosting.json`. Nunca em
 * `firebase.json`/produção (que publica `public: "."`, o ERP inteiro).
 *
 * Exige SIMULTANEAMENTE (fail-closed se qualquer uma não puder ser
 * comprovada):
 *   1. scripts/guard_worktree_fase2.sh passa.
 *   2. GCLOUD_PROJECT === "erp-vrmarcas-cia-interna", nunca "erp-vrmarcas".
 *   3. Linha de comando REAL do `firebase deploy` ancestral (via `ps`):
 *      --project/--config corretos, e --only é EXATAMENTE "hosting" —
 *      nunca "hosting,functions", nunca um target de site diferente.
 *   4. branch git atual é a branch autorizada.
 *   5. firebase.cia-interna-hosting.json declara SÓ o bloco "hosting"
 *      (nunca "functions"/"firestore") e "public" é EXATAMENTE
 *      "hosting-cia-interna" (nunca "." — o ERP inteiro de produção).
 *   6. O diretório hosting-cia-interna/ existe, contém exatamente
 *      index.html (nenhum arquivo administrativo/de produção extra), e
 *      seu conteúdo nunca referencia Chatvolt, Meta Graph API, OpenAI
 *      real, o projeto de produção (erp-vrmarcas, fora de comentários
 *      que o citam como "nunca"), nem nenhuma chave/segredo de servidor
 *      (service_account/private_key/Bearer fixo).
 */
'use strict';
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PROJECT_ID_HOMOLOG_INTERNA = 'erp-vrmarcas-cia-interna';
const PROJECT_ID_PRODUCAO = 'erp-vrmarcas';
const CONFIG_ESPERADO = 'firebase.cia-interna-hosting.json';
const PUBLIC_DIR_ESPERADO = 'hosting-cia-interna';
const BRANCH_AUTORIZADA = 'feat/meta-whatsapp-cloud-api-fase2';
const ONLY_ESPERADO = 'hosting';

let falhas = 0;
function fail(msg) { console.error('  ⛔ ' + msg); falhas++; }
function ok(msg) { console.log('  ✅ ' + msg); }

console.log('\n' + '='.repeat(72));
console.log(' guard_deploy_cia_interna_hosting — verificação multi-fonte');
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
    if (/\bfirebase\b[\s\S]*\bdeploy\b/.test(command) && !/guard_deploy_cia_interna_hosting/.test(command)) return command;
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

  if (onlyFlag === ONLY_ESPERADO) ok('--only no comando real = "' + ONLY_ESPERADO + '" (exatamente — nunca "hosting,functions", nunca um target de site)');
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
  if (keys.length === 1 && keys[0] === 'hosting') ok(CONFIG_ESPERADO + ' declara SÓ o bloco "hosting" (nunca functions/firestore)');
  else fail(CONFIG_ESPERADO + ' declara blocos inesperados: ' + JSON.stringify(keys));

  if (cfg.hosting && cfg.hosting.public === PUBLIC_DIR_ESPERADO) {
    ok(CONFIG_ESPERADO + ' publica exatamente "' + PUBLIC_DIR_ESPERADO + '" (nunca "." — o ERP inteiro de produção)');
  } else {
    fail(CONFIG_ESPERADO + ' tem "public" inesperado: ' + JSON.stringify(cfg.hosting && cfg.hosting.public));
  }
} catch (e) {
  fail('não foi possível ler/validar ' + CONFIG_ESPERADO + ' — ' + e.message);
}

const PUBLIC_DIR = path.join(ROOT, PUBLIC_DIR_ESPERADO);
try {
  if (!fs.existsSync(PUBLIC_DIR) || !fs.statSync(PUBLIC_DIR).isDirectory()) {
    fail('diretório "' + PUBLIC_DIR_ESPERADO + '" não existe.');
  } else {
    const arquivos = fs.readdirSync(PUBLIC_DIR).filter((f) => !f.startsWith('.'));
    if (arquivos.length === 1 && arquivos[0] === 'index.html') {
      ok('diretório "' + PUBLIC_DIR_ESPERADO + '" contém exatamente "index.html" — nenhum arquivo administrativo/de produção extra.');
    } else {
      fail('diretório "' + PUBLIC_DIR_ESPERADO + '" contém arquivos inesperados: ' + JSON.stringify(arquivos));
    }

    const indexPath = path.join(PUBLIC_DIR, 'index.html');
    const conteudo = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : '';
    const PROIBIDOS = [
      { re: /chatvolt/i, nome: 'Chatvolt' },
      { re: /graph\.facebook\.com/i, nome: 'Meta Graph API' },
      { re: /api\.openai\.com/i, nome: 'OpenAI real' },
      { re: /service_account/i, nome: 'service_account' },
      { re: /private_key/i, nome: 'private_key' },
      { re: /["']Bearer\s+[A-Za-z0-9._-]{10,}["']/i, nome: 'token Bearer fixo' },
      // "erp-vrmarcas." (com ponto) captura domínios/endpoints reais de
      // produção (cloudfunctions.net, firebaseapp.com, web.app) — nunca
      // o texto "erp-vrmarcas" isolado, que aparece legitimamente nos
      // próprios comentários de aviso ("nunca erp-vrmarcas, produção").
      { re: /erp-vrmarcas\.(cloudfunctions\.net|firebaseapp\.com|web\.app)/i, nome: 'endpoint de produção (erp-vrmarcas.*)' },
    ];
    let encontrouProibido = false;
    for (const { re, nome } of PROIBIDOS) {
      if (re.test(conteudo)) {
        fail('index.html contém referência proibida: ' + nome);
        encontrouProibido = true;
      }
    }
    if (!encontrouProibido) ok('index.html não contém Chatvolt/Meta Graph API/OpenAI real/segredos/endpoints de produção.');

    if (conteudo.includes('"erp-vrmarcas-cia-interna"')) {
      ok('index.html referencia o projectId correto ("erp-vrmarcas-cia-interna").');
    } else {
      fail('index.html não referencia "erp-vrmarcas-cia-interna" — projectId do Firebase Web SDK ausente ou incorreto.');
    }
  }
} catch (e) {
  fail('falha ao auditar o diretório/conteúdo publicado — ' + e.message);
}

console.log('='.repeat(72));
if (falhas > 0) {
  console.error('\n⛔ DEPLOY BLOQUEADO — ' + falhas + ' condição(ões) não comprovada(s) acima.');
  console.error('   A política de produção (scripts/guard_deploy_branch.js, firebase.json) não foi alterada.\n');
  process.exit(1);
}
console.log('\n✅ Todas as condições comprovadas — publicação da interface da Central de Inteligência autorizada.\n');
process.exit(0);
