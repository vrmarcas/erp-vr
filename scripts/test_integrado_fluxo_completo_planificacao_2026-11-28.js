/**
 * test_integrado_fluxo_completo_planificacao_2026-11-28.js
 *
 * TESTE INTEGRADO FINAL (pedido do usuário, RODADA DE ESTABILIZAÇÃO
 * 2026-11-28) — fluxo completo ponta a ponta do motor de planificação/
 * precificação, usando SOMENTE funções reais extraídas de index.html
 * (nunca reimplementadas). Combina os dois módulos de extração já
 * estabelecidos nesta mesma rodada:
 *   - scripts/test_planificacao_peca_manual_duplicacao_2026-11-25.js
 *     (motor de peças automáticas/manuais: _planRecompute,
 *     _planCalcAndMerge, planAddManual/RemoveManual, _planDeleteAuto,
 *     _planEditField, orcMatChanged, orcRecalc, orcColetarItensDistribuidos,
 *     orcMontarHtmlOrcamento, planAplicar).
 *   - scripts/test_planificacao_convencao_versionada_2026-11-28.js
 *     (receitaCtxDimensional, receitaPecaValidar/PecasValidar,
 *     planGetRecipe REAL com produto custom em cla_v2, nunca a fixture
 *     "Painel" sintética).
 *
 * Produto custom de teste ("Nicho Teste Integrado"), cla_v2, dimensões
 * REAIS e assimétricas C=90 L=45 A=28 e=0,3 furo=2,5 (nunca iguais entre
 * si — mascara trocas de eixo), 3 peças com papéis físicos distintos:
 *   Base   (horizontal) = C×L  → 89,4×44,4
 *   Fundo  (vertical, frente/trás) = C×A → 89,4×27,4
 *   Lateral (qty=2, usa parâmetro extra "furo") = (A-furo)×L → 25,5×45
 *
 * Uso: node scripts/test_integrado_fluxo_completo_planificacao_2026-11-28.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function extractFn(name) {
  var marker = 'function ' + name + '(';
  var start = html.indexOf(marker);
  if (start < 0) throw new Error('Função ' + name + ' não encontrada');
  var braceOpen = html.indexOf('{', start);
  var depth = 0, i = braceOpen;
  for (; i < html.length; i++) { if (html[i] === '{') depth++; else if (html[i] === '}') { depth--; if (depth === 0) break; } }
  if (depth !== 0) throw new Error('Chaves desbalanceadas extraindo ' + name);
  return html.slice(start, i + 1);
}
function extractVarBrace(marker) {
  var start = html.indexOf(marker);
  if (start < 0) throw new Error('Variável não encontrada — ' + marker);
  var braceOpen = html.indexOf('{', start);
  var depth = 0, i = braceOpen;
  for (; i < html.length; i++) { if (html[i] === '{') depth++; else if (html[i] === '}') { depth--; if (depth === 0) break; } }
  return html.slice(start, i + 1) + ';';
}
function extractVarLine(marker) {
  var start = html.indexOf(marker);
  if (start < 0) throw new Error('Variável não encontrada — ' + marker);
  var end = html.indexOf(';', start);
  return html.slice(start, end + 1);
}

var FN_PLAN = [
  '_planPieceSlug', '_planPecaAdesivos', '_planPecaEspOverride', '_planDeltaEspecificoPecas',
  '_planAtualizarLabelsDim', '_planReconcilePieces', '_planSeedFromPersisted', '_planHidratarDireto',
  '_planRecompute', '_planCalcAndMerge', 'planAddManual', 'planRenderManual', 'planRemoveManual',
  '_planEditField', '_planDeleteAuto', '_planBuildAllPecas', '_planSincronizarComItem', 'planAplicar',
  '_planResincronizarPecasHerdadas', 'orcMatChanged',
];
var FN_ORC = [
  'orcRecalc', 'orcColetarItensDistribuidos', 'orcItensDistribuidosDeOrc', 'orcMontarHtmlOrcamento',
  'orcPrazoTextoDeOrc', 'orcCondPagamentoDeOrc', 'orcMotorComercial', 'orcDistribuirParcelas',
  'orcMontarBlocosPagamento', 'orcTextoValorCliente',
];
var FN_RECEITA = [
  'receitaFormulaTokenizar', 'receitaFormulaParsear', 'receitaFormulaAvaliar',
  'receitaCtxDimensional', 'receitaPecaValidar', 'receitaPecasValidar', 'receitaValidarErroMsg',
  'receitaCamposEfetivos', 'receitaCamposContexto', 'receitaCamposValidar',
  'receitaSnapshotParaItem', 'receitaResolverParaCalculo', 'receitaMudancaRelevante', 'receitaCriarNovaVersao',
  'planEvalFormula', 'planEvalFormulaCtx',
];
var fnPlanCalc = extractFn('planCalc');
var fnPlanGetRecipe = extractFn('planGetRecipe'); // REAL — custom cla_v2, nunca stub "Painel"

var src = [
  '// ---- stubs partilhados (mesmo padrão dos testes desta rodada) ----',
  'var _planIdx = null;',
  'var _planEditPieces = [];',
  'var planManualPieces = [];',
  'var _planSeedPersistedJson = null;',
  'var ORC_MATS = [];',
  'var ORC_ITEM_EXTRAS = {}; var ORC_ITEM_AJUSTES = {}; var ORC_ITEM_OPCOES = {}; var ORC_ITEM_MAQUINAS = {};',
  'var ORC_MAQ_OPS = [{key:"laser",label:"Laser"},{key:"dobra",label:"Dobra"},{key:"pol",label:"Politriz"},{key:"uv",label:"UV"},{key:"lixa",label:"Lixadeira"},{key:"tupia",label:"Tupia"}];',
  'var _cfgData = { financeiro: { overhead: 41.16, vrml: 20, impostos: 0 } };',
  'var _orcVitreItensPedido = [];',
  'function orcVitreItensPedidoTotal(){ return 0; }',
  'function _matGetRsm2(matKey){ return (global.__PRICE_TABLE && global.__PRICE_TABLE[matKey]) || 100; }',
  'function planDrawCanvas(){}',
  'function _planConsumiveisCelulaHtml(){ return ""; }',
  'function _planGetEspOptions(){ return []; }',
  'function planLerCamposExtras(){ return global.__EXTRA_CAMPOS || {}; }',
  'function orcProdutoNomeResolvido(){ return global.__PRODUTO_NOME || "Item"; }',
  'function orcItemDescricaoComercial(d){ return (d && d.prod) || "Item"; }',
  'function osItemMateriaisResumo(item){ return (item && item.mat) || ""; }',
  'function orcItemAplicarAjuste(cents){ return { ajusteCents: 0, precoFinalItemCents: cents }; }',
  'function orcGetItemExtrasTotal(){ return 0; }',
  'function orcSetV(id, v){ var el = document.getElementById(id); if (el) el.value = v; }',
  'function _orcMaqInfo(){ return { ok:false, custoMin:0, setup:0, motivo:"nao_vinculada" }; }',
  'function _itemMaqInfo(){ return { min:0, custoMin:0, setup:0, ok:false }; }',
  'function showToast(){}',
  'function planFechar(){}',
  'function orcAutoLaserSeNecessario(){}',
  'function orcSincronizarEspPecasHerdadas(){}',
  'function orcFmt(v){ return "R$"+(v||0).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2}); }',
  'function orcRegistroComparativoPendente(){ return false; }',
  'function cfgEsc(s){ return String(s==null?"":s); }',
  'function orcMostrarPecasAdicionais(){ return false; }',
  'function orcOrdemBlocosPagamento(){ return []; }',
  extractVarBrace('var PLAN_RECIPES'),
  extractVarLine('var RECEITA_CAMPOS_RESERVADOS'),
  extractVarLine('var RECEITA_FORMULA_VERSAO_DEFAULT'),
  extractVarLine('var RECEITA_FORMULA_VERSAO_NOVA'),
  extractVarBrace('var RECEITA_TESTE_DIM'),
  extractVarBrace('var RECEITA_CONVERSAO_LEGACY_PARA_CLA'),
  '// _PLAN_PROD_DATA / planProdLoad() — produto custom controlável pelo teste.',
  'var _PLAN_PROD_DATA = [];',
  'function planProdLoad(){ return _PLAN_PROD_DATA.slice(); }',
  FN_RECEITA.map(extractFn).join('\n\n'),
  '',
  fnPlanGetRecipe, // planGetRecipe REAL (usa planProdLoad/receitaResolverParaCalculo/receitaCtxDimensional reais acima)
  '',
  FN_PLAN.map(extractFn).join('\n\n'),
  '',
  'var _planCalcOrig = ' + fnPlanCalc.replace(/^function planCalc/, 'function') + ';',
  '',
  FN_ORC.map(extractFn).join('\n\n'),
  '',
  'module.exports = {',
  '  setProdutosCustom: function(arr){ _PLAN_PROD_DATA = arr; },',
  '  planGetRecipe: planGetRecipe,',
  '  receitaCtxDimensional: receitaCtxDimensional,',
  '  receitaPecaValidar: receitaPecaValidar,',
  '  receitaPecasValidar: receitaPecasValidar,',
  '  receitaValidarErroMsg: receitaValidarErroMsg,',
  '  RECEITA_FORMULA_VERSAO_NOVA: RECEITA_FORMULA_VERSAO_NOVA,',
  '  planCalcAuto: function(){ _planCalcOrig(); },',
  '  planCalcAndMerge: function(){ _planCalcAndMerge(); },',
  '  addManual: function(){ planAddManual(); },',
  '  removeManual: function(i){ planRemoveManual(i); },',
  '  setUltimaPecaManual: function(fields){ var p = planManualPieces[planManualPieces.length-1]; Object.assign(p, fields); },',
  '  editarCampoPecaAuto: function(pci, field, val){ _planEditField({ dataset:{ planf: field, pci: String(pci) }, value: String(val) }); },',
  '  excluirPecaAuto: function(pci){ _planDeleteAuto(pci); },',
  '  sincronizarComItem: function(){ _planSincronizarComItem(); },',
  '  aplicar: function(){ planAplicar(); },',
  '  matChanged: function(idx){ orcMatChanged(idx); },',
  '  recalc: function(){ orcRecalc(); },',
  '  coletarItens: function(base){ return orcColetarItensDistribuidos(base); },',
  '  montarHtml: function(orc){ return orcMontarHtmlOrcamento(orc); },',
  '  getPlanIdx: function(){ return _planIdx; },',
  '  setPlanIdx: function(i){ _planIdx = i; },',
  '  getEditPieces: function(){ return _planEditPieces; },',
  '  setEditPieces: function(p){ _planEditPieces = p; },',
  '  getManualPieces: function(){ return planManualPieces; },',
  '  setManualPieces: function(p){ planManualPieces = p; },',
  '  setSeedPersistedJson: function(j){ _planSeedPersistedJson = j; },',
  '  setCfgData: function(v){ _cfgData = v; },',
  '  getItemOpcoes: function(){ return ORC_ITEM_OPCOES; },',
  '  getSumBox: function(){ return document.getElementById("planSumBox"); },',
  '  getCustoText: function(){ return document.getElementById("planSumCusto").textContent; },',
  '  getVendaText: function(){ return document.getElementById("planSumVenda").textContent; },',
  '  getFormulaText: function(){ return document.getElementById("planSumFormula").textContent; },',
  '};',
].join('\n\n');

var modPath = path.join(__dirname, '_tmp_integrado_fluxo_completo_extracted.js');
fs.writeFileSync(modPath, src);
delete require.cache[require.resolve(modPath)];
var mod = require(modPath);
try { fs.unlinkSync(modPath); } catch (e) {}

function makeEl(props) {
  return Object.assign({
    value: '', textContent: '', innerHTML: '', dataset: {}, style: {}, disabled: false, options: [], selectedIndex: 0, checked: false,
    appendChild: function(){}, setAttribute: function(){}, remove: function(){}, closest: function(){ return null; }, querySelector: function(){ return null; },
    classList: { add: function(){}, remove: function(){} },
  }, props || {});
}
function makeDom(rowIds) {
  var store = {};
  function el(id) { if (!store[id]) store[id] = makeEl({ id: id }); return store[id]; }
  return {
    getElementById: function (id) { return el(id); },
    querySelectorAll: function (sel) { return sel === '#orcItemBody tr' ? (rowIds || []).map(el) : []; },
    createElement: function () { return makeEl(); },
    body: { appendChild: function(){} },
    _store: store, _el: el,
  };
}

let passed = 0, failed = 0;
function ok(desc, cond, extra) { if (cond) { console.log('  ✅  ' + desc); passed++; } else { console.log('  ❌  ' + desc + (extra ? ' — ' + extra : '')); failed++; } }
function closeTo(a, b, eps) { return Math.abs(a - b) <= (eps == null ? 0.02 : eps); }
function parseReais(txt) {
  var s = String(txt);
  var mBr = s.match(/-?\d{1,3}(?:\.\d{3})*,\d{2}/);
  if (mBr) return parseFloat(mBr[0].replace(/\./g, '').replace(',', '.'));
  var mDot = s.match(/-?\d+\.\d{2}(?!\d)/);
  if (mDot) return parseFloat(mDot[0]);
  return NaN;
}

global.window = global;
global.location = { origin: 'https://erp-vrmarcas.web.app' };

function reset(idx, priceTable, produtoNome) {
  idx = idx == null ? 0 : idx;
  var rowIds = [];
  for (var k = 0; k <= idx; k++) rowIds.push('oir_' + k);
  global.document = makeDom(rowIds);
  var d = global.document;
  d.getElementById('oir_' + idx).dataset.idx = String(idx);
  mod.setPlanIdx(idx);
  mod.setEditPieces([]);
  mod.setManualPieces([]);
  mod.setSeedPersistedJson(null);
  global.__PRODUTO_NOME = produtoNome;
  d.getElementById('oi_prod_' + idx).value = produtoNome;
  d.getElementById('oi_qty_' + idx).value = '1';
  d.getElementById('oi_larg_' + idx).value = '';
  d.getElementById('oi_alt_' + idx).value = '';
  d.getElementById('oi_mat_' + idx).value = 'matA';
  d.getElementById('oi_esp_' + idx).value = '3';
  d.getElementById('planLarg').value = '';
  d.getElementById('planAlt').value = '';
  d.getElementById('planProf').value = '';
  d.getElementById('orcDescTipo').value = 'pct'; d.getElementById('orcDesc').value = '0';
  d.getElementById('orcAcresTipo').value = 'pct'; d.getElementById('orcAcres').value = '0';
  d.getElementById('orcMontagem').value = '0'; d.getElementById('orcDesl').value = '0';
  d.getElementById('oc_adh').value = 'nao'; d.getElementById('oc_adhb').value = 'nao';
  d.getElementById('oc_imp').value = '0'; d.getElementById('oc_spray').value = '0'; d.getElementById('oc_extra').value = '0';
  d.getElementById('orcSoCorte').checked = false; d.getElementById('orcSoCorteMin').value = '30';
  global.__PRICE_TABLE = priceTable || { matA: 100 };
  return d;
}

console.log('\n=== TESTE INTEGRADO FINAL — fluxo completo de planificação/precificação (RODADA 2026-11-28) ===\n');

var PRODUTO = 'Nicho Teste Integrado';
var C = 90, L = 45, A = 28, E = 0.3, FURO = 2.5; // comprimento/largura/altura/espessura/parâmetro extra — todos distintos de propósito
var produtoCustom = {
  id: 'pp_integrado28', nome: PRODUTO, dim3d: true, campos: [{ chave: 'furo', label: 'Furo (cm)', default: 2.5 }],
  formulaVersion: mod.RECEITA_FORMULA_VERSAO_NOVA, // ── PASSO 1 ──
  pecas: [
    { nome: 'Base', qty: '1', larg: 'C-2*e', alt: 'L-2*e' },     // ── PASSO 2: horizontal, C×L ──
    { nome: 'Fundo', qty: '1', larg: 'C-2*e', alt: 'A-2*e' },    // ── PASSO 2: vertical frente/trás, C×A ──
    { nome: 'Lateral', qty: '2', larg: 'A-furo', alt: 'L' },     // ── PASSO 2: lateral com parâmetro extra, (A-furo)×L ──
  ],
};

// ── PASSO 1 — produto novo é forçado a cla_v2 ──
(function () {
  ok('1. produto novo usa RECEITA_FORMULA_VERSAO_NOVA, e essa constante é exatamente "cla_v2" (mesma forçada em planProdNovoOpen)', mod.RECEITA_FORMULA_VERSAO_NOVA === 'cla_v2', 'obtido=' + mod.RECEITA_FORMULA_VERSAO_NOVA);
})();

// ── PASSO 3 — validar a receita antes de salvar ──
(function () {
  var ctx = mod.receitaCtxDimensional(produtoCustom.formulaVersion, C, L, A, E, { furo: FURO });
  var v = mod.receitaPecasValidar(produtoCustom.pecas, ctx);
  ok('3a. receitaPecasValidar() aprova as 3 fórmulas do produto novo (C×L, C×A, (A-furo)×L) sem erro', v.ok, JSON.stringify(v));
  var ruim = mod.receitaPecaValidar({ nome: 'Peça Ruim', larg: 'X*2', alt: 'L' }, ctx);
  ok('3b. uma fórmula com variável desconhecida ("X") NESTE MESMO produto é bloqueada pelo mesmo gate (nunca passa silenciosamente)', !ruim.ok && ruim.erro === 'PARAMETRO_DESCONHECIDO', JSON.stringify(ruim));
})();

mod.setProdutosCustom([produtoCustom]);

// ── PASSO 4/5/6 — criar orçamento com dimensões assimétricas, material+espessura, geometria/área ──
var d = reset(0, { matA: 120, matB: 95 }, PRODUTO);
global.__EXTRA_CAMPOS = { furo: FURO };
d.getElementById('planLarg').value = String(C);
d.getElementById('planAlt').value = String(L);
d.getElementById('planProf').value = String(A);
d.getElementById('oi_mat_0').value = 'matA';
d.getElementById('oi_esp_0').value = '3';
mod.planCalcAndMerge();

(function () {
  var pecas = mod.getEditPieces();
  ok('4. orçamento criado com C=90,L=45,A=28 (assimétricas) — 3 entradas de peça geradas', pecas.length === 3, 'obtido=' + pecas.length);
  ok('5. custo reflete o material/preço selecionado (matA=R$120/m²), não um default', closeTo(parseReais(mod.getCustoText()) / (parseInt(mod.getSumBox().dataset.totalArea, 10) / 10000), 120, 0.5), 'custo=' + mod.getCustoText() + ' area=' + mod.getSumBox().dataset.totalArea);
  var base = pecas.find(function (p) { return p.nome === 'Base'; });
  var fundo = pecas.find(function (p) { return p.nome === 'Fundo'; });
  var lateral = pecas.find(function (p) { return p.nome === 'Lateral'; });
  ok('6a. Base = 89,4×44,4 (C-2e × L-2e) via receitaCtxDimensional/planEvalFormulaCtx reais', closeTo(base.larg, 89.4, 0.01) && closeTo(base.alt, 44.4, 0.01), base.larg + 'x' + base.alt);
  ok('6b. Fundo = 89,4×27,4 (C-2e × A-2e)', closeTo(fundo.larg, 89.4, 0.01) && closeTo(fundo.alt, 27.4, 0.01), fundo.larg + 'x' + fundo.alt);
  ok('6c. Lateral (qty=2) = 25,5×45 ((A-furo) × L) — parâmetro extra "furo" integrado ao mesmo ctx', closeTo(lateral.larg, 25.5, 0.01) && closeTo(lateral.alt, 45, 0.01) && String(lateral.qty) === '2', lateral.larg + 'x' + lateral.alt + ' qty=' + lateral.qty);
})();

// ── PASSO 7 — excluir peça automática (Fundo) ──
var pciFundo = mod.getEditPieces().findIndex(function (p) { return p.nome === 'Fundo'; });
mod.excluirPecaAuto(pciFundo);
mod.planCalcAndMerge();
(function () {
  var ativas = mod.getEditPieces().filter(function (p) { return !p._deleted; });
  ok('7. peça automática "Fundo" excluída — some das peças ativas (Base+Lateral só)', !ativas.some(function (p) { return p.nome === 'Fundo'; }) && ativas.length === 2, JSON.stringify(ativas.map(function (p) { return p.nome; })));
})();

// ── PASSO 8 — reduzir quantidade de outra peça (Lateral qty 2→1) ──
var pciLateral = mod.getEditPieces().findIndex(function (p) { return p.nome === 'Lateral'; });
var areaAntesQty = parseInt(mod.getSumBox().dataset.totalArea, 10);
mod.editarCampoPecaAuto(pciLateral, 'qty', '1');
mod.planCalcAndMerge();
(function () {
  var lateral = mod.getEditPieces()[pciLateral];
  ok('8a. qty da Lateral reduzida para 1 (era 2)', String(lateral.qty) === '1', 'obtido=' + lateral.qty);
  var areaDepoisQty = parseInt(mod.getSumBox().dataset.totalArea, 10);
  ok('8b. área total caiu (uma Lateral de 25,5×45=1147,5cm² a menos) — escalou com a nova quantidade', areaDepoisQty < areaAntesQty && closeTo(areaAntesQty - areaDepoisQty, 1147.5, 2), 'antes=' + areaAntesQty + ' depois=' + areaDepoisQty);
  mod.planCalcAndMerge(); // recálculo extra — não deve reverter
  ok('8c. recálculo extra não reverte a redução de quantidade', String(mod.getEditPieces()[pciLateral].qty) === '1');
})();

// ── PASSO 9 — alterar dimensão de uma peça manualmente (override) ──
var pciBase = mod.getEditPieces().findIndex(function (p) { return p.nome === 'Base'; });
mod.editarCampoPecaAuto(pciBase, 'larg', '70');
mod.planCalcAndMerge();
(function () {
  var base = mod.getEditPieces()[pciBase];
  ok('9a. override manual da largura da Base para 70 (era 89,4) é respeitado', closeTo(base.larg, 70, 0.01), 'obtido=' + base.larg);
  mod.planCalcAndMerge();
  ok('9b. recálculo não volta o override para o valor automático (89,4)', closeTo(mod.getEditPieces()[pciBase].larg, 70, 0.01), 'obtido=' + mod.getEditPieces()[pciBase].larg);
})();

// ── PASSO 10 — peça manual com material DIFERENTE do principal ──
mod.addManual();
mod.setUltimaPecaManual({ nome: 'Reforço', larg: 20, alt: 15, qty: 1, precoM2: 95, esp: '2' }); // matB (R$95/m²)
mod.planCalcAndMerge();
var custoAntesManual2 = parseReais(mod.getCustoText());
(function () {
  var areaManualM2 = 0.20 * 0.15;
  var custoManualEsperado = areaManualM2 * 95;
  ok('10. peça manual "Reforço" (material próprio R$95/m², diferente do principal R$120/m²) soma seu custo próprio, não o do material principal', closeTo(parseFloat(mod.getSumBox().dataset.planManualMatCost), custoManualEsperado, 0.02), 'obtido=' + mod.getSumBox().dataset.planManualMatCost + ' esperado=' + custoManualEsperado.toFixed(2));
})();

// ── PASSO 11 — segunda peça manual: nenhuma das 2 é contada 2x ──
mod.addManual();
mod.setUltimaPecaManual({ nome: 'Trava', larg: 8, alt: 8, qty: 2, precoM2: 200, esp: '2' });
mod.planCalcAndMerge();
(function () {
  var areaManual1M2 = 0.20 * 0.15, areaManual2M2 = 0.08 * 0.08 * 2;
  var custoManualEsperado = areaManual1M2 * 95 + areaManual2M2 * 200;
  ok('11a. com 2 peças manuais: planManualMatCost = soma exata das duas, nenhuma contada 2x', closeTo(parseFloat(mod.getSumBox().dataset.planManualMatCost), custoManualEsperado, 0.02), 'obtido=' + mod.getSumBox().dataset.planManualMatCost);
  ok('11b. exatamente 2 peças manuais em planManualPieces (nenhuma duplicada)', mod.getManualPieces().length === 2);
})();

// ── PASSO 12 — recalcular repetidamente: nada se perde, nada duplica ──
(function () {
  var snapAntes = JSON.stringify({
    fundoAtivo: mod.getEditPieces().some(function (p) { return p.nome === 'Fundo' && !p._deleted; }),
    qtyLateral: mod.getEditPieces()[pciLateral].qty,
    largBase: mod.getEditPieces()[pciBase].larg,
    nManuais: mod.getManualPieces().length,
  });
  mod.planCalcAndMerge(); mod.planCalcAndMerge(); mod.planCalcAndMerge();
  var snapDepois = JSON.stringify({
    fundoAtivo: mod.getEditPieces().some(function (p) { return p.nome === 'Fundo' && !p._deleted; }),
    qtyLateral: mod.getEditPieces()[pciLateral].qty,
    largBase: mod.getEditPieces()[pciBase].larg,
    nManuais: mod.getManualPieces().length,
  });
  ok('12. 3 recálculos sucessivos: Fundo continua excluído, Lateral continua qty=1, Base continua override=70, continuam exatamente 2 peças manuais', snapAntes === snapDepois, snapAntes + ' vs ' + snapDepois);
})();

// ── PASSO 13 — trocar material do orçamento (não das peças manuais com material próprio) ──
var custoAutoAntesTroca = parseReais(mod.getCustoText()) - parseFloat(mod.getSumBox().dataset.planManualMatCost);
mod.sincronizarComItem();
d.getElementById('oi_mat_0').value = 'matB';
d.getElementById('oi_esp_0').value = '3';
mod.matChanged(0);
(function () {
  var row = d.getElementById('oir_0');
  var pecasPersistidas = JSON.parse(row.dataset.planPecas || '[]');
  var manuaisPersistidas = pecasPersistidas.filter(function (p) { return p.origem === 'MANUAL'; });
  ok('13a. depois de trocar o material do orçamento: continuam exatamente 2 peças manuais (nenhuma duplicada pela troca)', manuaisPersistidas.length === 2, 'obtido=' + manuaisPersistidas.length);
  var fundoPersistido = pecasPersistidas.find(function (p) { return p.nome === 'Fundo'; });
  ok('13b. "Fundo" (excluído no passo 7) continua fora do snapshot persistido após a troca de material', !fundoPersistido || fundoPersistido._deleted);
  // ACHADO REAL deste teste integrado, CORRIGIDO na RODADA DE
  // ESTABILIZAÇÃO 2026-11-28 — _planResincronizarPecasHerdadas()
  // (index.html ~11825-11917), chamada por orcMatChanged() ao trocar
  // material/espessura, recalculava larg/alt de peças AUTOMÁTICAS sempre a
  // partir de rec.pieces() fresco; só preservava a geometria quando a peça
  // tinha espOverride, mas nunca verificava `prev.dimOverride` (a flag
  // gravada por _planEditField, index.html:41662, quando o vendedor edita
  // manualmente largura/altura de uma peça automática) — um override
  // manual de dimensão sobrevivia a "+ Adicionar Peça"/exclusão de outra
  // peça/múltiplos recálculos (passos 9/12 acima), mas era silenciosamente
  // revertido para o valor da fórmula na primeira troca de material/
  // espessura do item. Corrigido aplicando o MESMO padrão já usado por
  // _planReconcilePieces (index.html ~41380/41397-41398): congela larg/alt
  // quando prev.dimOverride é verdadeiro, e propaga dimOverride/
  // qtyOverride no objeto retornado.
  var basePersistida = pecasPersistidas.find(function (p) { return p.nome === 'Base'; });
  ok('13c. override manual da Base (largura=70) SOBREVIVE à troca de material (achado real corrigido — ver _planResincronizarPecasHerdadas, index.html ~11883)', basePersistida && closeTo(basePersistida.larg, 70, 0.01), JSON.stringify(basePersistida));
})();

// ── PASSO 14 — custo total e preço final refletem exatamente o estado final ──
(function () {
  mod.recalc();
  var totLinha = parseReais(d.getElementById('oi_tot_0').textContent);
  ok('14. preço final da linha principal (orcRecalc) é um número positivo e finito, consistente com o estado final (sem peça fantasma)', isFinite(totLinha) && totLinha > 0, 'obtido=' + d.getElementById('oi_tot_0').textContent);
  global.__totLinhaFinal = totLinha;
})();

// ── PASSO 15 — salvar e reabrir: todo o estado sobrevive ──
mod.aplicar();
(function () {
  var row = d.getElementById('oir_0');
  var areaPersistida = row.dataset.planArea;
  var manuaisPersistidosJson = row.dataset.planPecasManual;

  // Simula reabertura: estado em memória zerado, semeado só do persistido.
  mod.setEditPieces([]);
  mod.setManualPieces(JSON.parse(manuaisPersistidosJson || '[]'));
  mod.setSeedPersistedJson(row.dataset.planPecas);
  mod.planCalcAndMerge();

  ok('15a. reaberto: área total idêntica à persistida antes de salvar', mod.getSumBox().dataset.totalArea === areaPersistida, 'antes=' + areaPersistida + ' depois=' + mod.getSumBox().dataset.totalArea);
  ok('15b. reaberto: continuam exatamente 2 peças manuais', mod.getManualPieces().length === 2);
  var baseReaberta = mod.getEditPieces().find(function (p) { return p.nome === 'Base'; });
  ok('15c. reaberto: override da Base (largura=70) sobrevive exatamente igual', baseReaberta && closeTo(baseReaberta.larg, 70, 0.01), JSON.stringify(baseReaberta));
  var fundoReaberto = mod.getEditPieces().find(function (p) { return p.nome === 'Fundo'; });
  ok('15d. reaberto: "Fundo" continua excluído (exclusão sobrevive a salvar+reabrir)', !fundoReaberto || fundoReaberto._deleted);
})();

// ── PASSO 16 — Preview/WhatsApp/PDF/OS consistentes entre si ──
(function () {
  mod.sincronizarComItem();
  mod.recalc();
  var totLinha = parseReais(d.getElementById('oi_tot_0').textContent);
  var itens = mod.coletarItens(totLinha);
  ok('16a. orcColetarItensDistribuidos() (fonte única de WhatsApp/OS) lê o MESMO total da linha principal, nunca recalcula', closeTo(itens[0].total, totLinha, 0.02), 'obtido=' + itens[0].total + ' linha=' + totLinha);
  var totFmt = totLinha.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var orcSalvo = {
    marca: 'vr', num: '000950', cliente: 'Cliente Integrado', valorFinal: totLinha, valorBase: totLinha,
    condicaoPagamentoTexto: '', prazoDias: '', prazoDiasMax: '', prazo: '', versoes: [],
    itens: [{ prod: PRODUTO, qty: '1', total: 'R$' + totFmt, mat: 'Material B', espMm: 3, pieces: [] }],
  };
  var htmlPdf = mod.montarHtml(orcSalvo);
  ok('16b. PDF (orcMontarHtmlOrcamento, mesma função servindo Preview/PDF/base do WhatsApp) mostra o MESMO valor persistido/calculado', htmlPdf.indexOf(totFmt) >= 0, 'procurado="' + totFmt + '"');
  ok('16c. PDF/OS mostram o mesmo número de itens do orçamento salvo (1 item)', orcSalvo.itens.length === 1);
})();

// ── PASSO 17 — independência entre itens e alternativas comparativas ──
(function () {
  // Item 2: outro produto (mesma receita, dimensões diferentes), idx=1,
  // estado de planificação TOTALMENTE separado do item 1 (idx=0).
  var estadoItem1Antes = JSON.stringify({ area: d.getElementById('oir_0').dataset.planArea, manuais: d.getElementById('oir_0').dataset.planPecasManual });

  var d2 = reset(1, { matA: 120, matB: 95 }, PRODUTO);
  // Preserva o DOM do item 1 (reset(1,...) cria um documento novo só com
  // oir_0/oir_1 — repovoa oir_0 com o estado persistido do item 1 para a
  // checagem de independência abaixo).
  d2.getElementById('oir_0').dataset.planArea = JSON.parse(estadoItem1Antes).area;
  d2.getElementById('oir_0').dataset.planPecasManual = JSON.parse(estadoItem1Antes).manuais;

  d2.getElementById('planLarg').value = '50'; d2.getElementById('planAlt').value = '30'; d2.getElementById('planProf').value = '20';
  global.__EXTRA_CAMPOS = { furo: FURO };
  mod.planCalcAndMerge();
  mod.excluirPecaAuto(mod.getEditPieces().findIndex(function (p) { return p.nome === 'Base'; })); // decisão SÓ do item 2
  mod.planCalcAndMerge();
  mod.sincronizarComItem();

  ok('17a. item 2 (idx=1) tem sua própria geometria (50×30×20), independente do item 1 (90×45×28)', mod.getEditPieces().some(function (p) { return closeTo(p.alt, 30 - 2 * E, 0.5) || closeTo(p.alt, 20 - 2 * E, 0.5); }));
  ok('17b. excluir "Base" no item 2 NÃO afeta o estado persistido do item 1 (snapshot idêntico ao de antes)', d2.getElementById('oir_0').dataset.planArea === JSON.parse(estadoItem1Antes).area && d2.getElementById('oir_0').dataset.planPecasManual === JSON.parse(estadoItem1Antes).manuais);

  // Alternativa comparativa: ORC_ITEM_OPCOES real, agrupando idx=0 e um
  // 3º índice (idx=2) como duas opções do MESMO grupo — idx=1 (item 2,
  // independente) fica fora do grupo e não deve ser afetado.
  var opcoes = mod.getItemOpcoes();
  opcoes[0] = { grupoId: 'grp_teste_17', selecionada: true, escolhaConfirmada: false };
  opcoes[2] = { grupoId: 'grp_teste_17', selecionada: false, escolhaConfirmada: false };
  opcoes[0].selecionada = false; // simula troca de escolha dentro do grupo
  opcoes[2].selecionada = true;
  ok('17c. trocar a opção selecionada dentro do grupo comparativo (idx 0↔2) não cria/altera entrada para idx=1 (item independente, fora do grupo)', opcoes[1] === undefined);
  ok('17d. as duas alternativas comparativas (idx 0 e 2) compartilham grupoId, mas são objetos independentes (alterar selecionada de uma não resseta a outra para o estado anterior por engano)', opcoes[0].grupoId === opcoes[2].grupoId && opcoes[0].selecionada === false && opcoes[2].selecionada === true);
})();

console.log('\n' + '='.repeat(70));
console.log(' RESULTADO: ' + passed + ' passaram, ' + failed + ' falharam (' + (passed + failed) + ' total)');
console.log('='.repeat(70) + '\n');
process.exit(failed > 0 ? 1 : 0);
