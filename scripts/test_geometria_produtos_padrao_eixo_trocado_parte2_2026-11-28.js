/**
 * test_geometria_produtos_padrao_eixo_trocado_parte2_2026-11-28.js
 *
 * Continuação da auditoria geométrica rigorosa de 2026-11-28 (ver
 * test_geometria_produtos_padrao_eixo_trocado_2026-11-28.js, que cobriu
 * Armário/Expositor/Totem/Organizador/Galheteiro/Porta documentos/Porta
 * pasta). Completando a varredura dos 14 produtos de PLAN_RECIPES,
 * aplicando o MESMO padrão físico comprovado (peça horizontal =
 * Comprimento(L) × Largura(A); peça vertical de frente/trás = Comprimento(L)
 * × Altura(P); Lateral = Altura(P) × Largura(A)) aos 5 produtos ainda não
 * auditados sob esse critério (Porta tablet, Prateleira, Bandeja, Púlpito,
 * Suporte), encontra o MESMO bug (Largura(A)↔Altura(P) trocado) em mais 3:
 *
 *  - Prateleira.Tampo usava Altura(P) em vez de Largura(A).
 *  - Púlpito.Frente usava Largura(A) em vez de Altura(P); Púlpito.Tampo
 *    usava Altura(P) em vez de Largura(A) — as duas peças tinham os papéis
 *    exatamente trocados entre si.
 *  - Suporte.Base usava Altura(P) (com fallback para Comprimento) em vez de
 *    Largura(A).
 *
 * Porta tablet (dim3d:false, produto 2D sem a estrutura caixa/lateral) e
 * Bandeja (estrutura diferente: "Fundo" é a base plana, não uma parede de
 * trás) foram revisados e NÃO apresentam o bug — ver asserções de
 * regressão abaixo que provam que eles já estavam corretos e não foram
 * tocados.
 *
 * Púlpito.Base usa uma fração de Altura (Math.round(P*0.35*10)/10) que NÃO
 * é uma simples troca de variável — é uma fórmula derivada cujo propósito
 * de design não está documentado. Por isso NÃO foi alterada nesta rodada;
 * fica como pendência explícita para validação humana (ver checkpoint).
 *
 * Dimensões de teste REAIS e assimétricas (mesmas da parte 1, para
 * consistência): Comprimento=100cm, Largura/Profundidade=40cm, Altura=180cm,
 * e=1,8cm.
 *
 * Função sob teste extraída de index.html (nunca reimplementada):
 * PLAN_RECIPES (objeto completo).
 *
 * Uso: node scripts/test_geometria_produtos_padrao_eixo_trocado_parte2_2026-11-28.js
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
var modPath = path.join(__dirname, '_tmp_geometria_eixo_trocado_parte2_extracted.js');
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

console.log('\n=== GEOMETRIA (parte 2) — eixo Largura(A)↔Altura(P) trocado em Prateleira/Púlpito/Suporte ===\n');

// ── Prateleira: Suporte = Lateral-equivalente (preservado), Tampo = horizontal (corrigido) ──
(function () {
  var p = pecasDe('Prateleira');
  var suporte = achar(p, 'Suporte');
  ok('Prateleira.Suporte = {P,A} = {' + P + ',' + A + '} (papel de Lateral, já estava correto, preservado)', temPar(suporte, [P, A]), 'obtido=' + suporte.larg + '×' + suporte.alt);
  ok('Prateleira.Suporte qty=2 preservado', suporte.qty === 2);
  var tampo = achar(p, 'Tampo');
  ok('Prateleira.Tampo = {L,A} = {' + L + ',' + A + '} — peça HORIZONTAL usa Largura(A), nunca Altura(P)', temPar(tampo, [L, A]), 'obtido=' + tampo.larg + '×' + tampo.alt);
})();

// ── Suporte: Lateral (preservado), Base = horizontal (corrigido) ──
(function () {
  var s = pecasDe('Suporte');
  var lateral = achar(s, 'Lateral');
  ok('Suporte.Lateral = {P,A} = {' + P + ',' + A + '} (já estava correto, preservado)', temPar(lateral, [P, A]), 'obtido=' + lateral.larg + '×' + lateral.alt);
  ok('Suporte.Lateral qty=2 preservado', lateral.qty === 2);
  var base = achar(s, 'Base');
  ok('Suporte.Base = {L,A} = {' + L + ',' + A + '} — peça HORIZONTAL usa Largura(A), nunca Altura(P)', temPar(base, [L, A]), 'obtido=' + base.larg + '×' + base.alt);
})();

// ── Púlpito: Lateral (preservado), Frente = vertical frente/trás (corrigido),
//    Tampo = horizontal (corrigido), Base.alt = fórmula derivada (NÃO tocada,
//    pendência explícita de validação humana) ──
(function () {
  var pu = pecasDe('Púlpito');
  var lateral = achar(pu, 'Lateral');
  ok('Púlpito.Lateral = {P,A} = {' + P + ',' + A + '} (já estava correto, preservado)', temPar(lateral, [P, A]), 'obtido=' + lateral.larg + '×' + lateral.alt);

  var largEsperadaVF = L - (2 * e);
  var frente = achar(pu, 'Frente');
  ok('Púlpito.Frente ≈ {' + largEsperadaVF + ',' + (P - 2 * e) + '} — peça VERTICAL (frente inclinada) usa Altura(P), nunca Largura(A)', temPar(frente, [largEsperadaVF, P - 2 * e], 0.05), 'obtido=' + frente.larg + '×' + frente.alt);

  var tampo = achar(pu, 'Tampo');
  ok('Púlpito.Tampo ≈ {' + largEsperadaVF + ',' + A + '} — peça HORIZONTAL usa Largura(A), nunca Altura(P)', temPar(tampo, [largEsperadaVF, A], 0.05), 'obtido=' + tampo.larg + '×' + tampo.alt);

  var base = achar(pu, 'Base');
  ok('Púlpito.Base.larg ≈ ' + largEsperadaVF + ' (Comprimento, não faz parte deste achado, preservado)', closeTo(base.larg, largEsperadaVF, 0.05), 'obtido=' + base.larg);
  var altEsperadaBase = Math.round(P * 0.35 * 10) / 10;
  ok('PENDÊNCIA (não corrigida nesta rodada) — Púlpito.Base.alt permanece Math.round(Altura×0,35,1) = ' + altEsperadaBase + ' — fórmula derivada sem relação documentada com Largura(A); requer validação humana do design antes de qualquer correção', closeTo(base.alt, altEsperadaBase, 0.05), 'obtido=' + base.alt);
})();

// ── Revisados e CONFIRMADOS CORRETOS (não fazem parte do bug, não tocados) ──
(function () {
  var pt = pecasDe('Porta tablet');
  var frente = achar(pt, 'Frente');
  ok('REVISADO/OK — Porta tablet.Frente = {L,A} = {' + L + ',' + A + '} (produto 2D, dim3d:false; painel frontal plano de altura A — não segue a convenção de caixa 3D)', temPar(frente, [L, A]));
  var apoio = achar(pt, 'Base/Apoio');
  ok('REVISADO/OK — Porta tablet."Base/Apoio" = {L,P} = {' + L + ',' + P + '} (apoio cuja profundidade é a Altura informada — papel de suporte, não de peça horizontal da caixa)', temPar(apoio, [L, P]));

  var b = pecasDe('Bandeja');
  var fundo = achar(b, 'Fundo');
  ok('REVISADO/OK — Bandeja.Fundo = {L,A} = {' + L + ',' + A + '} (aqui "Fundo" é a base plana da bandeja — papel de peça horizontal, não de parede de trás — já estava correto)', temPar(fundo, [L, A]));
  var bl = achar(b, 'Borda longa');
  ok('REVISADO/OK — Bandeja."Borda longa" = {L,P} = {' + L + ',' + P + '} (parede ao longo do Comprimento, altura = Altura — já estava correto)', temPar(bl, [L, P]));
  var bc = achar(b, 'Borda curta');
  ok('REVISADO/OK — Bandeja."Borda curta" ≈ {A-2e,P} (parede ao longo da Largura, altura = Altura — já estava correto)', temPar(bc, [A - 2 * e, P], 0.05), 'obtido=' + bc.larg + '×' + bc.alt);
})();

console.log('\n' + '='.repeat(70));
console.log(' RESULTADO: ' + passed + ' passaram, ' + failed + ' falharam (' + (passed + failed) + ' total)');
console.log('='.repeat(70) + '\n');
process.exit(failed > 0 ? 1 : 0);
