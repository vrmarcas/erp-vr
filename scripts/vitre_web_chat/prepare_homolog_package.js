/**
 * prepare_homolog_package.js — gera o pacote ISOLADO de homologação do canal
 * web Vitre (codebase "vitrewebhomolog", projeto erp-vrmarcas-homolog).
 *
 * Por que um codebase próprio: no projeto de homologação vivem as Functions
 * do App Review da Meta (codebases "metahomolog" e "pontehomolog"). Um
 * codebase separado nunca apaga nem sobrescreve funções de outro codebase,
 * e o rollback é apagar só este codebase.
 *
 * Gera:
 *  - functions_vitre_web_homolog/  (cópia de functions/src e functions-valeria/src,
 *    com index que exporta SÓ: valeriaWebChat, valeriaWebCatalogSync e os 4
 *    callables humanos de Atendimentos usados pela tela do ERP)
 *  - .vitre_web_homolog_public/    (Hosting para um CANAL DE PREVIEW: index.html =
 *    o index.html publicado no canal live de homolog + só o patch do canal "site",
 *    sem nenhuma outra mudança; o canal live do App Review nunca é tocado)
 *
 * Transformações aplicadas SÓ na cópia gerada (o código-fonte não muda):
 *  - os 4 callables perdem o secret CHATVOLT_API_KEY, que não existe em homolog;
 *    para channel="site" ele nunca é usado, e sem ele nenhum relay ChatVolt ocorre.
 *  - o canal web usa o secret de OpenAI já existente no projeto de homologação
 *    (VALERIA_WEB_OPENAI_SECRET, padrão VALERIA_META_BRAIN_OPENAI_API_KEY), com teto
 *    próprio no backend (nunca o orçamento do Piloto 4).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const PKG = path.join(ROOT, 'functions_vitre_web_homolog');
const PUB = path.join(ROOT, '.vitre_web_homolog_public');
const SECRET = process.env.VALERIA_WEB_OPENAI_SECRET || 'VALERIA_META_BRAIN_OPENAI_API_KEY';
const LIVE_INDEX = process.env.HOMOLOG_LIVE_INDEX; // caminho do index.html baixado do canal live de homolog
const ATD_PATCH = process.env.SITE_CHANNEL_PATCH;  // patch do canal "site" (git diff de index.html)
const HOMOLOG_FN = 'https://us-central1-erp-vrmarcas-homolog.cloudfunctions.net/valeriaWebChat';

function rmrf(p) { fs.rmSync(p, { recursive: true, force: true }); }
function copyDir(src, dst, skip) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip(e.name)) continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d, skip); else fs.copyFileSync(s, d);
  }
}
const skipSrc = (n) => n === '__tests__' || / \d+\.ts$/.test(n);

// ── Functions ────────────────────────────────────────────────────────────────
rmrf(PKG);
copyDir(path.join(ROOT, 'functions', 'src'), path.join(PKG, 'src', 'erp'), skipSrc);
copyDir(path.join(ROOT, 'functions-valeria', 'src'), path.join(PKG, 'src', 'valeria'), skipSrc);
const atdPath = path.join(PKG, 'src', 'erp', 'atendimentos.ts');
let atd = fs.readFileSync(atdPath, 'utf8');
const before = (atd.match(/\.runWith\(\{ secrets: \["CHATVOLT_API_KEY"\], timeoutSeconds: 30 \}\)/g) || []).length;
atd = atd.replace(/\.runWith\(\{ secrets: \["CHATVOLT_API_KEY"\], timeoutSeconds: 30 \}\)/g, '.runWith({ timeoutSeconds: 30 })');
fs.writeFileSync(atdPath, atd);
fs.writeFileSync(path.join(PKG, 'src', 'index.ts'), `/**
 * GERADO por scripts/vitre_web_chat/prepare_homolog_package.js — não editar.
 * Codebase "vitrewebhomolog": EXCLUSIVO de erp-vrmarcas-homolog.
 */
