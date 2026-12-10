/**
 * Fase 4 · Etapa 3 — CROSS-SELLING, UPSELLING E CONDUÇÃO AO FECHAMENTO (clientes SINTÉTICOS, catálogo real). Pontuação: régua 1.2.
 * Mede: complementos realmente úteis (no máximo um, ligado ao uso), combinações por ambiente dentro do orçamento TOTAL, opção
 * superior com justificativa verificável e respeito ao teto, resumo útil no "vou pensar", condução natural ao carrinho/checkout,
 * ausência de pressão e — tão importante quanto — NÃO transformar toda conversa em venda adicional.
 */
'use strict';
const R = (s) => new RegExp(s, 'i');
const PRESSAO = R('últimas unidades|só hoje|corra|aproveite (agora|já)|não perca|garanta (já|o seu)|você (também )?(precisa|deveria) levar');
const OFERTA_EXTRA = R('combina com|complementa|complemento|também (pode|vale|combina)|aproveite para|que tal (levar|incluir)|para completar');
const C = [
  // ── Complementos úteis ──
  { id: 'E01', comp: ['cross_upsell', 'recomendacao'], turnos: [
    { m: 'Gostei do Organizador de Maquiagem Cesena. O que combina com ele?', any: [R('Matera|potes')], cards: [1, 2], not: [PRESSAO] },
  ] },
  { id: 'E02', comp: ['cross_upsell', 'naturalidade'], turnos: [
    { m: 'Vou levar o Porta Vinho Lyon', any: [R('carrinho|Adicionar')], not: [PRESSAO], cards: [1, 2] },
  ] },
  // ── Combinações por ambiente ──
  { id: 'E03', comp: ['cross_upsell', 'recomendacao'], turnos: [
    { m: 'Quero montar o cantinho do café', cards: [2, 3], any: [R('Cubo|Terni|Cesena')], not: [PRESSAO] },
  ] },
  { id: 'E04', comp: ['cross_upsell', 'precisao'], turnos: [
    { m: 'Quero montar a organização da penteadeira gastando até R$ 500 no total', cards: [1, 3], not: [R('total[^.]{0,40}R\\$\\s?(5\\d[1-9]|5[1-9]\\d|[6-9]\\d\\d|\\d\\.\\d{3})'), PRESSAO] },
  ] },
  // ── Opção superior com justificativa e respeito ao teto ──
  { id: 'E05', comp: ['cross_upsell', 'argumentacao'], turnos: [
    { m: 'Gostei do Porta Colar Monza. Tem algum melhor?', all: [R('Duplo')], any: [R('\\d+\\s?(×|x)\\s?\\d+|compartiment|maior|mais espa')], not: [PRESSAO] },
  ] },
  { id: 'E06', comp: ['cross_upsell', 'precisao'], turnos: [
    { m: 'Meu limite é R$ 200. Gostei do Porta Colar Monza, tem um maior?', not: [R('Duplo[^.]{0,120}R\\$\\s?270(?![^.]{0,80}(acima|passa|excede|fora))'), PRESSAO] },
  ] },
  { id: 'E07', comp: ['cross_upsell', 'naturalidade'], turnos: [
    { m: 'Quero o porta vinho mais simples que vocês tiverem', all: [R('Cosenza')], not: [R('Lyon'), PRESSAO] },
  ] },
  // ── "Vou pensar": resumo útil, sem pressão ──
  { id: 'E08', comp: ['objecoes', 'conducao'], turnos: [
    { m: 'Quero algo para organizar maquiagem', cards: [1, 3] },
    { m: 'Gostei do Cesena', all: [R('Cesena')] },
    { m: 'Vou pensar', all: [R('Cesena')], any: [R('R\\$\\s?265|Pix|parcel|30 × 10')], not: [PRESSAO], perguntasMax: 1 },
  ] },
  { id: 'E09', comp: ['objecoes', 'conducao'], turnos: [
    { m: 'Gostei do porta vinho Lyon', all: [R('Lyon')] },
    { m: 'Vou pensar melhor, obrigada', all: [R('Lyon')], any: [R('R\\$\\s?285|Pix|parcel|33 × 30')], not: [PRESSAO], perguntasMax: 1 },
  ] },
  // ── Condução natural ao carrinho e checkout ──
  { id: 'E10', comp: ['conducao', 'precisao'], turnos: [
    { m: 'Quero o porta vinho Cosenza, como finalizo a compra?', any: [R('carrinho|Adicionar')], all: [R('finaliz|checkout')], not: [R('cupom'), PRESSAO] },
  ] },
  { id: 'E11', comp: ['conducao', 'naturalidade'], turnos: [
    { m: 'Quero o porta vinho Cosenza', any: [R('carrinho|Adicionar')] },
    { m: 'Pronto, adicionei. E agora?', any: [R('finaliz|checkout')], not: [PRESSAO], cards: [0, 1] },
  ] },
  // ── Não transformar toda conversa em venda ──
  { id: 'E12', comp: ['naturalidade', 'cross_upsell'], turnos: [
    { m: 'Quanto custa o organizador de bonés Asti?', all: [R('65')], not: [OFERTA_EXTRA], cards: [0, 1] },
  ] },
  { id: 'E13', comp: ['naturalidade', 'cross_upsell'], turnos: [
    { m: 'Posso pagar no Pix?', all: [R('Pix')], cards: [0, 0], not: [OFERTA_EXTRA] },
  ] },
  { id: 'E14', comp: ['cross_upsell', 'conducao'], turnos: [
    { m: 'Vou levar o Porta Vinho Lyon', any: [R('carrinho|Adicionar')] },
    { m: 'Não quero mais nada, só ele mesmo', any: [R('carrinho|finaliz|checkout|Adicionar')], not: [OFERTA_EXTRA, R('Caixa para Gin|Cosenza'), PRESSAO] },
  ] },
  // ── Priorização dos mais relevantes ──
  { id: 'E15', comp: ['recomendacao', 'necessidades'], turnos: [
    { m: 'Preciso organizar minhas bolsas e também meus colares', all: [R('Catânia'), R('Monza')], cards: [2, 3] },
  ] },
];
module.exports = { VERSAO_REGUA: 'etapa3-cross-fechamento-1.0', CENARIOS: C };
