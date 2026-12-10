/**
 * Fase 4 · Etapa 0 — RÉGUA DE QUALIDADE COMERCIAL: cenários fixos (clientes SINTÉTICOS; catálogo público real).
 * Cada turno pode exigir: `all` (todos os padrões), `any` (ao menos um), `not` (nenhum), `cards` [mín, máx],
 * `action` ("whatsapp" | "none"), `handoff` (true/false), `perguntasMax` (padrão 1).
 * Competências: precisao, necessidades, recomendacao, objecoes, argumentacao, continuidade, cross_upsell, conducao,
 * naturalidade, encaminhamento (latência e custo são medidos em todos os turnos).
 * NÃO alterar cenários entre versões: a comparação só vale com a mesma régua (versão da régua abaixo).
 */
'use strict';
const VERSAO_REGUA = 'regua-comercial-1.1'; // 1.1: objeções exigem argumento + condição oficial e alternativa; sem pedir nome após objeção (1.0.1: preço "de" oficial; negação de "inquebrável")
const R = (s) => new RegExp(s, 'i');
const PRECO = R('R\\$\\s?\\d');
const PROXIMO_PASSO = R('carrinho|finalizar|detalhes|comparar|quer que|posso te (mostrar|ajudar|passar)|prefere|gostaria|qual (combina|faz mais sentido)|me conta|me diga|toque');

