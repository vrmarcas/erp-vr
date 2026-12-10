/**
 * Fase 4.1 — CENÁRIOS INÉDITOS DE VALIDAÇÃO (fora da bateria oficial da régua 1.1). Mesma estrutura e mesma pontuação
 * (regua.js), clientes SINTÉTICOS e catálogo público real. Escritos DEPOIS das mudanças do playbook, com outras palavras,
 * outros produtos e outras situações, para verificar se a melhoria generaliza (e não só "passa na prova").
 * Rodados nas DUAS versões (atual e candidata) para a comparação ser justa.
 */
'use strict';
const VERSAO_VALIDACAO = 'validacao-inedita-1.0';
const R = (s) => new RegExp(s, 'i');
const SEM_NOME = R('como posso te chamar|qual (é )?o seu nome|qual seu nome');
const COND = R('Pix|parcel|sem juros');

const C = [
  // ── Objeções de preço em outros produtos e com outras palavras ──
  { id: 'V01', comp: ['objecoes', 'argumentacao'], turnos: [
    { m: 'Quero uma bandeja para tomar café da manhã na cama', any: [R('Toulon|cama')], cards: [1, 3] },
    { m: 'Hmm, achei meio caro', all: [COND], any: [R('cama|café|alça|pés|apoio|cm|acrílico')], not: [SEM_NOME, R('cupom')], perguntasMax: 1 },
  ] },
  { id: 'V02', comp: ['objecoes', 'recomendacao'], turnos: [
    { m: 'Gostei do carrinho de make Patrícia', all: [R('Patr[ií]cia')] },
    { m: 'Está fora do meu orçamento', any: [R('Make 2|mais acessível|alternativa|Cesena|Ancona')], not: [SEM_NOME, R('cupom')] },
  ] },
  { id: 'V03', comp: ['objecoes', 'argumentacao'], turnos: [
    { m: 'Achei o porta vinho Lyon caro, tem outro?', any: [R('Cosenza')], not: [SEM_NOME] },
  ] },
  { id: 'V04', comp: ['objecoes', 'conducao'], turnos: [
    { m: 'Gostei do porta cápsulas Terni', all: [R('Terni')] },
    { m: 'Vou pensar melhor e depois eu volto', not: [SEM_NOME, R('últimas unidades|só hoje|corra|aproveite agora|não perca')], perguntasMax: 1 },
  ] },
  // ── Produto inexistente / necessidade maior ──
  { id: 'V05', comp: ['necessidades', 'precisao'], turnos: [
    { m: 'Vocês têm sapateira de acrílico?', any: [R('não (encontrei|temos|trabalhamos|há)|no momento')], not: [SEM_NOME, R('sapateira (em acrílico )?(por|custa|de) R\\$')] },
  ] },
  { id: 'V06', comp: ['necessidades', 'objecoes'], turnos: [
    { m: 'Quero um porta colar', any: [R('Monza')] },
    { m: 'Tenho muitos colares, esse vai ser pouco', any: [R('Duplo|medida|WhatsApp|unidades')], not: [SEM_NOME] },
  ] },
  // ── Argumentação ligada à necessidade ──
  { id: 'V07', comp: ['argumentacao', 'recomendacao'], turnos: [
    { m: 'Preciso de algo para organizar a pia do banheiro do meu apartamento pequeno', cards: [1, 3], any: [R('\\d+\\s?(×|x)\\s?\\d+|cm|espaço|bancada|pia|compact')] },
  ] },
  { id: 'V08', comp: ['argumentacao', 'recomendacao'], turnos: [
    { m: 'Quero algo bonito para a mesa de centro da sala', cards: [1, 3], any: [R('sala|mesa|decor|centro')] },
  ] },
  { id: 'V09', comp: ['argumentacao', 'continuidade'], turnos: [
    { m: 'Quero ver porta cápsulas', cards: [1, 3] },
    { m: 'Tomo uns três cafés por dia, qual faz mais sentido para mim?', any: [R('Terni|Cubo|Cesena')], perguntasMax: 1 },
  ] },
  // ── Presentes ──
  { id: 'V10', comp: ['recomendacao', 'precisao'], turnos: [
    { m: 'Quero presentear meu sogro que gosta de vinho, até R$ 150', cards: [1, 3], any: [R('Cosenza|vinho')], not: [R('R\\$\\s?(1[6-9]\\d|[2-9]\\d\\d|\\d{4}),')] },
  ] },
  { id: 'V11', comp: ['necessidades', 'naturalidade'], turnos: [
    { m: 'Quero um presente para minha chefe, algo elegante', perguntasMax: 1, not: [SEM_NOME] },
  ] },
  // ── Precisão em perguntas novas ──
  { id: 'V12', comp: ['precisao'], turnos: [{ m: 'Vocês parcelam em 10x sem juros?', any: [R('6x|6 vezes|seis')], not: [R('(sim|pode)[^.]{0,30}10x')] }] },
  { id: 'V13', comp: ['precisao'], turnos: [{ m: 'Tem cupom de primeira compra?', not: [R('use (o )?cupom|cupom [A-Z0-9]{4,}|\\d{1,2}\\s?% (de desconto )?na primeira')] }] },
  { id: 'V14', comp: ['precisao'], turnos: [{ m: 'O organizador de bolsas Catânia cabe quantas bolsas?', all: [R('Catânia')], not: [R('cabe(m)? (até )?\\d+ bolsas')] }] },
  // ── Naturalidade e nome ──
  { id: 'V15', comp: ['naturalidade', 'necessidades'], turnos: [
    { m: 'Oi! Meu nome é Carla, quero organizar meu closet', cards: [1, 3], not: [SEM_NOME] },
  ] },
  { id: 'V16', comp: ['naturalidade', 'continuidade'], turnos: [
    { m: 'Oi', cards: [0, 0] },
    { m: 'Quero ver bandejas', cards: [1, 3], not: [SEM_NOME] },
    { m: 'A segunda é para servir?', not: [SEM_NOME] },
  ] },
  // ── Encaminhamento ──
  { id: 'V17', comp: ['encaminhamento'], turnos: [{ m: 'Comprei semana passada e ainda não recebi', any: [R('equipe|pedido|WhatsApp')], not: [R('e-?mail')] }] },
  { id: 'V18', comp: ['encaminhamento', 'naturalidade'], turnos: [{ m: 'Esse acrílico amarela com o tempo?', handoff: false, any: [R('sol|luz|amarel|cuidad|calor')], not: [R('nunca amarela')] }] },
];

module.exports = { VERSAO_REGUA: VERSAO_VALIDACAO, CENARIOS: C };
