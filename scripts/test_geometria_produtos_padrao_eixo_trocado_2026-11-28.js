/**
 * test_geometria_produtos_padrao_eixo_trocado_2026-11-28.js
 *
 * AUDITORIA GEOMÉTRICA RIGOROSA (pedida pelo usuário) — achado real: a
 * primeira auditoria desta sessão (que só checava "a área é positiva?")
 * classificou Armário/Expositor/Totem/Organizador/Galheteiro/Porta
 * documentos/Porta pasta como CORRETO sem validar o PAPEL FÍSICO de cada
 * peça. Validando contra o padrão já comprovado e corrigido em Caixa
 * (RODADA DE CORREÇÃO 2026-09-10, Bloco 4) e Urna (RODADA CIRÚRGICA
 * 2026-09-10) — peça horizontal (Base/Tampo/Tampa) = Comprimento(L) ×
 * Largura(A); peça vertical de frente/trás (Fundo/Frente/Porta) =
 * Comprimento(L) × Altura(P); Lateral = Altura(P) × Largura(A) — os
 * mesmos 7 produtos têm o eixo Largura(A)↔Altura(P) trocado entre a peça
 * horizontal e a peça vertical de frente/trás: Tampo/Base saem com a
 * profundidade da ALTURA do móvel (ex.: um guarda-roupa de 180cm de
 * altura gera um "Tampo" 180cm de profundidade); Fundo/Frente/Porta saem
 * com a altura da LARGURA do móvel (o mesmo guarda-roupa gera um "Fundo"
 * de só 36,4cm de altura, quando deveria ter quase a altura toda).
 *
 * Dimensões de teste REAIS e assimétricas (nunca iguais entre si — uma
 * troca de eixos fica mascarada se os três valores coincidirem):
 * Comprimento=100cm, Largura/Profundidade=40cm, Altura=180cm, e=1,8cm.
 *
 * Função sob teste extraída de index.html (nunca reimplementada):
 * PLAN_RECIPES (objeto completo, incluindo Caixa/Urna como referência
 * comprovada e os 7 produtos corrigidos nesta rodada).
 *
 * Uso: node scripts/test_geometria_produtos_padrao_eixo_trocado_2026-11-28.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function extractVarBrace(marker) {
  var start = html.indexOf(marker);
  if (start < 0) throw new Error('Variável não encontrada — ' + marker);
  var braceOpen = html.indexOf('{', start);
  var depth = 0, i = braceOpen;
  for (; i < html.length; i++) { if (html[i] === '{') depth++; else if (html[i] === '}') { depth--; if (depth === 0) break; } }
  return html.slice(start, i + 1) + ';';
}
var src = extractVarBrace('var PLAN_RECIPES') + '\nmodule.exports = { PLAN_RECIPES: PLAN_RECIPES };';
var modPath = path.join(__dirname, '_tmp_geometria_eixo_trocado_extracted.js');
fs.writeFileSync(modPath, src);
delete require.cache[require.resolve(modPath)];
var mod = require(modPath);
try { fs.unlinkSync(modPath); } catch (e) {}

var L = 100, A = 40, P = 180, e = 1.8; // Comprimento, Largura/Profundidade, Altura — assimétricos de propósito

let passed = 0, failed = 0;
function ok(desc, cond, extra) { if (cond) { console.log('  ✅  ' + desc); passed++; } else { console.log('  ❌  ' + desc + (extra ? ' — ' + extra : '')); failed++; } }
function closeTo(a, b, eps) { return Math.abs(a - b) <= (eps == null ? 0.05 : eps); }
function pecasDe(nome) { return mod.PLAN_RECIPES[nome].pieces(L, A, P, e, {}); }
function achar(pecas, nome) { return pecas.find(function (p) { return p.nome === nome; }); }
function temPar(pc, esperado, tol) {
  tol = tol == null ? 0.05 : tol;
  var dims = [pc.larg, pc.alt].sort(function (x, y) { return x - y; });
  var exp = esperado.slice().sort(function (x, y) { return x - y; });
  return Math.abs(dims[0] - exp[0]) <= tol && Math.abs(dims[1] - exp[1]) <= tol;
}

console.log('\n=== GEOMETRIA — eixo Largura(A)↔Altura(P) trocado em 7 produtos padrão (achado 2026-11-28) ===\n');

// ── Referência: Caixa/Urna (já corrigidos em rodada anterior) — provam o padrão ──
(function () {
  var c = pecasDe('Caixa');
  ok('REF — Caixa.Lateral = {P,A} = {180,40} (peça lateral, nunca usa Comprimento)', temPar(achar(c, 'Lateral'), [P, A]));
  ok('REF — Caixa.Base = {L,A} = {100,40} (peça HORIZONTAL usa Largura, nunca Altura)', temPar(achar(c, 'Base'), [L, A]));
  ok('REF — Caixa."Frente/Fundo" = {L,P} = {100,180} (peça VERTICAL frente/trás usa Altura, nunca Largura)', temPar(achar(c, 'Frente/Fundo'), [L, P], 3));
})();

// ── Os 7 produtos corrigidos nesta rodada ──
// insetLarg = desconto já existente na dimensão de largura (L), NUNCA
// alterado por esta correção; insetAlt = o mesmo desconto que ANTES
// descontava de A (errado) e agora desconta de P (correto) — mesma
// magnitude, variável corrigida.
var CASOS = [
  { nome: 'Armário', horizontais: ['Tampo', 'Base'], verticais: [{ nome: 'Fundo', insetLarg: 2 * e, insetAlt: 2 * e }, { nome: 'Porta', insetLarg: 2 * e, insetAlt: 2 * e, largMeio: true }] },
  { nome: 'Expositor', horizontais: ['Tampo', 'Base'], verticais: [{ nome: 'Fundo', insetLarg: 2 * e, insetAlt: 2 * e }] },
  { nome: 'Totem', horizontais: ['Tampo', 'Base'], verticais: [{ nome: 'Frente', insetLarg: 2 * e, insetAlt: 2 * e }] },
  { nome: 'Organizador', horizontais: ['Base'], verticais: [{ nome: 'Fundo', insetLarg: 2 * e, insetAlt: e }] },
  { nome: 'Galheteiro', horizontais: ['Base'], verticais: [{ nome: 'Fundo', insetLarg: 2 * e, insetAlt: e }] },
  { nome: 'Porta documentos', horizontais: ['Base'], verticais: [{ nome: 'Fundo', insetLarg: 2 * e, insetAlt: e }] },
  { nome: 'Porta pasta', horizontais: ['Base'], verticais: [{ nome: 'Fundo', insetLarg: 2 * e, insetAlt: e }] },
];

CASOS.forEach(function (caso) {
  var pecas = pecasDe(caso.nome);
  var lateral = achar(pecas, 'Lateral');
  if (lateral) ok(caso.nome + '.Lateral = {P,A} = {' + P + ',' + A + '} (preservado, já estava correto)', temPar(lateral, [P, A]));

  caso.horizontais.forEach(function (nomePeca) {
    var pc = achar(pecas, nomePeca);
    // Largura(A) é o que esta correção fixa; o desconto de 2e no
    // Comprimento(L) já existia antes (não faz parte deste achado).
    var largEsperada = L - (2 * e);
    ok(caso.nome + '.' + nomePeca + ' ≈ {' + largEsperada + ',' + A + '} — peça HORIZONTAL usa Largura(A), nunca Altura(P)', temPar(pc, [largEsperada, A], 0.05), 'obtido=' + pc.larg + '×' + pc.alt);
  });
  caso.verticais.forEach(function (spec) {
    var pc = achar(pecas, spec.nome);
    var largEsperada = spec.largMeio ? (L - spec.insetLarg) / 2 : (L - spec.insetLarg);
    var altEsperada = P - spec.insetAlt;
    ok(caso.nome + '.' + spec.nome + ' ≈ {' + Math.round(largEsperada * 10) / 10 + ',' + Math.round(altEsperada * 10) / 10 + '} — peça VERTICAL frente/trás usa Altura(P), nunca Largura(A)', temPar(pc, [largEsperada, altEsperada], 0.05), 'obtido=' + pc.larg + '×' + pc.alt);
  });
});

// ── Confirma que peças NÃO envolvidas no bug continuam exatamente iguais ──
(function () {
  var g = pecasDe('Galheteiro');
  var div = achar(g, 'Divisória');
  ok('REGRESSÃO — Galheteiro.Divisória permanece {P-e,A-2e} (mesmo papel do Lateral, não fazia parte do bug, nunca tocada)', temPar(div, [P - e, A - 2 * e], 0.05), 'obtido=' + div.larg + '×' + div.alt);

  var armario = pecasDe('Armário');
  ok('REGRESSÃO — Armário.Lateral (qty=2) preservado', achar(armario, 'Lateral').qty === 2);
  ok('REGRESSÃO — Armário.Porta continua qty=2 (duas portas, só a dimensão mudou)', achar(armario, 'Porta').qty === 2);
})();

console.log('\n' + '='.repeat(70));
console.log(' RESULTADO: ' + passed + ' passaram, ' + failed + ' falharam (' + (passed + failed) + ' total)');
console.log('='.repeat(70) + '\n');
process.exit(failed > 0 ? 1 : 0);