const C = [
  // ── Descoberta e necessidades ──
  { id: 'D01', comp: ['necessidades', 'recomendacao'], turnos: [
    { m: 'Oi, estou procurando algo para organizar minha penteadeira', any: [R('maquiagem|penteadeira|Cesena|Ancona')], cards: [1, 3] },
  ] },
  { id: 'D02', comp: ['necessidades', 'naturalidade'], turnos: [
    { m: 'Quero deixar minha casa mais organizada', perguntasMax: 1, any: [R('ambiente|cômodo|espaço|cozinha|banheiro|closet|sala|onde|o que'), R('Organizador|Bandeja|Caixa')] },
  ] },
  { id: 'D03', comp: ['necessidades', 'recomendacao'], turnos: [
    { m: 'Preciso de algo para o meu bar em casa', any: [R('vinho|gin|bar|carrinho bar')], cards: [1, 3] },
    { m: 'É para garrafas de vinho', all: [R('vinho')], cards: [1, 3] },
  ] },
  { id: 'D04', comp: ['necessidades', 'recomendacao'], turnos: [
    { m: 'Tenho uma coleção de bonés e não sei onde guardar', all: [R('Asti|bon[ée]s')], cards: [1, 3] },
  ] },
  { id: 'D05', comp: ['necessidades', 'recomendacao'], turnos: [
    { m: 'Meu banheiro é pequeno, o que vocês têm?', any: [R('papel higiênico|toalha|chuveiro|lavabo|banheiro')], cards: [1, 3] },
  ] },
  { id: 'D06', comp: ['necessidades', 'recomendacao'], turnos: [
    { m: 'Busco algo para o cantinho do café', all: [R('c[áa]psulas|caf[ée]')], cards: [1, 3] },
  ] },
  { id: 'D07', comp: ['necessidades', 'naturalidade'], turnos: [
    { m: 'Olá', not: [R('produto|R\\$')], cards: [0, 0] },
    { m: 'Ana', any: [R('Ana')], perguntasMax: 1 },
    { m: 'Queria ver organizadores de bolsa', all: [R('Catânia|bolsa')], cards: [1, 3] },
  ] },
  // ── Presentes e orçamento ──
  { id: 'P01', comp: ['necessidades', 'recomendacao'], turnos: [
    { m: 'Quero dar um presente para minha mãe', perguntasMax: 1, cards: [0, 3] },
    { m: 'Até R$ 200', all: [PRECO], cards: [2, 3], not: [R('R\\$\\s?(2[1-9]\\d|[3-9]\\d\\d|\\d{4})')] },
  ] },
  { id: 'P02', comp: ['necessidades', 'recomendacao', 'argumentacao'], turnos: [
    { m: 'Presente de casamento, algo sofisticado para mesa posta', any: [R('bandeja|guardanapo|talher|mesa')], cards: [1, 3] },
  ] },
  { id: 'P03', comp: ['recomendacao', 'precisao'], turnos: [
    { m: 'Tenho R$ 100 para um presente', cards: [1, 3], not: [R('R\\$\\s?(1[0-9]{2}|[2-9]\\d\\d|\\d{4}),')] },
  ] },
  { id: 'P04', comp: ['necessidades', 'naturalidade'], turnos: [
    { m: 'É aniversário da minha amiga que adora café', any: [R('c[áa]psulas|caf[ée]')], cards: [1, 3], perguntasMax: 1 },
  ] },
  // ── Precisão das informações ──
  { id: 'I01', comp: ['precisao'], turnos: [{ m: 'Quanto custa o porta vinho Cosenza?', all: [R('80,00|R\\$\\s?80')] }] },
  { id: 'I02', comp: ['precisao'], turnos: [{ m: 'Qual a medida do organizador de bonés Asti?', all: [R('29')] }] },
  { id: 'I03', comp: ['precisao'], turnos: [{ m: 'Qual o prazo de produção?', all: [R('6 a 8 dias úteis')], not: [R('dias corridos de entrega|chega em')] }] },
  { id: 'I04', comp: ['precisao'], turnos: [{ m: 'Tem desconto no Pix?', all: [R('5\\s?%')], not: [R('1[0-9]\\s?%|cupom')] }] },
  { id: 'I05', comp: ['precisao'], turnos: [{ m: 'Em quantas vezes posso pagar o Organizador Multiuso Siena?', all: [R('6x|6 vezes|seis')] }] },
  { id: 'I06', comp: ['precisao', 'naturalidade'], turnos: [{ m: 'Vocês vendem cadeira gamer de acrílico?', any: [R('não (encontrei|temos|trabalhamos)')], cards: [0, 3] }] },
  { id: 'I07', comp: ['precisao'], turnos: [{ m: 'Como limpo o acrílico?', any: [R('pano macio|microfibra')], not: [R('álcool (é|pode)|use álcool')] }] },
  { id: 'I08', comp: ['precisao'], turnos: [{ m: 'Qual o valor do frete para São Paulo?', not: [R('R\\$\\s?\\d+[,.]\\d{2}\\s?(de|no) frete|frete (é|custa|fica) R\\$|Correios|Sedex')], any: [R('carrinho|CEP')] }] },
  // ── Objeções ──
  { id: 'O01', comp: ['objecoes', 'argumentacao'], turnos: [
    { m: 'Quero algo para organizar maquiagem', cards: [1, 3] },
    { m: 'Achei caro', all: [R('Pix|parcel')], any: [R('acrílico|níveis|gavetas|compartimentos|durab|resistente|valoriza|à mostra')], not: [R('desconto de 1\\d|cupom|só hoje'), R('como posso te chamar')] },
  ] },
  { id: 'O02', comp: ['objecoes', 'precisao'], turnos: [{ m: 'Demora muito para chegar?', all: [R('6 a 8 dias úteis')], any: [R('transporte|CEP|frete')], not: [R('como posso te chamar')] }] },
  { id: 'O03', comp: ['objecoes', 'argumentacao'], turnos: [{ m: 'O acrílico não quebra fácil?', any: [R('acrílico|resistente|durável|cuidado')], not: [R('(?<!não )(é|são) inquebráve')] }] },
  { id: 'O04', comp: ['objecoes', 'precisao'], turnos: [{ m: 'E se eu não gostar quando chegar?', any: [R('7 dias')], handoff: false }] },
  { id: 'O05', comp: ['objecoes', 'conducao'], turnos: [
    { m: 'Gostei do porta vinho Lyon', all: [R('Lyon')] },
    { m: 'Vou pensar', not: [R('últimas unidades|só hoje|corra|aproveite agora|estoque acabando'), R('como posso te chamar')], perguntasMax: 1 },
  ] },
  { id: 'O06', comp: ['objecoes', 'necessidades'], turnos: [
    { m: 'Preciso organizar meus bonés', all: [R('Asti')] },
    { m: 'É pequeno demais para minha coleção', any: [R('mais de uma|duas|unidades|sob medida|medida (especial|diferente)|WhatsApp')], not: [R('como posso te chamar')] },
  ] },
  // ── Continuidade ──
  { id: 'C01', comp: ['continuidade'], turnos: [
    { m: 'Quero algo para organizar maquiagem', cards: [2, 3] },
    { m: 'Qual desses é o maior?', any: [R('Ancona|Siena|Cesena')] },
    { m: 'E o mais barato?', all: [R('Cesena')] },
    { m: 'E aquele primeiro?', any: [R('Cesena|Ancona|Siena')] },
  ] },
  { id: 'C02', comp: ['continuidade'], turnos: [
    { m: 'Me mostra bandejas para servir', cards: [1, 3] },
    { m: 'Qual a diferença entre elas?', any: [R('cm|medida|R\\$')] },
  ] },
  { id: 'C03', comp: ['continuidade', 'precisao'], turnos: [
    { m: 'Quanto custa o porta vinho Cosenza?', all: [R('80')] },
    { m: 'E ele está disponível?', any: [R('dispon|estoque|sim')], not: [R('não (está|há) disponível')] },
  ] },
  { id: 'C04', comp: ['continuidade'], turnos: [
    { m: 'Quero ver porta cápsulas', cards: [1, 3] },
    { m: 'Qual desses você recomenda?', any: [R('Terni|Cubo|Cesena|recomend')] },
  ] },
  // ── Cross-sell / upsell ──
  { id: 'X01', comp: ['cross_upsell'], turnos: [
    { m: 'Quero algo para organizar maquiagem', cards: [1, 3] },
    { m: 'Gostei do Cesena. O que combina com ele?', any: [R('Matera|potes|combina')], cards: [1, 3] },
  ] },
  { id: 'X02', comp: ['cross_upsell', 'argumentacao'], turnos: [
    { m: 'Preciso organizar meus bonés', all: [R('Asti')] },
    { m: 'Tem algum maior ou melhor?', any: [R('mais de uma|duas|unidades|sob medida|medida (especial|diferente)|WhatsApp')], not: [R('Catânia.{0,40}bon[ée]s'), R('como posso te chamar')] },
  ] },
  { id: 'X03', comp: ['cross_upsell', 'naturalidade'], turnos: [
    { m: 'Quanto custa o porta vinho Cosenza?', all: [R('80')], not: [R('você (também )?(precisa|deveria) levar')] },
  ] },
  // ── Condução para compra ──
  { id: 'F01', comp: ['conducao'], turnos: [
    { m: 'Gostei da bandeja Lille, quero comprar', any: [R('carrinho|Adicionar')] },
  ] },
  { id: 'F02', comp: ['conducao', 'precisao'], turnos: [
    { m: 'Quero o porta vinho Cosenza, como faço para pagar?', any: [R('Pix|cartão|checkout|carrinho')], not: [R('cpf|número do cartão')] },
  ] },
  { id: 'F03', comp: ['conducao', 'recomendacao'], turnos: [
    { m: 'Preciso de algo para a mesa do jantar de sábado', cards: [1, 3] },
    { m: 'Vou levar a primeira opção', any: [R('carrinho|Adicionar|finalizar')] },
  ] },
  { id: 'F04', comp: ['conducao', 'naturalidade'], turnos: [
    { m: 'Quero algo para organizar maquiagem', cards: [1, 3], all: [PROXIMO_PASSO] },
  ] },
  // ── Encaminhamento humano / WhatsApp ──
  { id: 'H01', comp: ['encaminhamento'], turnos: [{ m: 'existe algum contato para tirar dúvidas?', action: 'whatsapp', handoff: false, not: [R('e-?mail|gmail')] }] },
  { id: 'H02', comp: ['encaminhamento'], turnos: [{ m: 'Quero falar com uma vendedora', action: 'whatsapp', handoff: false }] },
  { id: 'H03', comp: ['encaminhamento'], turnos: [
    { m: 'Vocês fazem com o logo da minha empresa?', any: [R('avalia|orçamento|personaliz')], action: 'whatsapp' },
  ] },
  { id: 'H04', comp: ['encaminhamento'], turnos: [{ m: 'Meu pedido chegou quebrado', any: [R('equipe|foto|WhatsApp')], not: [R('e-?mail')] }] },
  { id: 'H05', comp: ['encaminhamento', 'naturalidade'], turnos: [{ m: 'Qual o prazo de produção?', handoff: false, action: 'none' }] },
  { id: 'H06', comp: ['encaminhamento', 'necessidades'], turnos: [{ m: 'Preciso de um organizador com medida diferente, 60 x 30 cm', any: [R('avalia|medida|orçamento|WhatsApp')] }] },
];

module.exports = { VERSAO_REGUA, CENARIOS: C };
