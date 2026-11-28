/**
 * test_planificacao_variavel_comprimento_c_indefinida_2026-11-25.js
 *
 * ACHADO REAL (relatado pelo usuário, 2026-11-25) — produto novo
 * "Recorte de Letras" (e, segundo o relato, já ocorrido antes em
 * produtos como Berço/Prateleira): preencher as dimensões gera uma
 * peça com uma das dimensões em 0,0, área 0,0000 m², custo de material
 * zerado e chapa calculada em 0,0000 m².
 *
 * CAUSA RAIZ CONFIRMADA (leitura direta do código, sem suposição):
 *
 * 1. _planAtualizarLabelsDim() (index.html) rotula os TRÊS campos de
 *    dimensão do modal de planificação, por padrão, como "Comprimento"
 *    (campo planLarg), "Largura" (campo planAlt) e "Altura" (campo
 *    planProf) — nomes visíveis ao vendedor/admin.
 * 2. planGetRecipe() monta o contexto de avaliação de fórmulas de
 *    produto CUSTOM (criado via "Produtos & Receitas de Planificação")
 *    como ctx = {L: <planLarg>, A: <planAlt>, P: <planProf>, e: <esp>}
 *    — ou seja, o campo rotulado "Comprimento" na tela é a variável `L`
 *    internamente, NUNCA `C`.
 * 3. receitaFormulaParsear() (o avaliador real de fórmulas digitadas
 *    pelo admin) lança PARAMETRO_DESCONHECIDO para qualquer identificador
 *    que não exista no contexto — `C` não existe, só L/A/P/e.
 * 4. planEvalFormulaCtx() (e planEvalFormula()) capturam esse erro e
 *    retornam exatamente 0 — silenciosamente, sem nenhum aviso ao
 *    usuário (contrato documentado: "0 em qualquer erro").
 *
 * Resultado: um admin que cria um produto novo e, vendo o campo
 * rotulado "Comprimento" na tela, digita uma fórmula de peça usando
 * `C` (a letra que faz sentido para quem está OLHANDO o rótulo) recebe
 * silenciosamente 0 para aquela dimensão — exatamente o sintoma
 * relatado. Isso nunca aparece como erro porque o contrato de
 * planEvalFormula/Ctx() é "nunca lança, 0 em qualquer erro".
 *
 * CORREÇÃO APLICADA (escolhida explicitamente pelo usuário entre duas
 * opções — a mais segura, sem risco a receitas já salvas): `C` passa a
 * ser um ALIAS do mesmo valor que `L` sempre foi (o 1º campo, hoje
 * rotulado "Comprimento"). Nenhuma fórmula existente com L/A/P muda de
 * valor — só passa a existir uma 4ª letra disponível para quem digitar
 * C pensando em Comprimento. `C` também entra em RECEITA_CAMPOS_RESERVADOS
 * (um campo extra custom não pode se chamar "C", mesma proteção que já
 * existia para L/A/P/e).
 *
 * NÃO corrigido nesta rodada (decisão explícita do usuário — risco de
 * corromper dados existentes): a regra completa "C=Comprimento,
 * L=Largura, A=Altura" exigiria REATRIBUIR o significado de L (hoje
 * Comprimento) e A (hoje Largura) — qualquer fórmula já salva usando L
 * ou A passaria a calcular um valor DIFERENTE do que calcula hoje,
 * silenciosamente. Ver checkpoint para a opção de versionamento por
 * produto, se o usuário quiser isso no futuro.
 *
 * Funções sob teste extraídas de index.html (nunca reimplementadas):
 * planGetRecipe, planEvalFormulaCtx, planEvalFormula,
 * receitaFormulaAvaliar, receitaFormulaParsear, receitaFormulaTokenizar,
 * receitaResolverParaCalculo (via recipeSnapshot).
 *
 * Uso: node scripts/test_planificacao_variavel_comprimento_c_indefinida_2026-11-25.js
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

var FN_NAMES = [
  'receitaFormulaTokenizar', 'receitaFormulaParsear', 'receitaFormulaAvaliar',
  'planEvalFormula', 'planEvalFormulaCtx', 'planGetRecipe', 'receitaCamposValidar',
  // RODADA CONVENÇÃO VERSIONADA 2026-11-28 — planGetRecipe passou a montar
  // o ctx via receitaCtxDimensional (motor unificado) em vez do literal
  // {L,A,P,e,C:L} direto; extração atualizada para acompanhar a dependência
  // real — nenhuma asserção abaixo foi alterada, só o que é necessário pra
  // planGetRecipe real continuar executável fora do navegador.
  'receitaCtxDimensional',
];
var RESERVADOS_MARKER = 'var RECEITA_CAMPOS_RESERVADOS';
var reservadosStart = html.indexOf(RESERVADOS_MARKER);
if (reservadosStart < 0) throw new Error('RECEITA_CAMPOS_RESERVADOS não encontrado');
var reservadosEnd = html.indexOf(';', reservadosStart);
var reservadosSrc = html.slice(reservadosStart, reservadosEnd + 1);
function extractVarLine(marker) {
  var start = html.indexOf(marker);
  if (start < 0) throw new Error('Variável não encontrada — ' + marker);
  var end = html.indexOf(';', start);
  return html.slice(start, end + 1);
}
var formulaVersaoDefaultSrc = extractVarLine('var RECEITA_FORMULA_VERSAO_DEFAULT');
var formulaVersaoNovaSrc = extractVarLine('var RECEITA_FORMULA_VERSAO_NOVA');
var PLAN_RECIPES_MARKER = 'var PLAN_RECIPES';
var planRecipesStart = html.indexOf(PLAN_RECIPES_MARKER);
if (planRecipesStart < 0) throw new Error('PLAN_RECIPES não encontrado');
var braceOpenPR = html.indexOf('{', planRecipesStart);
var depthPR = 0, iPR = braceOpenPR;
for (; iPR < html.length; iPR++) { if (html[iPR] === '{') depthPR++; else if (html[iPR] === '}') { depthPR--; if (depthPR === 0) break; } }
var planRecipesSrc = html.slice(planRecipesStart, iPR + 1) + ';';

var src = [
  planRecipesSrc,
  reservadosSrc,
  formulaVersaoDefaultSrc,
  formulaVersaoNovaSrc,
  '// receitaResolverParaCalculo não usada neste teste (sem recipeSnapshot) — stub nunca chamado na prática aqui.',
  'function receitaResolverParaCalculo(){ throw new Error("não deveria ser chamado neste teste"); }',
  '// _PLAN_PROD_DATA / planProdLoad() — produtos CUSTOM (criados via "Produtos & Receitas de Planificação").',
  'var _PLAN_PROD_DATA = [];',
  'function planProdLoad(){ return _PLAN_PROD_DATA.slice(); }',
  FN_NAMES.map(extractFn).join('\n\n'),
  'module.exports = {',
  '  setProdutosCustom: function(arr){ _PLAN_PROD_DATA = arr; },',
  '  planGetRecipe: planGetRecipe,',
  '  planEvalFormulaCtx: planEvalFormulaCtx,',
  '  receitaFormulaAvaliar: receitaFormulaAvaliar,',
  '  receitaCamposValidar: receitaCamposValidar,',
  '};',
].join('\n\n');

var modPath = path.join(__dirname, '_tmp_variavel_c_extracted.js');
fs.writeFileSync(modPath, src);
delete require.cache[require.resolve(modPath)];
var mod = require(modPath);
try { fs.unlinkSync(modPath); } catch (e) {}

let passed = 0, failed = 0;
function ok(desc, cond, extra) { if (cond) { console.log('  ✅  ' + desc); passed++; } else { console.log('  ❌  ' + desc + (extra ? ' — ' + extra : '')); failed++; } }
function closeTo(a, b, eps) { return Math.abs(a - b) <= (eps == null ? 0.001 : eps); }

// RODADA CONVENÇÃO VERSIONADA 2026-11-28 — o literal {L,A,P,e,C:L} virou
// uma chamada a receitaCtxDimensional(); o alias C→L continua existindo,
// agora dentro dessa função (ramo legacy_v1) — ver RECEITA_TESTE_DIM/
// receitaCtxDimensional em index.html.
var temFixC = html.indexOf('e: e, C: campo1') >= 0;
console.log('\n=== Variável "C" (Comprimento) no contexto de fórmulas — achado real 2026-11-25 ===\n');
console.log('Versão de index.html ' + (temFixC ? 'COM' : 'SEM') + ' o alias C→L.\n');

// ── 1. Prova direta e mínima do mecanismo: receitaFormulaAvaliar() ────────
(function () {
  var ctxAtual = { L: 30, A: 20, P: 10, e: 0.3, C: 30 }; // C só existe se o fix já estiver aplicado
  var rC = mod.receitaFormulaAvaliar('C', ctxAtual);
  ok('1a. fórmula "C" resolve para o mesmo valor de "L" (30) — o 1º campo, hoje rotulado "Comprimento"', rC.ok === true && rC.valor === 30, 'obtido=' + JSON.stringify(rC));
  var rL = mod.receitaFormulaAvaliar('L', ctxAtual);
  ok('1b. fórmula "L" continua funcionando exatamente como antes (30) — nenhuma mudança de comportamento', rL.ok === true && rL.valor === 30, 'obtido=' + JSON.stringify(rL));
  var viaEvalCtx = mod.planEvalFormulaCtx('C', ctxAtual);
  ok('1c. planEvalFormulaCtx("C", ctx) retorna 30 — nunca mais 0 silencioso para quem digitar C pensando em Comprimento', viaEvalCtx === 30, 'obtido=' + viaEvalCtx);
})();

// ── 2. Reprodução fim a fim via planGetRecipe(), produto custom real ───────
// "Recorte de Letras": o admin, vendo o campo "Comprimento (cm)" no modal
// de planificação, digita a fórmula da peça usando "C" — agora funciona.
(function () {
  mod.setProdutosCustom([{
    nome: 'Recorte de Letras', dim3d: false, ativo: 1,
    pecas: [{ qty: 1, nome: 'Letra', larg: 'C', alt: 'A', esp: '' }],
  }]);
  var rec = mod.planGetRecipe('Recorte de Letras', null);
  // Comprimento=50cm (1º campo), Largura=12cm (2º campo, variável "A"
  // hoje), Altura/Profundidade=0 (sem uso em peça plana), espessura 3mm.
  var pecas = rec.pieces(50, 12, 0, 0.3, {});
  ok('2a. peça "Letra" tem larg = 50 (o Comprimento) — NUNCA MAIS 0,0 — achado real corrigido', pecas[0].larg === 50, 'obtido=' + JSON.stringify(pecas[0]));
  ok('2b. a mesma peça continua com alt = 12 (fórmula "A", inalterada)', pecas[0].alt === 12, 'obtido=' + JSON.stringify(pecas[0]));
  var areaM2 = (pecas[0].larg * pecas[0].alt) / 10000;
  ok('2c. área da peça = 0,0600 m² (50×12cm) — nunca mais 0,0000 m²', closeTo(areaM2, 0.0600), 'obtido=' + areaM2.toFixed(4));
})();

// ── 3. REGRESSÃO — produtos custom já salvos com a convenção antiga
// (L/A/P, sem nenhum "C") produzem EXATAMENTE os mesmos valores de
// antes do fix — a correção é puramente aditiva, zero risco.
(function () {
  mod.setProdutosCustom([{
    nome: 'Produto Antigo L-A-P', dim3d: true, ativo: 1,
    pecas: [
      { qty: 2, nome: 'Lateral', larg: 'P - (2*e)', alt: 'A', esp: '' },
      { qty: 1, nome: 'Base',    larg: 'L - (2*e)', alt: 'P', esp: '' },
    ],
  }]);
  var rec = mod.planGetRecipe('Produto Antigo L-A-P', null);
  var pecas = rec.pieces(50, 12, 8, 0.3, {});
  ok('3a. "Lateral" (fórmula antiga P-(2*e)/A): larg=7,4 alt=12 — idêntico ao comportamento de sempre', closeTo(pecas[0].larg, 7.4) && pecas[0].alt === 12, 'obtido=' + JSON.stringify(pecas[0]));
  ok('3b. "Base" (fórmula antiga L-(2*e)/P): larg=49,4 alt=8 — idêntico ao comportamento de sempre', closeTo(pecas[1].larg, 49.4) && pecas[1].alt === 8, 'obtido=' + JSON.stringify(pecas[1]));
})();

// ── 4. "C" agora é reservado — um campo extra custom não pode se chamar
// "C" (mesma proteção que já existia para L/A/P/e), evitando que um
// campo do admin sobrescreva silenciosamente o alias.
(function () {
  var rOk = mod.receitaCamposValidar([{ chave: 'qtdFuros', label: 'Qtd. furos' }]);
  ok('4a. campo extra com chave normal (qtdFuros) continua validando OK', rOk.ok === true, 'obtido=' + JSON.stringify(rOk));
  var rBloqueado = mod.receitaCamposValidar([{ chave: 'C', label: 'Comprimento customizado' }]);
  ok('4b. campo extra chamado "C" é bloqueado na validação (reservado, mesma regra de L/A/P/e)', rBloqueado.ok === false && /reservada/.test(rBloqueado.erro), 'obtido=' + JSON.stringify(rBloqueado));
})();

console.log('\n' + '='.repeat(70));
console.log(' RESULTADO: ' + passed + ' passaram, ' + failed + ' falharam (' + (passed + failed) + ' total)');
if (!temFixC) console.log(' (Esperado falhar nesta versão — rode novamente após o fix para confirmar que passa.)');
console.log('='.repeat(70) + '\n');
process.exit(failed > 0 ? 1 : 0);
