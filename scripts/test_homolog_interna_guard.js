/**
 * test_homolog_interna_guard.js — Fase 3.7M (2026-10-23).
 *
 * Mesma disciplina de scripts/test_homolog_guard.js (extrai as funções
 * REAIS de index.html via regex, nunca reimplementa a lógica): testa
 * `_homologInternaComputeMode`, `_resolveAppEnvironment` e
 * `_appEnvValidateProjectId` — o terceiro ambiente explícito
 * (homologação interna, projeto Firebase separado de produção).
 *
 * Objetivo: provar que os TRÊS ambientes (emulador_local, homolog_interna,
 * produção) nunca se confundem, e que qualquer combinação ambígua de
 * sinais (parâmetros dos dois modos não-produção ao mesmo tempo, hostname
 * de homolog_interna com projectId errado, etc.) é recusada — nunca
 * resolvida "na dúvida".
 *
 * Uso: node scripts/test_homolog_interna_guard.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

let passed = 0, failed = 0;
function test(desc, got, expected) {
  var gotS = JSON.stringify(got), expS = JSON.stringify(expected);
  if (gotS === expS) { console.log('  ✅  ' + desc); passed++; }
  else { console.log('  ❌  ' + desc + '\n       esperado : ' + expS + '\n       obtido   : ' + gotS); failed++; }
}

var html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function extractFn(name) {
  var re = new RegExp('function ' + name + '\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}');
  var m = html.match(re);
  if (!m) throw new Error('Função ' + name + ' não encontrada em index.html — teste desatualizado?');
  return m[0];
}
function extractConst(name) {
  var re = new RegExp('var ' + name + ' = (\\[[^\\]]*\\]|[\'"][^\'\"]*[\'"]);');
  var m = html.match(re);
  if (!m) throw new Error('Constante ' + name + ' não encontrada em index.html — teste desatualizado?');
  return 'var ' + name + ' = ' + m[1] + ';';
}
var src = extractConst('HOMOLOG_INTERNA_PROJECT_ID_REAL') + '\n'
  + extractConst('HOMOLOG_INTERNA_PROJECT_ID_TESTE_LOCAL') + '\n'
  + extractConst('HOMOLOG_INTERNA_HOSTNAMES_REAIS') + '\n'
  + extractFn('_homologComputeMode') + '\n'
  + extractFn('_homologValidateProjectId') + '\n'
  + extractFn('_homologInternaComputeMode') + '\n'
  + extractFn('_resolveAppEnvironment') + '\n'
  + extractFn('_appEnvValidateProjectId') + '\n';
src += 'module.exports = { _homologInternaComputeMode, _resolveAppEnvironment, _appEnvValidateProjectId, HOMOLOG_INTERNA_PROJECT_ID_REAL, HOMOLOG_INTERNA_PROJECT_ID_TESTE_LOCAL };';
var modPath = path.join(__dirname, '_homolog_interna_guard_extracted.tmp.js');
fs.writeFileSync(modPath, src);
var { _homologInternaComputeMode, _resolveAppEnvironment, _appEnvValidateProjectId, HOMOLOG_INTERNA_PROJECT_ID_REAL, HOMOLOG_INTERNA_PROJECT_ID_TESTE_LOCAL } = require(modPath);
fs.unlinkSync(modPath);

console.log('\n' + '='.repeat(64));
console.log(' test_homolog_interna_guard.js — funções reais extraídas de index.html');
console.log('='.repeat(64) + '\n');

console.log('-- _homologInternaComputeMode --');
test('hostname real do Hosting homolog_interna → "real"', _homologInternaComputeMode('erp-vrmarcas-cia-interna.web.app', new URLSearchParams()), 'real');
test('hostname .firebaseapp.com do mesmo projeto → "real"', _homologInternaComputeMode('erp-vrmarcas-cia-interna.firebaseapp.com', new URLSearchParams()), 'real');
test('localhost + ?homolog_interna_local_test=1 → "teste_local"', _homologInternaComputeMode('localhost', new URLSearchParams('homolog_interna_local_test=1')), 'teste_local');
test('127.0.0.1 + ?homolog_interna_local_test=1 → "teste_local"', _homologInternaComputeMode('127.0.0.1', new URLSearchParams('homolog_interna_local_test=1')), 'teste_local');
test('localhost SEM o parâmetro → null (nunca ativa por acidente)', _homologInternaComputeMode('localhost', new URLSearchParams()), null);
test('localhost + ?emulator=1 (parâmetro do OUTRO modo) → null, nunca confunde', _homologInternaComputeMode('localhost', new URLSearchParams('emulator=1')), null);
test('produção real (erp-vrmarcas.web.app) + parâmetro → null (hostname manda, nunca um parâmetro ativa em cima de produção)', _homologInternaComputeMode('erp-vrmarcas.web.app', new URLSearchParams('homolog_interna_local_test=1')), null);
test('192.168.x.x (rede local, não localhost) + parâmetro → null', _homologInternaComputeMode('192.168.1.10', new URLSearchParams('homolog_interna_local_test=1')), null);

console.log('\n-- _resolveAppEnvironment (nunca dois ambientes ao mesmo tempo) --');
test('produção pura (hostname real, sem nenhum parâmetro)', _resolveAppEnvironment('erp-vrmarcas.web.app', new URLSearchParams()), { env: 'producao', homologInternaKind: null, reason: null });
test('emulador_local (de sempre)', _resolveAppEnvironment('localhost', new URLSearchParams('emulator=1')), { env: 'emulador_local', homologInternaKind: null, reason: null });
test('homolog_interna real (hostname do Hosting publicado)', _resolveAppEnvironment('erp-vrmarcas-cia-interna.web.app', new URLSearchParams()), { env: 'homolog_interna', homologInternaKind: 'real', reason: null });
test('homolog_interna teste_local (localhost + parâmetro específico)', _resolveAppEnvironment('localhost', new URLSearchParams('homolog_interna_local_test=1')), { env: 'homolog_interna', homologInternaKind: 'teste_local', reason: null });
test('CONFLITO: os dois parâmetros juntos na mesma URL → recusado, nunca "o primeiro vence"', _resolveAppEnvironment('localhost', new URLSearchParams('emulator=1&homolog_interna_local_test=1')).env, 'conflito');

console.log('\n-- _appEnvValidateProjectId (fail-closed, nunca aceita projectId errado) --');
test('homolog_interna real + projectId exato → ok', _appEnvValidateProjectId({ env: 'homolog_interna', homologInternaKind: 'real' }, HOMOLOG_INTERNA_PROJECT_ID_REAL), { ok: true, mode: 'homolog_interna_real' });
test('homolog_interna real + projectId demo- (teste_local por engano) → BLOQUEADO', _appEnvValidateProjectId({ env: 'homolog_interna', homologInternaKind: 'real' }, HOMOLOG_INTERNA_PROJECT_ID_TESTE_LOCAL).ok, false);
test('homolog_interna real + projectId de PRODUÇÃO → BLOQUEADO', _appEnvValidateProjectId({ env: 'homolog_interna', homologInternaKind: 'real' }, 'erp-vrmarcas').ok, false);
test('homolog_interna teste_local + projectId gêmeo exato → ok', _appEnvValidateProjectId({ env: 'homolog_interna', homologInternaKind: 'teste_local' }, HOMOLOG_INTERNA_PROJECT_ID_TESTE_LOCAL), { ok: true, mode: 'homolog_interna_teste_local' });
test('homolog_interna teste_local + projectId do OUTRO emulador (demo-erp-homolog) → BLOQUEADO (nunca mistura)', _appEnvValidateProjectId({ env: 'homolog_interna', homologInternaKind: 'teste_local' }, 'demo-erp-homolog').ok, false);
test('homolog_interna teste_local + projectId REAL → BLOQUEADO (impede achar que está no publicado)', _appEnvValidateProjectId({ env: 'homolog_interna', homologInternaKind: 'teste_local' }, HOMOLOG_INTERNA_PROJECT_ID_REAL).ok, false);
test('conflito → sempre BLOQUEADO, qualquer projectId', _appEnvValidateProjectId({ env: 'conflito', reason: 'x' }, 'qualquer').ok, false);
test('produção → sempre ok, independe do projectId', _appEnvValidateProjectId({ env: 'producao' }, 'erp-vrmarcas'), { ok: true, mode: 'production' });

console.log('\n' + '='.repeat(64));
console.log(' RESULTADO: ' + passed + ' passed, ' + failed + ' failed');
console.log('='.repeat(64));
if (failed > 0) { console.log('\nAlguns testes falharam.\n'); process.exit(1); }
console.log('\nTodos os testes passaram.\n');
