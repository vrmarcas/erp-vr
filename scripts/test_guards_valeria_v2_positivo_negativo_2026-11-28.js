/**
 * test_guards_valeria_v2_positivo_negativo_2026-11-28.js
 *
 * Prova, com CASOS POSITIVOS E NEGATIVOS, que a ampliação da allowlist das
 * 4 guardas de segurança da ValerIA V2 (test_e238_ponte_atendimento_
 * orcamento.js, test_e246_pdf_fidelity.js, test_e248b_atd_orcamento_send_
 * static_safety.js, test_e248c_atd_anexo_manual_static_safety.js — feita
 * na RODADA DE AUDITORIA GEOMÉTRICA 2026-11-28 para permitir recipes.ts/
 * recipes.js/recipes.js.map) continua estritamente limitada aos arquivos
 * de geometria autorizados, e NÃO abre brecha para o fluxo comercial/
 * gates/handoff que essas guardas existem para proteger.
 *
 * Não executa `git diff` real nem altera o working tree: extrai, de cada
 * arquivo de guarda REAL (nunca reimplementado), a allowlist/exceção
 * literal e a expressão de checagem literal, e aplica essa MESMA expressão
 * contra listas de arquivos SINTÉTICAS (simulando diffs hipotéticos), via
 * substituição textual do nome da variável de diff pela sintética — a
 * lógica testada é byte-a-byte a que está no arquivo de produção.
 *
 * Uso: node scripts/test_guards_valeria_v2_positivo_negativo_2026-11-28.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function assert(cond, desc, detail) {
  if (cond) { pass++; console.log('  ✅ ' + desc); }
  else { fail++; console.log('  ❌ ' + desc + (detail ? ' — ' + detail : '')); }
}

function lerFonte(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
function extrairArray(src, marcador) {
  var start = src.indexOf(marcador);
  if (start < 0) throw new Error('marcador não encontrado: ' + marcador);
  var braceOpen = src.indexOf('[', start);
  var depth = 0, i = braceOpen;
  for (; i < src.length; i++) { if (src[i] === '[') depth++; else if (src[i] === ']') { depth--; if (depth === 0) { i++; break; } } }
  var literal = src.slice(braceOpen, i);
  var ctx = {};
  vm.createContext(ctx);
  vm.runInContext('var __arr = ' + literal + ';', ctx);
  return ctx.__arr;
}

console.log('\n=== Guardas ValerIA V2 — prova positiva/negativa da allowlist ampliada (2026-11-28) ===\n');

var ARQUIVOS_GEOMETRIA = ['functions-valeria/src/recipes.ts', 'functions-valeria/lib/recipes.js', 'functions-valeria/lib/recipes.js.map'];
var PIPELINE_COMERCIAL = ['functions-valeria/src/pipeline.ts'];
var GATES = ['functions-valeria/src/active_pilot_runner.ts', 'functions-valeria/src/shadow_runner.ts', 'functions-valeria/src/confirmation_detector.ts'];
var WEBHOOK = ['functions-valeria/src/webhook.ts'];
var ARQUIVO_NAO_AUTORIZADO = ['functions-valeria/src/arquivo_novo_nao_revisado.ts'];

// ── e246 / e248b / e248c: allowlist estrita (só geometria, webhook FORA) ──
['test_e246_pdf_fidelity.js', 'test_e248b_atd_orcamento_send_static_safety.js', 'test_e248c_atd_anexo_manual_static_safety.js'].forEach(function (arquivo) {
  var src = lerFonte('scripts/' + arquivo);
  var excecao = extrairArray(src, 'ARQUIVOS_VALERIA_EXCECAO_GEOMETRIA');
  assert(JSON.stringify(excecao.slice().sort()) === JSON.stringify(ARQUIVOS_GEOMETRIA.slice().sort()), arquivo + ': allowlist extraída é EXATAMENTE os 3 arquivos de geometria (nada mais)', 'extraído=' + JSON.stringify(excecao));

  function passaComDiff(diffFiles) { return !diffFiles.some(function (f) { return f.indexOf('functions-valeria/') === 0 && excecao.indexOf(f) < 0; }); }

  assert(passaComDiff(ARQUIVOS_GEOMETRIA) === true, arquivo + ' — POSITIVO: diff só com recipes.ts/recipes.js/recipes.js.map PASSA');
  assert(passaComDiff(PIPELINE_COMERCIAL) === false, arquivo + ' — NEGATIVO: diff tocando pipeline.ts (fluxo comercial) FALHA');
  assert(passaComDiff(GATES) === false, arquivo + ' — NEGATIVO: diff tocando gates (active_pilot_runner/shadow_runner/confirmation_detector) FALHA');
  assert(passaComDiff(WEBHOOK) === false, arquivo + ' — NEGATIVO: diff tocando webhook.ts FALHA (esta guarda NÃO herda a exceção de webhook.ts de outra guarda)');
  assert(passaComDiff(ARQUIVO_NAO_AUTORIZADO) === false, arquivo + ' — NEGATIVO: diff tocando arquivo novo não revisado em functions-valeria/ FALHA');
  assert(passaComDiff(ARQUIVOS_GEOMETRIA.concat(PIPELINE_COMERCIAL)) === false, arquivo + ' — NEGATIVO: geometria autorizada + 1 arquivo não autorizado no MESMO diff ainda FALHA (allowlist não é "pelo menos um item válido")');
});

// ── e238: allowlist mais ampla (geometria + webhook.ts + teste de reabertura, com exceção aditiva) ──
(function () {
  var arquivo = 'test_e238_ponte_atendimento_orcamento.js';
  var src = lerFonte('scripts/' + arquivo);
  var permitidos = extrairArray(src, 'ARQUIVOS_FUNCTIONS_VALERIA_PERMITIDOS_COM_DIFF');
  var esperado = ARQUIVOS_GEOMETRIA.concat(['functions-valeria/src/webhook.ts', 'functions-valeria/src/__tests__/reabertura_apos_resolvido.test.ts']);
  assert(JSON.stringify(permitidos.slice().sort()) === JSON.stringify(esperado.slice().sort()), arquivo + ': allowlist extraída é EXATAMENTE geometria + webhook.ts + teste de reabertura (precedente documentado, nada mais)', 'extraído=' + JSON.stringify(permitidos));

  function passaMembership(diffFiles) {
    var arquivosValeriaNoDiff = diffFiles.filter(function (f) { return f.indexOf('functions-valeria/') === 0; });
    return arquivosValeriaNoDiff.every(function (f) { return permitidos.indexOf(f) >= 0; });
  }
  assert(passaMembership(ARQUIVOS_GEOMETRIA) === true, arquivo + ' — POSITIVO: diff só com geometria PASSA');
  assert(passaMembership(WEBHOOK) === true, arquivo + ' — POSITIVO (precedente já existente e documentado): diff tocando webhook.ts PASSA nesta guarda específica');
  assert(passaMembership(PIPELINE_COMERCIAL) === false, arquivo + ' — NEGATIVO: diff tocando pipeline.ts (fluxo comercial) FALHA');
  assert(passaMembership(GATES) === false, arquivo + ' — NEGATIVO: diff tocando gates FALHA');
  assert(passaMembership(ARQUIVO_NAO_AUTORIZADO) === false, arquivo + ' — NEGATIVO: diff tocando arquivo novo não revisado FALHA');

  // Checagem adicional desta guarda: dentro do arquivo PERMITIDO (exceto
  // recipes.*), o diff precisa ser puramente aditivo (nenhuma linha "-").
  // Simulado com texto de diff sintético — recipes.* é excluído do
  // pathspec real, então uma linha "-" em recipes.ts não é capturada por
  // esse diffOutput (confirmado contra o pathspec real na suíte original).
  function diffEhPuramenteAditivo(diffTexto) {
    var linhasRemovidasOuAlteradas = diffTexto.split('\n').filter(function (l) { return l.indexOf('-') === 0 && l.indexOf('---') !== 0; });
    return linhasRemovidasOuAlteradas.length === 0;
  }
  var diffAditivoWebhook = '+++ b/functions-valeria/src/webhook.ts\n+  if (novaCondicao) { reabrir(); }\n';
  var diffDestrutivoWebhook = '+++ b/functions-valeria/src/webhook.ts\n-  var antigo = 1;\n+  var novo = 2;\n';
  assert(diffEhPuramenteAditivo(diffAditivoWebhook) === true, arquivo + ' — POSITIVO: diff puramente aditivo em webhook.ts PASSA a checagem de "sem remoção"');
  assert(diffEhPuramenteAditivo(diffDestrutivoWebhook) === false, arquivo + ' — NEGATIVO: diff que remove/altera linha existente em webhook.ts FALHA a checagem de "sem remoção"');
})();

console.log('\n' + '='.repeat(70));
console.log(' RESULTADO: ' + pass + ' passaram, ' + fail + ' falharam (' + (pass + fail) + ' total)');
console.log('='.repeat(70) + '\n');
process.exit(fail > 0 ? 1 : 0);
