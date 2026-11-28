/**
 * test_planificacao_peca_manual_duplicacao_2026-11-25.js
 *
 * AUDITORIA DE PREÇO 2026-11-25 — achado real (reconciliação matemática
 * completa de um orçamento real: área total exibida 1,0032 m² vs correta
 * 0,7216 m²; "Custo do material" exibido R$112,28 vs correto R$79,17;
 * preço final cobrado R$515,04 vs correto R$363,16 com markup 78,2%).
 *
 * CAUSA RAIZ: _planCalcAndMerge() reconstruía área/custo total ("merge")
 * somando a peça manual POR CIMA de sumBox.dataset.totalArea — mas
 * _planRecompute() (chamada imediatamente antes) já recalcula
 * totalArea/totalQty/planManualMatCost/planManualAreaM2/custo/venda/
 * fórmula/espBreakdown numa ÚNICA passada sobre
 * _planEditPieces+planManualPieces, e já grava esses mesmos campos em
 * sumBox.dataset — o "merge" relia a documentação desatualizada ("totalArea
 * set by _planCalcOrig") e somava a peça manual de novo, dobrando-a na
 * área/custo persistidos (row.dataset.planArea/planManualMatCost — lidos
 * por orcRecalc() para o preço REAL do pedido, do qual PDF/WhatsApp/
 * Preview/linha principal derivam), enquanto o texto "Preço de
 * venda"/"Fórmula" do modal (nunca reescrito pelo "merge") continuava
 * correto — daí a divergência entre o que o modal "dizia" e o que o
 * orçamento de fato cobrava.
 *
 * Corrigido: _planRecompute() passa a ser a ÚNICA fonte de verdade para
 * área/qty/custo/venda/fórmula/planManualMatCost/planManualAreaM2;
 * _planCalcAndMerge() só desenha as linhas da tabela de peças manuais e
 * reflete (nunca recalcula) os totais já corretos.
 *
 * Funções sob teste extraídas de index.html (nunca reimplementadas):
 * planCalc (_planCalcOrig), _planCalcAndMerge, _planRecompute,
 * _planReconcilePieces, _planSeedFromPersisted, _planHidratarDireto,
 * _planBuildAllPecas, _planDeleteAuto, _planEditField,
 * _planSincronizarComItem, _planPieceSlug, _planPecaAdesivos,
 * _planPecaEspOverride, _planDeltaEspecificoPecas, _planAtualizarLabelsDim,
 * planAddManual, planRenderManual, planRemoveManual, planAplicar,
 * _planResincronizarPecasHerdadas, orcMatChanged, orcRecalc,
 * orcColetarItensDistribuidos, orcMontarHtmlOrcamento, orcPrazoTextoDeOrc,
 * orcProdutoNomeResolvido, orcItemDescricaoComercial.
 *
 * Uso: node scripts/test_planificacao_peca_manual_duplicacao_2026-11-25.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function extractFn(name) {
  var marker = 'function ' + name + '(';
  var start = html.indexOf(marker);
  if (start < 0) throw new Error('Função ' + name + ' não encontrada — ' + name);
  var braceOpen = html.indexOf('{', start);
  var depth = 0, i = braceOpen;
  for (; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) break; }
  }
  if (depth !== 0) throw new Error('Chaves desbalanceadas extraindo ' + name);
  return html.slice(start, i + 1);
}

var FN_PLAN = [
  '_planPieceSlug', '_planPecaAdesivos', '_planPecaEspOverride', '_planDeltaEspecificoPecas',
  '_planAtualizarLabelsDim', '_planReconcilePieces', '_planSeedFromPersisted', '_planHidratarDireto',
  '_planRecompute', '_planCalcAndMerge', 'planAddManual', 'planRenderManual', 'planRemoveManual',
  '_planEditField', '_planDeleteAuto', '_planBuildAllPecas', '_planSincronizarComItem', 'planAplicar',
  '_planResincronizarPecasHerdadas', 'orcMatChanged',
];
var FN_ORC = [
  'orcRecalc', 'orcColetarItensDistribuidos', 'orcItensDistribuidosDeOrc', 'orcMontarHtmlOrcamento', 'orcPrazoTextoDeOrc', 'orcCondPagamentoDeOrc', 'orcMotorComercial', 'orcDistribuirParcelas',
  'orcMontarBlocosPagamento', 'orcTextoValorCliente',
];
var fnPlanCalc = extractFn('planCalc');

var src = [
  '// ---- stubs partilhados ----',
  'var _planIdx = null;',
  'var _planEditPieces = [];',
  'var planManualPieces = [];',
  'var _planSeedPersistedJson = null;',
  'var ORC_MATS = [];',
  'var ORC_ITEM_EXTRAS = {}; var ORC_ITEM_AJUSTES = {}; var ORC_ITEM_OPCOES = {}; var ORC_ITEM_MAQUINAS = {};',
  // mesma lista real de ORC_MAQ_OPS (index.html) — _orcMaqInfo() sempre
  // devolve "não vinculada"/custo 0 (nenhuma máquina configurada nestes
  // cenários — fora de escopo desta auditoria, ver checkpoint G).
  'var ORC_MAQ_OPS = [{key:"laser",label:"Laser"},{key:"dobra",label:"Dobra"},{key:"pol",label:"Politriz"},{key:"uv",label:"UV"},{key:"lixa",label:"Lixadeira"},{key:"tupia",label:"Tupia"}];',
  'var _cfgData = { financeiro: { overhead: 41.16, vrml: 20, impostos: 0 } };',
  'var _orcVitreItensPedido = [];',
  'function orcVitreItensPedidoTotal(){ return 0; }',
  'function _matGetRsm2(matKey){ return (global.__PRICE_TABLE && global.__PRICE_TABLE[matKey]) || 100; }',
  'function planDrawCanvas(){}',
  'function _planConsumiveisCelulaHtml(){ return ""; }',
  'function _planGetEspOptions(){ return []; }',
  'function receitaCamposContexto(){ return { ctx:{}, faltando:[] }; }',
  'function planLerCamposExtras(){ return {}; }',
  'function orcProdutoNomeResolvido(){ return "ProdutoAuditoria"; }',
  'function orcItemDescricaoComercial(d){ return (d && d.prod) || "Item"; }',
  'function osItemMateriaisResumo(item){ return (item && item.mat) || ""; }',
  'function orcItemAplicarAjuste(cents){ return { ajusteCents: 0, precoFinalItemCents: cents }; }',
  'function orcGetItemExtrasTotal(){ return 0; }',
  'function orcSetV(id, v){ var el = document.getElementById(id); if (el) el.value = v; }',
  'function _orcMaqInfo(){ return { ok:false, custoMin:0, setup:0, motivo:"nao_vinculada" }; }',
  'function _itemMaqInfo(){ return { min:0, custoMin:0, setup:0, ok:false }; }',
  'function showToast(){}',
  'function receitaSnapshotParaItem(){ return { productId:null, recipeVersion:0, recipeSnapshot:null }; }',
  'function planProdLoad(){ return []; }',
  'function planFechar(){}',
  'function orcAutoLaserSeNecessario(){}',
  'function orcSincronizarEspPecasHerdadas(){}',
  'function orcFmt(v){ return "R$"+(v||0).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2}); }',
  'function orcRegistroComparativoPendente(){ return false; }',
  'function cfgEsc(s){ return String(s==null?"":s); }',
  'function orcMostrarPecasAdicionais(){ return false; }',
  'function orcOrdemBlocosPagamento(){ return []; }', // sem blocos de pagamento customizados nesta auditoria — "Total Geral" (o que importa aqui) é montado antes, independente desta lista.
  // Receita fixture: 1 peça automática "Painel" = L × A — mesma geometria
  // simples usada na auditoria de preço original.
  'function planGetRecipe(){ return { dim3d:false, campos:[], descontoMontagemOpcional:false, pieces: function(L,A,P,e,extra){ return [ {nome:"Painel", larg:L, alt:A, qty:1} ]; } }; }',
  '',
  FN_PLAN.map(extractFn).join('\n\n'),
  '',
  'var _planCalcOrig = ' + fnPlanCalc.replace(/^function planCalc/, 'function') + ';',
  '',
  FN_ORC.map(extractFn).join('\n\n'),
  '',
  'module.exports = {',
  '  planCalcAuto: function(){ _planCalcOrig(); },',
  '  planCalcAndMerge: function(){ _planCalcAndMerge(); },',
  '  addManual: function(){ planAddManual(); },',
  '  removeManual: function(i){ planRemoveManual(i); },',
  '  setUltimaPecaManual: function(fields){ var p = planManualPieces[planManualPieces.length-1]; Object.assign(p, fields); },',
  '  setPecaManual: function(i, fields){ Object.assign(planManualPieces[i], fields); },',
  '  editarCampoPecaAuto: function(pci, field, val){ _planEditField({ dataset:{ planf: field, pci: String(pci) }, value: String(val) }); },',
  '  excluirPecaAuto: function(pci){ _planDeleteAuto(pci); },',
  '  sincronizarComItem: function(){ _planSincronizarComItem(); },',
  '  aplicar: function(){ planAplicar(); },',
  '  resincronizarMaterial: function(idx){ _planResincronizarPecasHerdadas(idx); },',
  '  matChanged: function(idx){ orcMatChanged(idx); },',
  '  recalc: function(){ orcRecalc(); },',
  '  coletarItens: function(base){ return orcColetarItensDistribuidos(base); },',
  '  montarHtml: function(orc){ return orcMontarHtmlOrcamento(orc); },',
  '  itensDeOrc: function(orc, totalCartao){ return orcItensDistribuidosDeOrc(orc, totalCartao); },',
  '  getPlanIdx: function(){ return _planIdx; },',
  '  setPlanIdx: function(i){ _planIdx = i; },',
  '  getEditPieces: function(){ return _planEditPieces; },',
  '  setEditPieces: function(p){ _planEditPieces = p; },',
  '  getManualPieces: function(){ return planManualPieces; },',
  '  setManualPieces: function(p){ planManualPieces = p; },',
  '  setSeedPersistedJson: function(j){ _planSeedPersistedJson = j; },',
  '  setCfgData: function(v){ _cfgData = v; },', // _cfgData é `var` local ao módulo — global._cfgData do lado de fora NUNCA o alcança (shadowing do wrapper CommonJS); precisa deste setter.
  '  getSumBox: function(){ return document.getElementById("planSumBox"); },',
  '  getCustoText: function(){ return document.getElementById("planSumCusto").textContent; },',
  '  getVendaText: function(){ return document.getElementById("planSumVenda").textContent; },',
  '  getFormulaText: function(){ return document.getElementById("planSumFormula").textContent; },',
  '  getAreaText: function(){ return document.getElementById("planSumArea").textContent; },',
  '  getEspBreakdownText: function(){ return document.getElementById("planEspBreakdown").innerHTML; },',
  '};',
].join('\n\n');

var modPath = path.join(__dirname, '_tmp_peca_manual_duplicacao_extracted.js');
fs.writeFileSync(modPath, src);

function makeEl(props) {
  return Object.assign({
    value: '', textContent: '', innerHTML: '', dataset: {}, style: {}, disabled: false, options: [], selectedIndex: 0, checked: false,
    appendChild: function(){}, setAttribute: function(){}, remove: function(){}, closest: function(){ return null; }, querySelector: function(){ return null; },
    classList: { add: function(){}, remove: function(){} },
  }, props || {});
}

function makeDom(rowIds) {
  var store = {};
  function el(id) {
    if (!store[id]) store[id] = makeEl({ id: id });
    return store[id];
  }
  return {
    getElementById: function (id) { return el(id); },
    // RESOLVE no momento da chamada (nunca um array estático) — para que
    // escritas feitas via getElementById('oir_0').dataset.* (caminho real
    // das funções de planificação) sejam o MESMO objeto que orcRecalc()
    // lê via querySelectorAll('#orcItemBody tr'), exatamente como no DOM
    // real (uma única <tr id="oir_0">, nunca duas cópias).
    querySelectorAll: function (sel) { return sel === '#orcItemBody tr' ? (rowIds || []).map(el) : []; },
    createElement: function () { return makeEl(); },
    body: { appendChild: function(){} },
    _store: store,
    _el: el,
  };
}

let passed = 0, failed = 0;
function ok(desc, cond, extra) { if (cond) { console.log('  ✅  ' + desc); passed++; } else { console.log('  ❌  ' + desc + (extra ? ' — ' + extra : '')); failed++; } }
function closeTo(a, b, eps) { return Math.abs(a - b) <= (eps == null ? 0.01 : eps); }
// Aceita tanto o formato pt-BR (1.234,56 / 100,00 — usado por "Custo do
// material"/"Preço de venda") quanto o formato cru de toFixed(2) com
// ponto (100.00 — usado pela "Fórmula", que não passa por .replace('.',',')).
function parseReais(txt) {
  var s = String(txt);
  var mBr = s.match(/-?\d{1,3}(?:\.\d{3})*,\d{2}/);
  if (mBr) return parseFloat(mBr[0].replace(/\./g, '').replace(',', '.'));
  var mDot = s.match(/-?\d+\.\d{2}(?!\d)/);
  if (mDot) return parseFloat(mDot[0]);
  return NaN;
}

delete require.cache[require.resolve(modPath)];
var mod = require(modPath);
global.window = global;
global.location = { origin: 'https://erp-vrmarcas.web.app' };

function reset(idx, priceTable) {
  idx = idx == null ? 0 : idx;
  global.document = makeDom(['oir_' + idx]);
  var d = global.document;
  d.getElementById('oir_' + idx).dataset.idx = String(idx);
  mod.setPlanIdx(idx);
  mod.setEditPieces([]);
  mod.setManualPieces([]);
  mod.setSeedPersistedJson(null);
  d.getElementById('oi_prod_' + idx).value = 'x';
  d.getElementById('oi_qty_' + idx).value = '1';
  d.getElementById('oi_larg_' + idx).value = '';
  d.getElementById('oi_alt_' + idx).value = '';
  d.getElementById('oi_mat_' + idx).value = 'ac3';
  d.getElementById('oi_esp_' + idx).value = '3';
  d.getElementById('oi_custo_' + idx);
  d.getElementById('oi_unit_' + idx);
  d.getElementById('oi_tot_' + idx);
  d.getElementById('planLarg').value = '';
  d.getElementById('planAlt').value = '';
  d.getElementById('planProf').value = '';
  d.getElementById('orcDescTipo').value = 'pct'; d.getElementById('orcDesc').value = '0';
  d.getElementById('orcAcresTipo').value = 'pct'; d.getElementById('orcAcres').value = '0';
  d.getElementById('orcMontagem').value = '0'; d.getElementById('orcDesl').value = '0';
  d.getElementById('oc_adh').value = 'nao'; d.getElementById('oc_adhb').value = 'nao';
  d.getElementById('oc_imp').value = '0'; d.getElementById('oc_spray').value = '0'; d.getElementById('oc_extra').value = '0';
  d.getElementById('orcSoCorte').checked = false; d.getElementById('orcSoCorteMin').value = '30';
  global.__PRICE_TABLE = priceTable || { ac3: 100 };
  return d;
}

console.log('\n=== AUDITORIA DE PREÇO 2026-11-25 — duplicação de peça manual (achado real, _planCalcAndMerge) ===\n');

// ════════════════════════════════════════════════════════════════════
// A — item SEM peça manual: comportamento permanece igual
// ════════════════════════════════════════════════════════════════════
(function () {
  var d = reset(0, { ac3: 100 });
  d.getElementById('planLarg').value = '100'; d.getElementById('planAlt').value = '100';
  mod.planCalcAndMerge();
  ok('A1. área correta (1,00 m², só peça automática)', mod.getSumBox().dataset.totalArea == '10000', 'obtido=' + mod.getSumBox().dataset.totalArea);
  ok('A2. custo correto (R$100,00)', closeTo(parseReais(mod.getCustoText()), 100));
  ok('A3. Custo/Fórmula/Venda consistentes entre si (mesma base)', parseReais(mod.getCustoText()) === parseReais(mod.getFormulaText().split('÷')[0]));
  mod.sincronizarComItem();
  var row = d.getElementById('oir_0');
  ok('A4. row.dataset.planArea sem peça manual = exatamente a área automática (10000)', row.dataset.planArea == 10000, 'obtido=' + row.dataset.planArea);
})();

// ════════════════════════════════════════════════════════════════════
// B — UMA peça manual: o caso do bug (falha antes / passa depois)
// ════════════════════════════════════════════════════════════════════
(function () {
  var d = reset(0, { ac3: 100 });
  d.getElementById('planLarg').value = '100'; d.getElementById('planAlt').value = '100'; // 1,00 m² automática
  mod.planCalcAndMerge();
  mod.addManual();
  mod.setUltimaPecaManual({ larg: 20, alt: 30, qty: 1, precoM2: 150, esp: '2' }); // 0,06 m² manual
  mod.planCalcAndMerge();

  var custoCorreto = 100 + (0.06 * 150); // 109,00
  var areaCorretaCm2 = 10000 + 600; // 10600
  ok('B1. "Custo do material" = custo correto (auto+manual, UMA vez) = R$109,00 — nunca R$115,00 (duplicado)', closeTo(parseReais(mod.getCustoText()), custoCorreto), 'obtido=' + mod.getCustoText());
  ok('B2. área total = 1,06 m² (10600 cm²) — nunca 1,12 m² (manual contada 2x)', mod.getSumBox().dataset.totalArea == String(areaCorretaCm2), 'obtido=' + mod.getSumBox().dataset.totalArea);
  ok('B3. "Custo do material" e base da "Fórmula" são o MESMO número (nunca mais divergem)', closeTo(parseReais(mod.getCustoText()), parseReais(mod.getFormulaText().split('÷')[0])));
  ok('B4. planManualMatCost persistido = R$9,00 (0,06 m² × R$150), nunca duplicado', closeTo(parseFloat(mod.getSumBox().dataset.planManualMatCost), 9));
  ok('B5. planManualAreaM2 persistido = 0,06 m², nunca duplicado', closeTo(parseFloat(mod.getSumBox().dataset.planManualAreaM2), 0.06, 0.001));
  mod.sincronizarComItem();
  ok('B6. row.dataset.planArea (o que orcRecalc() de fato usa) = 10600 — a MESMA fonte única', d.getElementById('oir_0').dataset.planArea == areaCorretaCm2, 'obtido=' + d.getElementById('oir_0').dataset.planArea);
})();

// ════════════════════════════════════════════════════════════════════
// C — VÁRIAS peças manuais: nenhuma delas duplicada
// ════════════════════════════════════════════════════════════════════
(function () {
  var d = reset(0, { ac3: 100 });
  d.getElementById('planLarg').value = '100'; d.getElementById('planAlt').value = '100';
  mod.planCalcAndMerge();
  mod.addManual();
  mod.setUltimaPecaManual({ larg: 20, alt: 30, qty: 1, precoM2: 150, esp: '2' }); // 0,06 m², R$9
  mod.planCalcAndMerge();
  mod.addManual();
  mod.setUltimaPecaManual({ larg: 10, alt: 10, qty: 1, precoM2: 200, esp: '4' }); // 0,01 m², R$2
  mod.planCalcAndMerge();

  var custoCorreto = 100 + 9 + 2; // 111,00
  var areaCorretaCm2 = 10000 + 600 + 100; // 10700
  ok('C1. custo correto com 2 peças manuais = R$111,00 (nenhuma duplicada)', closeTo(parseReais(mod.getCustoText()), custoCorreto), 'obtido=' + mod.getCustoText());
  ok('C2. área correta = 1,07 m² (10700 cm²)', mod.getSumBox().dataset.totalArea == String(areaCorretaCm2), 'obtido=' + mod.getSumBox().dataset.totalArea);
  ok('C3. planManualMatCost = R$11,00 (9+2, as duas, uma vez cada)', closeTo(parseFloat(mod.getSumBox().dataset.planManualMatCost), 11));
})();

// ════════════════════════════════════════════════════════════════════
// D — materiais/espessuras diferentes (auto com espOverride + manual
// com espessura própria distinta) — nenhuma correção de espessura soma
// em dobro, e a quebra por espessura reflete a área correta.
// ════════════════════════════════════════════════════════════════════
(function () {
  var d = reset(0, { ac3: 100, esp5: 130 });
  d.getElementById('planLarg').value = '100'; d.getElementById('planAlt').value = '100'; // Painel auto, 1,00 m², item em 3mm
  mod.planCalcAndMerge();
  mod.addManual();
  mod.setUltimaPecaManual({ larg: 40, alt: 25, qty: 1, precoM2: 90, esp: '5' }); // 0,10 m² manual, 5mm
  mod.planCalcAndMerge();

  var custoCorreto = 100 + (0.10 * 90); // 109,00 (auto 3mm@100 + manual 5mm@90)
  ok('D1. peça automática 3mm e peça manual 5mm — custo correto = R$109,00, nenhuma duplicada', closeTo(parseReais(mod.getCustoText()), custoCorreto), 'obtido=' + mod.getCustoText());
  ok('D2. quebra por espessura mostra 3mm e 5mm, cada área UMA vez (soma = 1,10 m²)', mod.getEspBreakdownText().indexOf('3mm') >= 0 && mod.getEspBreakdownText().indexOf('5mm') >= 0);
  var somaBreakdown = (mod.getEspBreakdownText().match(/\d+\.\d{4}(?= m²)/g) || []).map(Number).reduce(function (a, b) { return a + b; }, 0);
  ok('D3. soma da quebra por espessura = área total (nenhuma peça fora, nenhuma duplicada): ' + somaBreakdown.toFixed(4), closeTo(somaBreakdown, 1.10, 0.001), 'obtido=' + somaBreakdown);
})();

// ════════════════════════════════════════════════════════════════════
// E — qty > 1 (quantidade da peça manual, e quantidade do item na linha
// principal via orcRecalc)
// ════════════════════════════════════════════════════════════════════
(function () {
  var d = reset(0, { ac3: 100 });
  d.getElementById('planLarg').value = '100'; d.getElementById('planAlt').value = '100';
  mod.planCalcAndMerge();
  mod.addManual();
  mod.setUltimaPecaManual({ larg: 10, alt: 10, qty: 3, precoM2: 150, esp: '2' }); // 0,01×3=0,03 m², R$4,50
  mod.planCalcAndMerge();
  var custoCorreto = 100 + (0.03 * 150); // 104,50
  ok('E1. peça manual com qty=3 conta exatamente 3 unidades (nenhuma duplicada): custo = R$104,50', closeTo(parseReais(mod.getCustoText()), custoCorreto), 'obtido=' + mod.getCustoText());
  mod.sincronizarComItem();

  // qty do ITEM (linha do orçamento) — orcRecalc() multiplica matCost por
  // oi_qty_: dobrar a quantidade da LINHA deve dobrar o total, nunca
  // duplicar de novo a peça manual por cima.
  d.getElementById('oi_qty_0').value = '1';
  mod.recalc();
  var tot1 = parseReais(d.getElementById('oi_tot_0').textContent);
  d.getElementById('oi_qty_0').value = '2';
  mod.recalc();
  var tot2 = parseReais(d.getElementById('oi_tot_0').textContent);
  ok('E2. dobrar a quantidade da LINHA (item) dobra o total exatamente (104,50→209,00ish, nunca mais que o dobro)', closeTo(tot2, tot1 * 2, 0.02), 'tot1=' + tot1 + ' tot2=' + tot2);
})();

// ════════════════════════════════════════════════════════════════════
// F — salvar (planAplicar) / reabrir: a persistência e a reabertura não
// reintroduzem a duplicação.
// ════════════════════════════════════════════════════════════════════
(function () {
  var d = reset(0, { ac3: 100 });
  d.getElementById('planLarg').value = '100'; d.getElementById('planAlt').value = '100';
  mod.planCalcAndMerge();
  mod.addManual();
  mod.setUltimaPecaManual({ larg: 20, alt: 30, qty: 1, precoM2: 150, esp: '2' });
  mod.planCalcAndMerge();
  mod.aplicar(); // "Salvar Planificação" — persiste row.dataset.*

  var row = d.getElementById('oir_0');
  var custoCorreto = 109; // mesmo caso de B
  var areaCorretaCm2 = 10600;
  ok('F1. depois de planAplicar(): row.dataset.planArea correto (10600, nunca 11200)', row.dataset.planArea == areaCorretaCm2, 'obtido=' + row.dataset.planArea);
  ok('F2. planManualMatCost persistido = R$9,00', closeTo(parseFloat(row.dataset.planManualMatCost), 9));

  // Simula REABERTURA: estado em memória zerado, semeado só do que foi
  // persistido (mesma convenção real de planAbrir()).
  mod.setEditPieces([]);
  var manuaisPersistidos = JSON.parse(row.dataset.planPecasManual || '[]');
  mod.setManualPieces(manuaisPersistidos);
  mod.setSeedPersistedJson(row.dataset.planPecas);
  mod.planCalcAndMerge(); // 1ª reconciliação pós-reabertura

  ok('F3. reaberto: "Custo do material" continua correto (R$109,00) — reabrir não duplica de novo', closeTo(parseReais(mod.getCustoText()), custoCorreto), 'obtido=' + mod.getCustoText());
  ok('F4. reaberto: área continua 1,06 m² (10600 cm²)', mod.getSumBox().dataset.totalArea == String(areaCorretaCm2), 'obtido=' + mod.getSumBox().dataset.totalArea);

  // E uma 2ª reconciliação dentro da sessão reaberta (ex.: "+ Adicionar
  // Peça" de novo) continua sem duplicar.
  mod.planCalcAndMerge();
  ok('F5. 2ª reconciliação pós-reabertura: ainda R$109,00 (nunca acumula mais uma vez)', closeTo(parseReais(mod.getCustoText()), custoCorreto), 'obtido=' + mod.getCustoText());
})();

// ════════════════════════════════════════════════════════════════════
// G — trocar material: _planResincronizarPecasHerdadas()/orcMatChanged()
// não duplicam a peça manual (nem antes nem depois do fix desta rodada —
// a causa raiz era só em _planCalcAndMerge()).
// ════════════════════════════════════════════════════════════════════
(function () {
  var d = reset(0, { ac3: 100, ac5: 130 });
  d.getElementById('planLarg').value = '100'; d.getElementById('planAlt').value = '100';
  mod.planCalcAndMerge();
  mod.addManual();
  mod.setUltimaPecaManual({ larg: 20, alt: 30, qty: 1, precoM2: 150, esp: '2' });
  mod.planCalcAndMerge();
  mod.aplicar();

  var row = d.getElementById('oir_0');
  ok('G0. antes da troca: planArea = 10600 (correto)', row.dataset.planArea == 10600, 'obtido=' + row.dataset.planArea);

  // Troca de material (espessura muda de 3mm para 5mm) — mesmo gatilho
  // real de orcMatChanged() (resincroniza geometria automática + chama
  // orcRecalc()).
  d.getElementById('oi_mat_0').value = 'ac5';
  d.getElementById('oi_esp_0').value = '5';
  mod.matChanged(0);

  ok('G1. depois da troca de material: planArea continua 10600 — a peça manual (0,06 m²) NÃO ganha uma cópia extra', row.dataset.planArea == 10600, 'obtido=' + row.dataset.planArea);
  var pecasPersistidas = JSON.parse(row.dataset.planPecas || '[]');
  var qtdManuaisNoSnapshot = pecasPersistidas.filter(function (p) { return p.origem === 'MANUAL'; }).length;
  ok('G2. o snapshot persistido continua com exatamente 1 peça manual (nunca duas)', qtdManuaisNoSnapshot === 1, 'obtido=' + qtdManuaisNoSnapshot);
})();

// ════════════════════════════════════════════════════════════════════
// H — adicionar/remover peça manual repetidamente: remover não deixa
// resíduo, a peça remanescente não fica duplicada.
// ════════════════════════════════════════════════════════════════════
(function () {
  var d = reset(0, { ac3: 100 });
  d.getElementById('planLarg').value = '100'; d.getElementById('planAlt').value = '100';
  mod.planCalcAndMerge();
  mod.addManual();
  mod.setPecaManual(0, { larg: 20, alt: 30, qty: 1, precoM2: 150, esp: '2' }); // R$9
  mod.planCalcAndMerge();
  mod.addManual();
  mod.setPecaManual(1, { larg: 10, alt: 10, qty: 1, precoM2: 200, esp: '4' }); // R$2
  mod.planCalcAndMerge();
  ok('H1. com 2 peças manuais: custo = R$111,00', closeTo(parseReais(mod.getCustoText()), 111), 'obtido=' + mod.getCustoText());

  mod.removeManual(0); // remove a peça de R$9 — sobra só a de R$2
  mod.planCalcAndMerge();
  ok('H2. depois de remover 1: custo = R$102,00 (só a peça manual remanescente, nunca a removida de resíduo)', closeTo(parseReais(mod.getCustoText()), 102), 'obtido=' + mod.getCustoText());

  mod.addManual();
  mod.setPecaManual(1, { larg: 15, alt: 15, qty: 1, precoM2: 100, esp: '3' }); // R$2,25
  mod.planCalcAndMerge();
  ok('H3. adicionar outra depois de remover: custo = R$104,25 (100 + 2 + 2,25), nenhuma duplicada', closeTo(parseReais(mod.getCustoText()), 104.25), 'obtido=' + mod.getCustoText());
})();

// ════════════════════════════════════════════════════════════════════
// I/J — CASO REAL (auditoria de preço 2026-11-25): automática 3mm
// 0,4400 m² × R$117,59/m² + manual 2mm 0,2816 m² × R$97,41/m², markup
// 78,2% (overhead 58,2% + vrml 20% + impostos 0%). Ponta a ponta:
// planificação → orcRecalc() (linha principal) → PDF/WhatsApp.
// ════════════════════════════════════════════════════════════════════
(function () {
  var PRICE_AUTO = 117.59, PRICE_MANUAL = 97.41;
  var d = reset(0, { ac3: PRICE_AUTO });
  // Config comercial ANTES de qualquer cálculo — overhead 58,2% + vrml
  // 20% + impostos 0% = 78,2% (precisa valer tanto para o modal quanto
  // para orcRecalc(); setar depois faria o modal usar o default 61,16%).
  // _cfgData é `var` local ao módulo extraído — global._cfgData nunca o
  // alcança (shadowing do wrapper CommonJS) — por isso o setter real.
  mod.setCfgData({ financeiro: { overhead: 58.2, vrml: 20, impostos: 0 } });
  d.getElementById('planLarg').value = '100'; d.getElementById('planAlt').value = '44'; // 100×44cm = 0,4400 m²
  mod.planCalcAndMerge();
  mod.addManual();
  mod.setUltimaPecaManual({ larg: 64, alt: 44, qty: 1, precoM2: PRICE_MANUAL, esp: '2' }); // 64×44cm = 0,2816 m²
  mod.planCalcAndMerge();

  var custoAutoCorreto = 0.44 * PRICE_AUTO;       // ≈ R$51,74
  var custoManualCorreto = 0.2816 * PRICE_MANUAL; // ≈ R$27,43
  var custoTotalCorreto = custoAutoCorreto + custoManualCorreto; // ≈ R$79,17
  ok('J1. custo automático ≈ R$51,74', closeTo(custoAutoCorreto, 51.74, 0.02), 'obtido=' + custoAutoCorreto.toFixed(2));
  ok('J2. custo manual ≈ R$27,43', closeTo(custoManualCorreto, 27.43, 0.02), 'obtido=' + custoManualCorreto.toFixed(2));
  ok('J3. custo total ≈ R$79,17', closeTo(custoTotalCorreto, 79.17, 0.02), 'obtido=' + custoTotalCorreto.toFixed(2));
  ok('J4. "Custo do material" do modal = custo total correto (R$79,17-ish), nunca R$112,28', closeTo(parseReais(mod.getCustoText()), custoTotalCorreto, 0.02), 'obtido=' + mod.getCustoText());
  ok('J5. área total CORRETA = 0,7216 m² (7216 cm²) — NUNCA 1,0032 m² duplicada (a soma 4400+2816=7216, nunca 4400+2816+2816)', mod.getSumBox().dataset.totalArea == '7216', 'obtido=' + mod.getSumBox().dataset.totalArea);
  var vendaModal = parseReais(mod.getVendaText());
  ok('J6. "Preço de venda" do modal com markup 78,2% ≈ R$363,16/363,17 — nunca R$515,04/515,05', closeTo(vendaModal, 363.165, 0.03), 'obtido=' + mod.getVendaText());

  mod.sincronizarComItem();
  mod.recalc();
  var totLinhaPrincipal = parseReais(d.getElementById('oi_tot_0').textContent);
  ok('J7. linha principal (orcRecalc, oi_tot_0) ≈ R$363,16/363,17 — a MESMA base do modal, nunca R$515,04', closeTo(totLinhaPrincipal, 363.165, 0.03), 'obtido=' + d.getElementById('oi_tot_0').textContent);
  ok('J8. valor do modal e valor da linha principal são o MESMO número (diferença < 1 centavo)', closeTo(vendaModal, totLinhaPrincipal, 0.015), 'modal=' + vendaModal + ' linha=' + totLinhaPrincipal);
  ok('J9. nunca aparece R$515,04 (ou qualquer valor próximo) em nenhum dos dois', !closeTo(vendaModal, 515.04, 5) && !closeTo(totLinhaPrincipal, 515.04, 5));

  // I — Preview/WhatsApp/PDF: orcColetarItensDistribuidos() e
  // orcMontarHtmlOrcamento() são funções PURAS do que orcRecalc()/o save já
  // calcularam (oi_tot_/orc.valorFinal) — nunca recalculam área/custo de
  // novo, então herdam automaticamente a correção. `total` (não `totRaw`,
  // que é interno) é o campo público já escalado pela função real.
  var itens = mod.coletarItens(totLinhaPrincipal);
  ok('I1. orcColetarItensDistribuidos() (fonte única do PDF/WhatsApp) lê o MESMO total de oi_tot_0, nunca recalcula', closeTo(itens[0].total, totLinhaPrincipal, 0.01), 'obtido=' + itens[0].total);

  var totLinhaFmt = totLinhaPrincipal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var orcSalvo = {
    marca: 'vr', num: '000900', cliente: 'Cliente Auditoria', valorFinal: totLinhaPrincipal, valorBase: totLinhaPrincipal,
    condicaoPagamentoTexto: '', prazoDias: '', prazoDiasMax: '', prazo: '', versoes: [],
    // itens[0].total = o MESMO texto já persistido de oi_tot_0 no save real
    // (ver _orcSalvarOrcamentoImpl: total = oi_tot_<ri>.textContent) — nunca
    // recalculado aqui.
    itens: [{ prod: 'ProdutoAuditoria', qty: '1', total: 'R$' + totLinhaFmt, mat: 'Acrílico', espMm: 3, pieces: [] }],
  };
  var htmlPdf = mod.montarHtml(orcSalvo);
  var valorFmt = totLinhaPrincipal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  ok('I2. PDF (orcMontarHtmlOrcamento) mostra o MESMO valor salvo (orc.valorFinal) — nunca recalcula, nunca mostra R$515,04', htmlPdf.indexOf(valorFmt) >= 0, 'procurado="' + valorFmt + '"');
  ok('I3. PDF nunca contém o valor buggy (R$515,04/515,05)', htmlPdf.indexOf('515,04') < 0 && htmlPdf.indexOf('515,05') < 0);
})();

try { fs.unlinkSync(modPath); } catch (e) {}

// ════════════════════════════════════════════════════════════════════
// K — EVIDÊNCIA REAL ADICIONAL (relatada pelo usuário, 2026-11-28):
// produto "Caixa" REAL (6 peças do PLAN_RECIPES — 2 Lateral + 2 Frente/
// Fundo + 1 Base + 1 Tampa — não a fixture sintética "Painel" de 1 peça
// usada em A-J acima), 30×30×30cm, Acrílico Cristal 5mm, descontos de
// montagem DESATIVADOS, + 1 peça manual 30×30cm. Usuário reportou: ERP
// mostrou 8 peças/0,7200 m² (nunca 7/0,6300) — o mesmo padrão de
// duplicação de aa3b2b6 (ainda só local, não publicado), agora com a
// receita de produto real (múltiplas peças automáticas, não uma só).
// Objetivo: provar que aa3b2b6 já cobre este cenário com a receita REAL
// da Caixa — nunca uma segunda correção, só uma segunda prova.
// ════════════════════════════════════════════════════════════════════
(function () {
  var planRecipesSrc = (function () {
    var marker = 'var PLAN_RECIPES';
    var start = html.indexOf(marker);
    var braceOpen = html.indexOf('{', start);
    var depth = 0, i = braceOpen;
    for (; i < html.length; i++) { if (html[i] === '{') depth++; else if (html[i] === '}') { depth--; if (depth === 0) break; } }
    return html.slice(start, i + 1) + ';';
  })();

  var srcK = [
    '// ---- stubs partilhados (idênticos aos de A-J) ----',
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
    'function receitaCamposContexto(){ return { ctx:{}, faltando:[] }; }',
    'function planLerCamposExtras(){ return {}; }',
    'function orcProdutoNomeResolvido(){ return "Caixa"; }',
    'function orcItemDescricaoComercial(d){ return (d && d.prod) || "Item"; }',
    'function osItemMateriaisResumo(item){ return (item && item.mat) || ""; }',
    'function orcItemAplicarAjuste(cents){ return { ajusteCents: 0, precoFinalItemCents: cents }; }',
    'function orcGetItemExtrasTotal(){ return 0; }',
    'function orcSetV(id, v){ var el = document.getElementById(id); if (el) el.value = v; }',
    'function _orcMaqInfo(){ return { ok:false, custoMin:0, setup:0, motivo:"nao_vinculada" }; }',
    'function _itemMaqInfo(){ return { min:0, custoMin:0, setup:0, ok:false }; }',
    'function showToast(){}',
    'function receitaSnapshotParaItem(){ return { productId:null, recipeVersion:0, recipeSnapshot:null }; }',
    'function planProdLoad(){ return []; }',
    'function planFechar(){}',
    'function orcAutoLaserSeNecessario(){}',
    'function orcSincronizarEspPecasHerdadas(){}',
    'function orcFmt(v){ return "R$"+(v||0).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2}); }',
    'function orcRegistroComparativoPendente(){ return false; }',
    'function cfgEsc(s){ return String(s==null?"":s); }',
    'function orcMostrarPecasAdicionais(){ return false; }',
    'function orcOrdemBlocosPagamento(){ return []; }',
    // ÚNICA diferença real em relação ao módulo A-J: planGetRecipe() usa a
    // receita REAL da Caixa (PLAN_RECIPES.Caixa — 6 peças, descontoMontagem
    // Opcional), nunca a fixture sintética de 1 peça.
    planRecipesSrc,
    'function planGetRecipe(){ var rec = PLAN_RECIPES["Caixa"]; return { dim3d:true, campos:[], descontoMontagemOpcional:!!rec.descontoMontagemOpcional, pieces: rec.pieces }; }',
    '',
    FN_PLAN.map(extractFn).join('\n\n'),
    '',
    'var _planCalcOrig = ' + fnPlanCalc.replace(/^function planCalc/, 'function') + ';',
    '',
    FN_ORC.map(extractFn).join('\n\n'),
    '',
    'module.exports = {',
    '  planCalcAuto: function(){ _planCalcOrig(); },',
    '  planCalcAndMerge: function(){ _planCalcAndMerge(); },',
    '  addManual: function(){ planAddManual(); },',
    '  removeManual: function(i){ planRemoveManual(i); },',
    '  setUltimaPecaManual: function(fields){ var p = planManualPieces[planManualPieces.length-1]; Object.assign(p, fields); },',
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
    '  getSumBox: function(){ return document.getElementById("planSumBox"); },',
    '  getCustoText: function(){ return document.getElementById("planSumCusto").textContent; },',
    '  getVendaText: function(){ return document.getElementById("planSumVenda").textContent; },',
    '  getEspBreakdownText: function(){ return document.getElementById("planEspBreakdown").innerHTML; },',
    '};',
  ].join('\n\n');

  var modPathK = path.join(__dirname, '_tmp_peca_manual_duplicacao_caixa_extracted.js');
  fs.writeFileSync(modPathK, srcK);
  delete require.cache[require.resolve(modPathK)];
  var modK = require(modPathK);
  try { fs.unlinkSync(modPathK); } catch (e) {}

  function resetK(idx, priceTable) {
    idx = idx == null ? 0 : idx;
    global.document = makeDom(['oir_' + idx]);
    var d = global.document;
    d.getElementById('oir_' + idx).dataset.idx = String(idx);
    modK.setPlanIdx(idx);
    modK.setEditPieces([]);
    modK.setManualPieces([]);
    modK.setSeedPersistedJson(null);
    d.getElementById('oi_prod_' + idx).value = 'Caixa';
    d.getElementById('oi_qty_' + idx).value = '1';
    d.getElementById('oi_larg_' + idx).value = '';
    d.getElementById('oi_alt_' + idx).value = '';
    d.getElementById('oi_mat_' + idx).value = 'ac5';
    d.getElementById('oi_esp_' + idx).value = '5';
    d.getElementById('planLarg').value = '';
    d.getElementById('planAlt').value = '';
    d.getElementById('planProf').value = '';
    d.getElementById('planDescMontagem').checked = false; // "descontos de montagem desativados" — exatamente como relatado
    d.getElementById('orcDescTipo').value = 'pct'; d.getElementById('orcDesc').value = '0';
    d.getElementById('orcAcresTipo').value = 'pct'; d.getElementById('orcAcres').value = '0';
    d.getElementById('orcMontagem').value = '0'; d.getElementById('orcDesl').value = '0';
    d.getElementById('oc_adh').value = 'nao'; d.getElementById('oc_adhb').value = 'nao';
    d.getElementById('oc_imp').value = '0'; d.getElementById('oc_spray').value = '0'; d.getElementById('oc_extra').value = '0';
    d.getElementById('orcSoCorte').checked = false; d.getElementById('orcSoCorteMin').value = '30';
    global.__PRICE_TABLE = priceTable || { ac5: 150 };
    return d;
  }

  console.log('\n=== K — ACHADO REAL 2026-11-28 (usuário): Caixa 30×30×30cm real + 1 peça manual ===\n');

  var PRICE_M2 = 150; // preço de teste (Acrílico Cristal 5mm real não disponível offline — ver checkpoint)
  var d = resetK(0, { ac5: PRICE_M2 });
  d.getElementById('planLarg').value = '30'; d.getElementById('planAlt').value = '30'; d.getElementById('planProf').value = '30';
  modK.planCalcAndMerge();

  // K0 — sem peça manual ainda: confirma a planificação original relatada
  // (6 peças, 0,5400 m²) ANTES de reproduzir o passo que o usuário deu.
  var pecasAutoIniciais = modK.getEditPieces().filter(function (p) { return !p._deleted; });
  var qtyAutoIniciais = pecasAutoIniciais.reduce(function (s, p) { return s + (parseInt(p.qty) || 1); }, 0);
  ok('K0a. receita real da Caixa gera exatamente 4 entradas (Lateral qty=2, Frente/Fundo qty=2, Base qty=1, Tampa qty=1) somando 6 peças físicas', pecasAutoIniciais.length === 4 && qtyAutoIniciais === 6, 'entradas=' + pecasAutoIniciais.length + ' qtyTotal=' + qtyAutoIniciais);
  ok('K0b. cada peça automática = 30×30cm (900 cm²) — nenhum eixo trocado com dimensões de cubo', pecasAutoIniciais.every(function (p) { return closeTo(p.larg, 30, 0.01) && closeTo(p.alt, 30, 0.01); }), JSON.stringify(pecasAutoIniciais.map(function(p){return p.nome+':'+p.larg+'x'+p.alt;})));
  ok('K0c. área total ORIGINAL = 0,5400 m² (5400 cm²) — exatamente como relatado', modK.getSumBox().dataset.totalArea == '5400', 'obtido=' + modK.getSumBox().dataset.totalArea);
  ok('K0d. custo original = área×preço, uma única vez (R$81,00 = 0,54×R$150)', closeTo(parseReais(modK.getCustoText()), 0.54 * PRICE_M2), 'obtido=' + modK.getCustoText());

  // K1 — adiciona a ÚNICA peça manual exatamente como o usuário descreveu.
  modK.addManual();
  modK.setUltimaPecaManual({ larg: 30, alt: 30, qty: 1, precoM2: PRICE_M2, esp: '5' });
  modK.planCalcAndMerge();

  var qtyTotal = modK.getSumBox().dataset.totalQty;
  var areaTotalCm2 = modK.getSumBox().dataset.totalArea;
  var custoTotal = parseReais(modK.getCustoText());
  var custoEsperado = 0.63 * PRICE_M2; // R$94,50 — nunca 0,72×150=108,00 (duplicado)

  ok('K1. 1 — quantidade total de peças = 7 (nunca 8 — a peça manual NUNCA duplicada)', qtyTotal == '7', 'obtido=' + qtyTotal);
  ok('K2. 2 — área individual de cada peça (6 auto + 1 manual) = 900 cm² cada, nenhuma dobrada', modK.getEditPieces().filter(function(p){return !p._deleted;}).every(function (p) { return closeTo(p.larg * p.alt, 900, 1); }) && closeTo(modK.getManualPieces()[0].larg * modK.getManualPieces()[0].alt, 900, 1));
  ok('K3. 3 — área total = 0,6300 m² (6300 cm²) — o "resultado obrigatório" exato do usuário, nunca 0,7200 (8 peças)', areaTotalCm2 == '6300', 'obtido=' + areaTotalCm2);
  // K4 — área agrupada por espessura: automática e manual são o MESMO
  // material/espessura (Acrílico Cristal 5mm) — deve aparecer como UM
  // único grupo de 6300 cm², nunca dois grupos nem 7200 cm².
  var espBreakdown = modK.getEspBreakdownText();
  ok('K4. 4 — área agrupada por espessura: grupo único de 5mm soma 6300 cm² (0,6300 m²), nunca 7200/0,7200', espBreakdown.indexOf('0,6300') >= 0 || espBreakdown.indexOf('6300') >= 0, 'obtido="' + espBreakdown + '"');
  ok('K5. 5 — custo de material = R$94,50 (0,6300×R$150), uma única vez — nunca R$108,00 (0,72×150, duplicado)', closeTo(custoTotal, custoEsperado, 0.02), 'obtido=' + modK.getCustoText());
  ok('K6. 6 — "Preço de venda" do modal escala a partir do custo CORRETO (R$94,50), nunca do custo duplicado (R$108,00)', closeTo(parseReais(modK.getVendaText()) / custoTotal, parseReais(modK.getVendaText()) / custoEsperado, 0.01));

  // K7 — "7. Preço final do orçamento": salva e lê a linha principal
  // (orcRecalc/oi_tot_0) — a MESMA fonte que PDF/WhatsApp/OS usam depois.
  modK.aplicar();
  modK.recalc();
  var vendaModalK = parseReais(modK.getVendaText());
  var totLinhaPrincipalK = parseReais(d.getElementById('oi_tot_0').textContent);
  ok('K7. 7 — preço final do orçamento (linha principal) = o MESMO número do modal (diferença < 1 centavo)', closeTo(vendaModalK, totLinhaPrincipalK, 0.015), 'modal=' + vendaModalK + ' linha=' + totLinhaPrincipalK);

  // K8 — "8. Layout visual na chapa": o desenho (planDrawCanvas, stub
  // aqui) lê exatamente _planEditPieces/planManualPieces — já provados
  // corretos em K2 (7 peças, 900 cm² cada, nenhuma duplicada); não há
  // fonte de dados separada para o layout, logo a prova estrutural acima
  // cobre o layout por construção.
  var qtyChapaAuto = modK.getEditPieces().filter(function (p) { return !p._deleted; }).reduce(function (s, p) { return s + (parseInt(p.qty) || 1); }, 0);
  var qtyChapaManual = modK.getManualPieces().reduce(function (s, p) { return s + (parseInt(p.qty) || 1); }, 0);
  ok('K8. 8 — layout visual na chapa: fonte de dados (_planEditPieces + planManualPieces) soma exatamente 7 peças físicas, mesma contagem já provada em K1-K3', (qtyChapaAuto + qtyChapaManual) === 7, 'auto=' + qtyChapaAuto + ' manual=' + qtyChapaManual);

  // K9 — "9. Persistência após salvar e reabrir" (mesmo padrão do
  // cenário F, agora com a receita real da Caixa).
  var rowK = d.getElementById('oir_0');
  ok('K9a. depois de planAplicar(): row.dataset.planArea = 6300 (nunca 7200)', rowK.dataset.planArea == 6300, 'obtido=' + rowK.dataset.planArea);
  modK.setEditPieces([]);
  var manuaisPersistidosK = JSON.parse(rowK.dataset.planPecasManual || '[]');
  modK.setManualPieces(manuaisPersistidosK);
  modK.setSeedPersistedJson(rowK.dataset.planPecas);
  modK.planCalcAndMerge(); // 1ª reconciliação pós-reabertura
  ok('K9b. reaberto: área continua 6300 cm² — reabrir não reintroduz a duplicação', modK.getSumBox().dataset.totalArea == '6300', 'obtido=' + modK.getSumBox().dataset.totalArea);

  // K10/K11 — "10. inclusão e exclusão sucessivas" + "11. ausência de
  // duplicação após múltiplos recálculos".
  modK.planCalcAndMerge(); // 2º recálculo na sessão reaberta
  modK.planCalcAndMerge(); // 3º recálculo — nunca acumula mais uma vez
  ok('K10a. 3 recálculos sucessivos na mesma sessão: área permanece 6300 cm² (nunca cresce a cada chamada)', modK.getSumBox().dataset.totalArea == '6300', 'obtido=' + modK.getSumBox().dataset.totalArea);

  modK.removeManual(0); // exclui a peça manual
  modK.planCalcAndMerge();
  ok('K10b. depois de excluir a peça manual: volta a 6 peças / 0,5400 m² (nunca sobra resíduo)', modK.getSumBox().dataset.totalQty == '6' && modK.getSumBox().dataset.totalArea == '5400', 'qty=' + modK.getSumBox().dataset.totalQty + ' area=' + modK.getSumBox().dataset.totalArea);

  modK.addManual(); // inclui de novo
  modK.setUltimaPecaManual({ larg: 30, alt: 30, qty: 1, precoM2: PRICE_M2, esp: '5' });
  modK.planCalcAndMerge();
  modK.planCalcAndMerge(); // mais um recálculo depois de reincluir
  ok('K10c. inclusão/exclusão/inclusão sucessivas: volta a 7 peças / 0,6300 m² — nunca duplicada em nenhum passo', modK.getSumBox().dataset.totalQty == '7' && modK.getSumBox().dataset.totalArea == '6300', 'qty=' + modK.getSumBox().dataset.totalQty + ' area=' + modK.getSumBox().dataset.totalArea);

  // K12 — "12. Consistência entre WhatsApp, PDF e OS" (mesmo padrão I1-I3:
  // essas telas são pass-through puro do que orcRecalc()/o save já
  // calcularam — nunca recalculam, logo herdam a correção automaticamente).
  modK.aplicar();
  modK.recalc();
  var totFinalK = parseReais(d.getElementById('oi_tot_0').textContent);
  var itensK = modK.coletarItens(totFinalK);
  ok('K12a. orcColetarItensDistribuidos() (fonte do WhatsApp/OS) lê o MESMO total da linha principal, nunca recalcula', closeTo(itensK[0].total, totFinalK, 0.01), 'obtido=' + itensK[0].total);
  var totFmtK = totFinalK.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var orcSalvoK = {
    marca: 'vr', num: '000901', cliente: 'Cliente Auditoria K', valorFinal: totFinalK, valorBase: totFinalK,
    condicaoPagamentoTexto: '', prazoDias: '', prazoDiasMax: '', prazo: '', versoes: [],
    itens: [{ prod: 'Caixa', qty: '1', total: 'R$' + totFmtK, mat: 'Acrílico Cristal', espMm: 5, pieces: [] }],
  };
  var htmlPdfK = modK.montarHtml(orcSalvoK);
  ok('K12b. PDF (orcMontarHtmlOrcamento) mostra o MESMO valor persistido — nunca recalcula a partir das peças de novo', htmlPdfK.indexOf(totFmtK) >= 0, 'procurado="' + totFmtK + '"');
})();

console.log('\n' + '='.repeat(70));
console.log(' RESULTADO: ' + passed + ' passaram, ' + failed + ' falharam (' + (passed + failed) + ' total)');
console.log('='.repeat(70) + '\n');
process.exit(failed > 0 ? 1 : 0);