import * as admin from "firebase-admin";
if (!admin.apps.length) admin.initializeApp();
export { atdAssumirAtendimento, atdEnviarMensagemHumano, atdResolverAtendimento, atdDevolverParaValeria } from "./erp/atendimentos";
import { buildValeriaWebChat, valeriaWebCatalogSync as _sync } from "./valeria/web_channel/web_chat_http";
export const valeriaWebChat = buildValeriaWebChat(${JSON.stringify(SECRET)});
export const valeriaWebCatalogSync = _sync;
`);
const fpkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'functions', 'package.json'), 'utf8'));
fs.writeFileSync(path.join(PKG, 'package.json'), JSON.stringify({
  name: 'erp-vr-vitre-web-homolog', private: true, engines: { node: '22' }, main: 'lib/index.js',
  scripts: { build: 'tsc' },
  dependencies: { axios: fpkg.dependencies.axios, 'firebase-admin': fpkg.dependencies['firebase-admin'], 'firebase-functions': fpkg.dependencies['firebase-functions'], xlsx: fpkg.dependencies.xlsx },
  devDependencies: { typescript: '^5.4.5' },
}, null, 2));
fs.writeFileSync(path.join(PKG, 'tsconfig.json'), JSON.stringify({
  compilerOptions: { module: 'commonjs', outDir: 'lib', strict: true, target: 'es2020', esModuleInterop: true, resolveJsonModule: true, skipLibCheck: true, noImplicitReturns: true },
  include: ['src'],
}, null, 2));
try { fs.symlinkSync(path.join(ROOT, 'functions', 'node_modules'), path.join(PKG, 'node_modules')); } catch (e) {}
execSync('npx tsc -p tsconfig.json', { cwd: PKG, stdio: 'inherit' });
console.log(`functions_vitre_web_homolog pronto (secret OpenAI: ${SECRET}; CHATVOLT removido de ${before} runWith).`);

// ── Hosting (canal de preview) ───────────────────────────────────────────────
if (LIVE_INDEX && ATD_PATCH) {
  rmrf(PUB);
  fs.mkdirSync(PUB, { recursive: true });
  for (const d of ['assets', 'vitre-chat']) copyDir(path.join(ROOT, d), path.join(PUB, d), () => false);
  fs.copyFileSync(LIVE_INDEX, path.join(PUB, 'index.html'));
  execSync(`patch --forward --no-backup-if-mismatch -p1 -d "${PUB}" < "${ATD_PATCH}"`, { stdio: 'inherit', shell: '/bin/zsh' });
  // canal de preview de homolog precisa se reconhecer como homolog (nunca cair em produção)
  const idxPath = path.join(PUB, 'index.html');
  let idx = fs.readFileSync(idxPath, 'utf8');
  const OLD = 'return _HOMOLOG_HOSTING_DOMAINS.indexOf(hostname) !== -1;';
  if (!idx.includes(OLD)) throw new Error('âncora de detecção de homolog não encontrada no index publicado');
  idx = idx.replace(OLD, "return _HOMOLOG_HOSTING_DOMAINS.indexOf(hostname) !== -1 || /^erp-vrmarcas-homolog--[a-z0-9-]+\\.web\\.app$/.test(hostname);");
  fs.writeFileSync(idxPath, idx);
  // página de teste do widget (loja simulada) apontando para a Function de homolog
  const demo = fs.readFileSync(path.join(ROOT, 'scripts', 'vitre_web_chat', 'demo.html'), 'utf8')
    .replace('http://127.0.0.1:5001/demo-erp-homolog/us-central1/valeriaWebChat', HOMOLOG_FN)
    .replace('Página de DEMONSTRAÇÃO local para testar o widget (Emulator).', 'Página de DEMONSTRAÇÃO (homologação) para testar o widget.');
  fs.writeFileSync(path.join(PUB, 'vitre-chat', 'demo.html'), demo);
  console.log('.vitre_web_homolog_public pronto (index live + patch do canal site).');
}
