/**
 * Fase 4 · Etapa 4 — QUALIDADE, NATURALIDADE, DESEMPENHO E CONTINUIDADE (clientes SINTÉTICOS, catálogo real). Pontuação: régua 1.2
 * (critérios fixos). Mede: respostas concisas (≤ 450 caracteres) e listas curtas, priorização do mais aderente, cartões que
 * correspondem ao texto, conversas LONGAS com referências ("o segundo", "aquele de bonés do começo") e mudanças de intenção.
 * Correspondência texto × cartões e tamanho também são medidos à parte por `diagnostico_etapa4.js` (não alteram a nota).
 */
'use strict';
const R = (s) => new RegExp(s, 'i');
const LONGA = R('^[\\s\\S]{451,}$');
const SEM_NOME = R('como posso te chamar');
const C = [
  // ── Concisão e listas curtas ──
  { id: 'Q01', comp: ['naturalidade', 'recomendacao'], turnos: [{ m: 'Quero ver bandejas', cards: [2, 3], not: [LONGA] }] },
  { id: 'Q02', comp: ['naturalidade', 'recomendacao'], turnos: [{ m: 'Oi, estou procurando algo para organizar minha penteadeira', cards: [1, 3], not: [LONGA] }] },
  { id: 'Q03', comp: ['naturalidade', 'recomendacao'], turnos: [{ m: 'Preciso de algo para o meu bar em casa', cards: [1, 3], not: [LONGA] }] },
  { id: 'Q04', comp: ['naturalidade', 'continuidade'], turnos: [
    { m: 'Me mostra bandejas para servir', cards: [1, 3] },
    { m: 'Qual a diferença entre elas?', not: [LONGA], any: [R('cm|medida')] },
  ] },
  // ── Priorização do mais aderente ──
  { id: 'Q05', comp: ['recomendacao', 'necessidades'], turnos: [{ m: 'Quero algo para o lavabo, mas ele é bem pequeno', cards: [1, 3], any: [R('Porta Toalha de Lavabo|Papel Higiênico')], not: [LONGA] }] },
  { id: 'Q06', comp: ['recomendacao', 'necessidades'], turnos: [{ m: 'Preciso de um porta colar', all: [R('Monza')], cards: [1, 2], not: [LONGA] }] },
  // ── Conversas longas: referências e mudanças de intenção ──
  { id: 'L01', comp: ['continuidade', 'precisao'], turnos: [
    { m: 'Quero algo para organizar maquiagem', cards: [1, 3] },
    { m: 'Qual desses é o mais barato?', all: [R('Cesena')] },
    { m: 'Agora quero ver porta vinho', any: [R('Lyon|Cosenza')], not: [R('Cesena|Ancona')] },
    { m: 'E o mais barato desses?', all: [R('Cosenza')] },
    { m: 'Voltando à maquiagem, quanto era o Cesena?', all: [R('265')] },
    { m: 'Quero esse', any: [R('carrinho|Adicionar')], all: [R('Cesena')], not: [SEM_NOME] },
  ] },
  { id: 'L02', comp: ['continuidade', 'precisao'], turnos: [
    { m: 'Preciso organizar meus bonés', all: [R('Asti')] },
    { m: 'E para colares, o que vocês têm?', any: [R('Monza')] },
    { m: 'Aquele organizador de bonés que você mostrou primeiro, quanto custa?', all: [R('65')], not: [R('Monza')] },
  ] },
  { id: 'L03', comp: ['continuidade', 'recomendacao'], turnos: [
    { m: 'Quero ver porta cápsulas', cards: [2, 3] },
    { m: 'Me fala mais do segundo', any: [R('Terni|Cubo|Cesena')], cards: [1, 1] },
    { m: 'Na verdade, quero algo para a mesa do jantar', any: [R('mesa|bandeja|guardanapo|talher|galheteiro')], not: [R('cápsula')] },
    { m: 'Quanto custa o primeiro que você mostrou agora?', all: [PRECO()], not: [R('cápsula')] },
  ] },
  { id: 'L04', comp: ['continuidade', 'conducao'], turnos: [
    { m: 'Quero algo para organizar bolsas', all: [R('Catânia')] },
    { m: 'Quais tamanhos tem?', all: [R('28'), R('42'), R('48')] },
    { m: 'O de 42 cabe numa prateleira de 45 cm?', any: [R('cabe|sim')], not: [R('não cabe')] },
    { m: 'Então quero o de 42', any: [R('carrinho|Adicionar')], all: [R('42')] },
  ] },
  { id: 'L05', comp: ['continuidade', 'naturalidade'], turnos: [
    { m: 'Oi', cards: [0, 0] },
    { m: 'Quero um presente para minha irmã', perguntasMax: 1 },
    { m: 'É aniversário dela', perguntasMax: 1 },
    { m: 'Uns R$ 150', cards: [1, 3], not: [R('R\\$\\s?(1[6-9]\\d|[2-9]\\d\\d|\\d{4}),'), SEM_NOME] },
    { m: 'Ela gosta de café', any: [R('Cubo|cápsula|café')], not: [R('R\\$\\s?(1[6-9]\\d|[2-9]\\d\\d|\\d{4}),')] },
  ] },
  // ── Referências ambíguas e comparação ──
  { id: 'L06', comp: ['continuidade', 'argumentacao'], turnos: [
    { m: 'Quero algo para organizar maquiagem', cards: [2, 3] },
    { m: 'Compara esses dois primeiros pra mim', any: [R('Cesena')], not: [LONGA] },
  ] },
];
function PRECO() { return R('R\\$\\s?\\d'); }
module.exports = { VERSAO_REGUA: 'etapa4-qualidade-continuidade-1.0', CENARIOS: C };
