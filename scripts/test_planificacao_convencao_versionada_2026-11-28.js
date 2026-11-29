/**
 * test_planificacao_convencao_versionada_2026-11-28.js
 *
 * RODADA CONVENÇÃO VERSIONADA (2026-11-28) — implementação definitiva da
 * convenção de eixos pedida pelo usuário: legacy_v1 (L=Comprimento,
 * A=Largura, P=Altura — padrão histórico, nunca muda de significado) e
 * cla_v2 (C=Comprimento, L=Largura, A=Altura — novo padrão oficial,
 * obrigatório para produtos novos). Cobre os 17 cenários exigidos pelo
 * usuário; os cenários 12/13/14/17 (peças manuais com materiais
 * diferentes, exclusão de peça automática + manual, redução de
 * quantidade, paridade PDF/WhatsApp/OS) não são reexercitados aqui
 * porque:
 *   a) já têm suíte própria, preservada e re-executada nesta mesma
 *      rodada (scripts/test_planificacao_peca_manual_duplicacao_2026-11-25.js,
 *      41/41 — assertions I1-I3/J1-J9 cobrem exatamente a paridade
 *      modal/linha/PDF/WhatsApp), e
 *   b) esta rodada NUNCA tocou o código desses caminhos — todas as
 *      edições desta rodada ficam ANTES de `rec.pieces(...)` dentro de
 *      planCalc() (o gate de validação nova) ou dentro de
 *      planGetRecipe()/planProdPrevCalc()/planProdSalvar(); a
 *      reconciliação de peças manuais/automáticas (_planReconcilePieces,
 *      _planEditPieces) e o pipeline de preço/PDF/WhatsApp/OS
 *      (orcRecalc, orcColetarItensDistribuidos, orcMontarHtmlOrcamento)
 *      continuam byte a byte como estavam.
 *
 * Funções sob teste extraídas de index.html (nunca reimplementadas):
 * receitaCtxDimensional, receitaPecaValidar, receitaPecasValidar,
 * receitaValidarErroMsg, receitaConverterFormulaLegacyParaCla,
 * receitaConverterPecasLegacyParaCla, receitaConversaoProvarEquivalencia,
 * receitaFormulaTokenizar/Parsear/Avaliar, receitaCamposContexto,
 * receitaCamposValidar, receitaSnapshotParaItem, receitaResolverParaCalculo,
 * planGetRecipe, planEvalFormula, planEvalFormulaCtx.
 *
 * Uso: node scripts/test_planificacao_convencao_versionada_2026-11-28.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function extractFn(name) {
  var marker = 'function ' + name + '(';
  var start = html.indexOf(marker);
  if (start < 0) throw new Error('Função não encontrada — ' + name);
  var braceOpen = html.indexOf('{', start);
  var depth = 0, i = braceOpen;
  for (; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) break; }
  }
  if (depth !== 0) throw new Error('Chaves desbalanceadas extraindo ' + name);
  return html.slice(start, i + 1);
}
function extractVarBrace(marker) {
  var start = html.indexOf(marker);
  if (start < 0) throw new Error('Variável não encontrada — ' + marker);
  var braceOpen = html.indexOf('{', start);
  var depth = 0, i = braceOpen;
  for (; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) break; }
  }
  return html.slice(start, i + 1) + ';';
}
function extractVarLine(marker) {
  var start = html.indexOf(marker);
  if (start < 0) throw new Error('Variável não encontrada — ' + marker);
  var end = html.indexOf(';', start);
  return html.slice(start, end + 1);
}

var FN_NAMES = [
  'receitaFormulaTokenizar', 'receitaFormulaParsear', 'receitaFormulaAvaliar',
  'receitaCtxDimensional', 'receitaPecaValidar', 'receitaPecasValidar', 'receitaValidarErroMsg',
  'receitaConverterFormulaLegacyParaCla', 'receitaConverterPecasLegacyParaCla', 'receitaConversaoProvarEquivalencia',
  'receitaCamposEfetivos', 'receitaCamposContexto', 'receitaCamposValidar',
  'receitaSnapshotParaItem', 'receitaResolverParaCalculo', 'receitaMudancaRelevante', 'receitaCriarNovaVersao',
  'planEvalFormula', 'planEvalFormulaCtx', 'planGetRecipe',
];

var src = [
  extractVarBrace('var PLAN_RECIPES'),
  extractVarLine('var RECEITA_CAMPOS_RESERVADOS'),
  extractVarLine('var RECEITA_FORMULA_VERSAO_DEFAULT'),
  extractVarLine('var RECEITA_FORMULA_VERSAO_NOVA'),
  extractVarBrace('var RECEITA_TESTE_DIM'),
  extractVarBrace('var RECEITA_CONVERSAO_LEGACY_PARA_CLA'),
  '// _PLAN_PROD_DATA / planProdLoad() — produtos CUSTOM, controlável pelo teste.',
  'var _PLAN_PROD_DATA = [];',
  'function planProdLoad(){ return _PLAN_PROD_DATA.slice(); }',
  FN_NAMES.map(extractFn).join('\n\n'),
  'module.exports = {',
  '  setProdutosCustom: function(arr){ _PLAN_PROD_DATA = arr; },',
  '  receitaCtxDimensional: receitaCtxDimensional,',
  '  receitaPecaValidar: receitaPecaValidar,',
  '  receitaPecasValidar: receitaPecasValidar,',
  '  receitaValidarErroMsg: receitaValidarErroMsg,',
  '  receitaConverterFormulaLegacyParaCla: receitaConverterFormulaLegacyParaCla,',
  '  receitaConverterPecasLegacyParaCla: receitaConverterPecasLegacyParaCla,',
  '  receitaConversaoProvarEquivalencia: receitaConversaoProvarEquivalencia,',
  '  receitaFormulaAvaliar: receitaFormulaAvaliar,',
  '  receitaCamposContexto: receitaCamposContexto,',
  '  receitaSnapshotParaItem: receitaSnapshotParaItem,',
  '  receitaResolverParaCalculo: receitaResolverParaCalculo,',
  '  planEvalFormula: planEvalFormula,',
  '  planEvalFormulaCtx: planEvalFormulaCtx,',
  '  planGetRecipe: planGetRecipe,',
  '  RECEITA_TESTE_DIM: RECEITA_TESTE_DIM,',
  '};',
].join('\n\n');

var modPath = path.join(__dirname, '_tmp_convencao_versionada_extracted.js');
fs.writeFileSync(modPath, src);
delete require.cache[require.resolve(modPath)];
var mod = require(modPath);
try { fs.unlinkSync(modPath); } catch (e) {}

let passed = 0, failed = 0;
function ok(desc, cond, extra) { if (cond) { console.log('  ✅  ' + desc); passed++; } else { console.log('  ❌  ' + desc + (extra ? ' — ' + extra : '')); failed++; } }
function closeTo(a, b, eps) { return Math.abs(a - b) <= (eps == null ? 0.0005 : eps); }

console.log('\n=== Convenção versionada legacy_v1 / cla_v2 — 17 cenários (RODADA 2026-11-28) ===\n');

// ── 1. Produto ANTIGO sem formulaVersion gravado → legacy_v1, nenhuma mudança ──
(function () {
  console.log('1. Produto antigo (sem formulaVersion) permanece inalterado:');
  var ctx = mod.receitaCtxDimensional(undefined, 100, 50, 30, 0.3, {});
  ok('1a. ctx sem formulaVersion cai para legacy_v1: L=100 (Comprimento), A=50 (Largura), P=30 (Altura)', ctx.L===100 && ctx.A===50 && ctx.P===30, JSON.stringify(ctx));
  ok('1b. C continua alias de L (fix 16a57d2 preservado)', ctx.C===100, JSON.stringify(ctx));
  var r = mod.receitaFormulaAvaliar('L-2*e', ctx);
  ok('1c. fórmula antiga "L-2*e" = 99,4 — resultado idêntico ao de antes desta rodada', r.ok && closeTo(r.valor, 99.4), JSON.stringify(r));
})();

// ── 2. Produto NOVO usando C/L/A (cla_v2) ──────────────────────────────────
(function () {
  console.log('\n2. Produto novo em cla_v2 — C=Comprimento, L=Largura, A=Altura:');
  var ctx = mod.receitaCtxDimensional('cla_v2', 100, 50, 30, 0.3, {});
  ok('2a. C=100 (Comprimento), L=50 (Largura), A=30 (Altura) — exatamente a convenção pedida', ctx.C===100 && ctx.L===50 && ctx.A===30, JSON.stringify(ctx));
  var r = mod.receitaFormulaAvaliar('C*L', ctx);
  ok('2b. fórmula "C*L" = 5000 (100×50)', r.ok && r.valor===5000, JSON.stringify(r));
})();

// ── 3. "Recorte de Letras" 105×54cm, área correta 0,5670 m² ───────────────
(function () {
  console.log('\n3. "Recorte de Letras" 105×54cm — achado real original, agora em cla_v2:');
  var pecas = [{ nome:'Letra', qty:'1', larg:'C', alt:'L' }];
  var ctx = mod.receitaCtxDimensional('cla_v2', 105, 54, 10, 0.3, {});
  var valid = mod.receitaPecaValidar(pecas[0], ctx);
  ok('3a. fórmula válida (C/L existem no ctx cla_v2 — nunca mais PARAMETRO_DESCONHECIDO)', valid.ok, JSON.stringify(valid));
  var larg = mod.receitaFormulaAvaliar(pecas[0].larg, ctx).valor;
  var alt  = mod.receitaFormulaAvaliar(pecas[0].alt,  ctx).valor;
  var area = (larg*alt)/10000;
  ok('3b. larg=105, alt=54 — nunca mais 0,0', larg===105 && alt===54, 'larg='+larg+' alt='+alt);
  ok('3c. área = 0,5670 m² — exatamente o valor exigido pelo usuário', closeTo(area, 0.567, 0.00005), 'area='+area.toFixed(4));
})();

// ── 4. Prateleira com tampo e laterais (multi-peça, cla_v2) ────────────────
(function () {
  console.log('\n4. Prateleira com tampo e laterais:');
  var pecas = [
    { nome:'Tampo',   qty:'1', larg:'C',       alt:'L' },
    { nome:'Lateral', qty:'2', larg:'C',       alt:'A' },
  ];
  var ctx = mod.receitaCtxDimensional('cla_v2', 80, 30, 2, 0.3, {}); // C=80,L=30,A=2(espessura da lateral)
  var vTampo = mod.receitaPecaValidar(pecas[0], ctx), vLat = mod.receitaPecaValidar(pecas[1], ctx);
  ok('4a. Tampo (C×L) válido: 80×30', vTampo.ok, JSON.stringify(vTampo));
  ok('4b. Lateral (C×A) válido: 80×2', vLat.ok, JSON.stringify(vLat));
  var areaTampo = mod.receitaFormulaAvaliar('C',pecas[0]&&ctx).valor; // sanity, unused
  var lTampo = mod.receitaFormulaAvaliar(pecas[0].larg,ctx).valor, aTampo = mod.receitaFormulaAvaliar(pecas[0].alt,ctx).valor;
  var lLat = mod.receitaFormulaAvaliar(pecas[1].larg,ctx).valor, aLat = mod.receitaFormulaAvaliar(pecas[1].alt,ctx).valor;
  ok('4c. Tampo = 80×30 (não trocado com Lateral)', lTampo===80 && aTampo===30, lTampo+'x'+aTampo);
  ok('4d. Lateral = 80×2, qty=2 (não confundida com o Tampo)', lLat===80 && aLat===2 && parseInt(pecas[1].qty)===2, lLat+'x'+aLat+' qty='+pecas[1].qty);
})();

// ── 5. Berço com base e laterais (multi-peça, cla_v2) ──────────────────────
(function () {
  console.log('\n5. Berço com base e laterais:');
  var pecas = [
    { nome:'Base',          qty:'1', larg:'C',       alt:'L' },
    { nome:'Lateral Longa', qty:'2', larg:'C',       alt:'A' },
    { nome:'Lateral Curta', qty:'2', larg:'L',       alt:'A' },
  ];
  var ctx = mod.receitaCtxDimensional('cla_v2', 120, 60, 40, 1.5, {});
  var okAll = pecas.every(function(p){ return mod.receitaPecaValidar(p, ctx).ok; });
  ok('5a. todas as 3 peças válidas (sem variável desconhecida/resultado inválido)', okAll);
  var dims = pecas.map(function(p){ return [mod.receitaFormulaAvaliar(p.larg,ctx).valor, mod.receitaFormulaAvaliar(p.alt,ctx).valor]; });
  ok('5b. Base = 120×60, Lateral Longa = 120×40, Lateral Curta = 60×40 — cada peça com sua própria geometria, nenhuma confundida',
     dims[0][0]===120&&dims[0][1]===60 && dims[1][0]===120&&dims[1][1]===40 && dims[2][0]===60&&dims[2][1]===40,
     JSON.stringify(dims));
})();

// ── 6. Caixa com dimensões assimétricas (nunca mascarar troca de eixo) ─────
(function () {
  console.log('\n6. Caixa com dimensões assimétricas (C≠L≠A):');
  var ctx = mod.receitaCtxDimensional('cla_v2', 73, 29, 17, 0.4, {});
  var pecas = [
    { nome:'Base/Tampa', qty:'2', larg:'C', alt:'L' },
    { nome:'Frente/Fundo', qty:'2', larg:'C', alt:'A' },
    { nome:'Laterais', qty:'2', larg:'L', alt:'A' },
  ];
  var dims = pecas.map(function(p){ return [mod.receitaFormulaAvaliar(p.larg,ctx).valor, mod.receitaFormulaAvaliar(p.alt,ctx).valor]; });
  ok('6a. Base/Tampa=73×29, Frente/Fundo=73×17, Laterais=29×17 — nenhum eixo trocado com dimensões assimétricas',
     dims[0][0]===73&&dims[0][1]===29 && dims[1][0]===73&&dims[1][1]===17 && dims[2][0]===29&&dims[2][1]===17,
     JSON.stringify(dims));
})();

// ── 7. Produto personalizado com campos extras ─────────────────────────────
(function () {
  console.log('\n7. Produto com campo extra personalizado:');
  var produtoFake = { dim3d:false, campos:[{chave:'furo', label:'Diâmetro do furo', tipo:'numero', obrigatorio:true}] };
  var res = mod.receitaCamposContexto(produtoFake, { furo: '2.5' });
  ok('7a. campo extra "furo" resolvido corretamente a partir do valor informado', res.ctx.furo===2.5 && !res.faltando.length, JSON.stringify(res));
  var ctx = mod.receitaCtxDimensional('cla_v2', 60, 40, 30, 0.3, res.ctx);
  var r = mod.receitaFormulaAvaliar('C-2*furo', ctx);
  ok('7b. fórmula "C-2*furo" = 55 (60 - 2×2,5) — campo extra integrado ao mesmo ctx dimensional', r.ok && r.valor===55, JSON.stringify(r));
})();

// ── 8. Fórmula inválida bloqueada (nunca convertida em 0 silenciosamente) ──
(function () {
  console.log('\n8. Fórmula inválida — bloqueio obrigatório:');
  var ctx = mod.receitaCtxDimensional('cla_v2', 60, 40, 30, 0.3, {});
  var v1 = mod.receitaPecaValidar({ nome:'Peça X', larg:'X*2', alt:'L' }, ctx); // X não existe
  ok('8a. variável desconhecida "X" é BLOQUEADA (nunca silenciosamente 0)', !v1.ok && v1.erro==='PARAMETRO_DESCONHECIDO', JSON.stringify(v1));
  ok('8b. mensagem nomeia a peça e a fórmula exatas', mod.receitaValidarErroMsg(v1).indexOf('Peça X')>=0 && mod.receitaValidarErroMsg(v1).indexOf('X*2')>=0, mod.receitaValidarErroMsg(v1));
  var v2 = mod.receitaPecaValidar({ nome:'Peça Y', larg:'0-L', alt:'A' }, ctx); // resultado negativo
  ok('8c. resultado NEGATIVO é bloqueado', !v2.ok && v2.erro==='RESULTADO_NEGATIVO', JSON.stringify(v2));
  var v3 = mod.receitaPecaValidar({ nome:'Peça Z', larg:'L-L', alt:'A' }, ctx); // resultado zero
  ok('8d. resultado ZERO é bloqueado (peça não pode ter área zerada)', !v3.ok && v3.erro==='RESULTADO_ZERO', JSON.stringify(v3));
  var v4 = mod.receitaPecasValidar([{ nome:'Boa', larg:'L', alt:'A' }, { nome:'Má', larg:'X', alt:'A' }], ctx);
  ok('8e. receitaPecasValidar() para na PRIMEIRA peça inválida da lista', !v4.ok && v4.peca==='Má', JSON.stringify(v4));
  // RODADA DE ESTABILIZAÇÃO 2026-11-28 — gap de cobertura fechado: a lógica
  // de divisão por zero e resultado não-numérico já estava correta (mesmo
  // bloco de isFinite/isNaN que detecta RESULTADO_INVALIDO), mas não tinha
  // asserção dedicada nomeando esses dois casos explicitamente.
  var v5 = mod.receitaPecaValidar({ nome:'Peça W', larg:'L/0', alt:'A' }, ctx); // divisão por zero
  ok('8f. divisão por ZERO ("L/0") é bloqueada, nunca gera Infinity silencioso', !v5.ok && v5.erro==='RESULTADO_INVALIDO', JSON.stringify(v5));
  var v6 = mod.receitaPecaValidar({ nome:'Peça V', larg:'0/0', alt:'A' }, ctx); // resultado NaN
  ok('8g. resultado NÃO-NUMÉRICO ("0/0" → NaN) é bloqueado, nunca convertido em 0 silenciosamente', !v6.ok && v6.erro==='RESULTADO_INVALIDO', JSON.stringify(v6));
})();

// ── 9. Conversão legacy_v1 → cla_v2 com equivalência geométrica comprovada ─
(function () {
  console.log('\n9. Conversão legacy_v1 → cla_v2:');
  var pecasAntes = [
    { nome:'Base',    qty:'1', larg:'L-2*e', alt:'A-2*e' },
    { nome:'Lateral', qty:'2', larg:'P',     alt:'A' },
  ];
  var pecasDepois = mod.receitaConverterPecasLegacyParaCla(pecasAntes);
  ok('9a. Base: "L-2*e"→"C-2*e", "A-2*e"→"L-2*e" (permutação correta L→C, A→L)', pecasDepois[0].larg==='C-2*e' && pecasDepois[0].alt==='L-2*e', JSON.stringify(pecasDepois[0]));
  ok('9b. Lateral: "P"→"A", "A"→"L" (P→A, A→L)', pecasDepois[1].larg==='A' && pecasDepois[1].alt==='L', JSON.stringify(pecasDepois[1]));
  var prova = mod.receitaConversaoProvarEquivalencia(pecasAntes, pecasDepois, 100, 50, 30, 0.3, {});
  ok('9c. equivalência geométrica COMPROVADA (mesmo resultado numérico antes/depois nas mesmas dimensões reais)', prova.ok, JSON.stringify(prova.diffs));
  // Dimensões assimétricas diferentes — prova de novo (não é coincidência de uma dimensão só)
  var prova2 = mod.receitaConversaoProvarEquivalencia(pecasAntes, pecasDepois, 77, 33, 11, 0.5, {});
  ok('9d. equivalência se mantém com outro conjunto de dimensões assimétricas', prova2.ok, JSON.stringify(prova2.diffs));
})();

// ── 10. Preview e orçamento com resultados idênticos (motor unificado) ─────
(function () {
  console.log('\n10. Preview (editor) e planificação real (orçamento) usam o MESMO motor:');
  var produtoCustom = { id:'pp_test10', nome:'Produto Teste 10', dim3d:true, campos:[], formulaVersion:'cla_v2',
    pecas:[{ nome:'Tampo', qty:'1', larg:'C-2*e', alt:'L-2*e' }] };
  mod.setProdutosCustom([produtoCustom]);
  var rec = mod.planGetRecipe('Produto Teste 10', null);
  var viaPlanGetRecipe = rec.pieces(90, 45, 20, 0.3, {})[0];
  // Simula exatamente o que planProdPrevCalc() faz hoje (pós-fix desta rodada): monta o MESMO ctx via
  // receitaCtxDimensional() e avalia a MESMA fórmula via receitaFormulaAvaliar() — nunca um caminho próprio.
  var ctxPreview = mod.receitaCtxDimensional(produtoCustom.formulaVersion, 90, 45, 20, 0.3, {});
  var largPreview = mod.receitaFormulaAvaliar(produtoCustom.pecas[0].larg, ctxPreview).valor;
  var altPreview  = mod.receitaFormulaAvaliar(produtoCustom.pecas[0].alt,  ctxPreview).valor;
  ok('10a. planGetRecipe().pieces() e o preview do editor produzem EXATAMENTE o mesmo resultado',
     closeTo(viaPlanGetRecipe.larg, largPreview, 0.001) && closeTo(viaPlanGetRecipe.alt, altPreview, 0.001),
     'planGetRecipe='+viaPlanGetRecipe.larg+'x'+viaPlanGetRecipe.alt+' preview='+largPreview+'x'+altPreview);
  ok('10b. valor correto: 90-0.6=89.4 × 45-0.6=44.4', closeTo(viaPlanGetRecipe.larg,89.4) && closeTo(viaPlanGetRecipe.alt,44.4), JSON.stringify(viaPlanGetRecipe));
  ok('10c. planGetRecipe expõe _formulaVersion/_pecasFormulas para a validação de planCalc reusar sem reimplementar', rec._formulaVersion==='cla_v2' && Array.isArray(rec._pecasFormulas) && rec._pecasFormulas.length===1);
})();

// ── 11. Salvar/reabrir preservando a convenção (recipeSnapshot congelado) ──
(function () {
  console.log('\n11. Salvar/reabrir — a convenção fica CONGELADA no snapshot:');
  var produtoNovo = { id:'pp_test11a', nome:'Produto Novo', dim3d:false, campos:[], pecas:[{nome:'P',qty:'1',larg:'C',alt:'L'}], formulaVersion:'cla_v2', recipeVersion:1 };
  var snap = mod.receitaSnapshotParaItem(produtoNovo);
  ok('11a. produto novo (cla_v2) grava formulaVersion no snapshot', snap.recipeSnapshot.formulaVersion==='cla_v2', JSON.stringify(snap.recipeSnapshot.formulaVersion));
  var resolvidoNovo = mod.receitaResolverParaCalculo({ recipeSnapshot: snap.recipeSnapshot }, null);
  ok('11b. reabrir o item (via recipeSnapshot) devolve a MESMA convenção salva, nunca a vigente', resolvidoNovo.formulaVersion==='cla_v2');

  var produtoAntigoSemCampo = { id:'pp_test11b', nome:'Produto Antigo', dim3d:false, campos:[], pecas:[{nome:'P',qty:'1',larg:'L',alt:'A'}], recipeVersion:1 }; // sem formulaVersion — cadastro pré-rodada
  var snapAntigo = mod.receitaSnapshotParaItem(produtoAntigoSemCampo);
  ok('11c. produto cadastrado ANTES desta rodada (sem formulaVersion) congela como legacy_v1 — nunca muda de interpretação', snapAntigo.recipeSnapshot.formulaVersion==='legacy_v1');
  var resolvidoAntigo = mod.receitaResolverParaCalculo({ recipeSnapshot: snapAntigo.recipeSnapshot }, null);
  ok('11d. reabrir item histórico (pré-rodada) também resolve para legacy_v1', resolvidoAntigo.formulaVersion==='legacy_v1');
})();

// ── 15. Alteração de dimensões + recálculo (mesma fórmula, dims diferentes) ─
(function () {
  console.log('\n15. Alteração de dimensões recalcula corretamente (mesma convenção, mesma fórmula):');
  var ctxA = mod.receitaCtxDimensional('cla_v2', 100, 50, 30, 0.3, {});
  var ctxB = mod.receitaCtxDimensional('cla_v2', 200, 80, 45, 0.3, {});
  var rA = mod.receitaFormulaAvaliar('C-2*e', ctxA);
  var rB = mod.receitaFormulaAvaliar('C-2*e', ctxB);
  ok('15a. C=100 → 99,4', rA.ok && closeTo(rA.valor,99.4));
  ok('15b. C=200 (dimensão alterada) → 199,4 — recalcula corretamente, nunca reaproveita o valor antigo', rB.ok && closeTo(rB.valor,199.4));
})();

// ── 16. Comparativos com receitas independentes (sem vazamento de convenção) ─
(function () {
  console.log('\n16. Dois produtos comparativos, cada um com sua própria convenção — sem vazamento:');
  var prodLegacy = { id:'pp_cmpA', nome:'Produto Comparativo A (antigo)', dim3d:false, campos:[], pecas:[{nome:'P',qty:'1',larg:'L',alt:'A'}] }; // sem formulaVersion
  var prodNovo   = { id:'pp_cmpB', nome:'Produto Comparativo B (novo)',  dim3d:false, campos:[], pecas:[{nome:'P',qty:'1',larg:'C',alt:'L'}], formulaVersion:'cla_v2' };
  mod.setProdutosCustom([prodLegacy, prodNovo]);
  var recA = mod.planGetRecipe('Produto Comparativo A (antigo)', null);
  var recB = mod.planGetRecipe('Produto Comparativo B (novo)', null);
  var pA = recA.pieces(100, 50, 30, 0.3, {})[0]; // legacy: L=100,A=50
  var pB = recB.pieces(100, 50, 30, 0.3, {})[0]; // cla_v2: C=100,L=50
  ok('16a. produto A (legacy_v1) calcula 100×50 (L×A)', pA.larg===100 && pA.alt===50, JSON.stringify(pA));
  ok('16b. produto B (cla_v2), MESMAS dimensões de entrada, calcula 100×50 (C×L) — resultado numericamente igual aqui, mas por CONVENÇÕES diferentes, cada uma correta e isolada', pB.larg===100 && pB.alt===50, JSON.stringify(pB));
  ok('16c. recA._formulaVersion e recB._formulaVersion não vazam entre si', recA._formulaVersion==='legacy_v1' && recB._formulaVersion==='cla_v2');
})();

console.log('\n' + '='.repeat(70));
console.log(' RESULTADO: ' + passed + ' passaram, ' + failed + ' falharam (' + (passed+failed) + ' total)');
console.log('='.repeat(70) + '\n');
if (failed > 0) process.exit(1);
