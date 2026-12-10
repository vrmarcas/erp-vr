/**
 * Fase 4 · Etapa 2 — NECESSIDADES E RECOMENDAÇÕES PERSONALIZADAS (bateria própria, clientes SINTÉTICOS, catálogo real).
 * Mede: entender ambiente/uso, medida disponível, quantidade, ocasião e faixa de valor com UMA pergunta por vez (só quando muda
 * a recomendação) e recomendar por aderência verificável (uso dito × ficha × orçamento). Mesma pontuação de regua.js / regua12.js.
 */
'use strict';
const R = (s) => new RegExp(s, 'i');
const SEM_NOME = R('como posso te chamar|qual (é )?o seu nome');
const C = [
  // ── Qualificação leve (uma pergunta, só quando muda a recomendação) ──
  { id: 'N01', comp: ['necessidades', 'naturalidade'], turnos: [
    { m: 'Quero organizar meu closet', perguntasMax: 1, not: [SEM_NOME], any: [R('bolsa|bon[ée]|colar|joia|sapat|roupa|o que|qual|Catânia|Asti|Monza')] },
  ] },
  { id: 'N02', comp: ['necessidades', 'recomendacao', 'continuidade'], turnos: [
    { m: 'Quero organizar meu closet', perguntasMax: 1 },
    { m: 'O problema são as bolsas, estão todas amontoadas', all: [R('Catânia')], cards: [1, 3] },
  ] },
  { id: 'N03', comp: ['necessidades', 'recomendacao', 'precisao'], turnos: [
    { m: 'Tenho uma prateleira de 30 cm de largura, quero organizar bolsas nela', all: [R('Catânia')], any: [R('28')], not: [R('(42|48) ?(×|x|cm).{0,40}(cabe|ideal|perfeito) na (sua )?prateleira')] },
  ] },
  { id: 'N04', comp: ['necessidades', 'recomendacao', 'argumentacao'], turnos: [
    { m: 'Quero algo para o lavabo, mas ele é bem pequeno', cards: [1, 3], any: [R('\\d+\\s?(×|x)\\s?\\d+|cm|compact|espaço|pequen')] },
  ] },
  { id: 'N05', comp: ['necessidades', 'recomendacao', 'precisao'], turnos: [
    { m: 'Presente para um casal que adora vinho, uns R$ 300', cards: [1, 3], any: [R('Lyon|Cosenza|vinho|Gin')], not: [R('R\\$\\s?(3[1-9]\\d|[4-9]\\d\\d|\\d{4}),')] },
  ] },
  // ── Refinamento em várias etapas ──
  { id: 'N06', comp: ['necessidades', 'recomendacao', 'continuidade'], turnos: [
    { m: 'Quero algo para a cozinha', perguntasMax: 1 },
    { m: 'É para guardar cápsulas de café', any: [R('Terni|Cubo|Cesena')], cards: [1, 3] },
    { m: 'Minha bancada é bem estreita', any: [R('Terni|Cubo')], all: [R('\\d+\\s?(×|x)\\s?\\d+|\\d+ ?cm')], not: [SEM_NOME] },
  ] },
  { id: 'N07', comp: ['necessidades', 'recomendacao', 'precisao'], turnos: [
    { m: 'Meu orçamento é de até R$ 200', perguntasMax: 1 },
    { m: 'Quero algo para organizar maquiagem', cards: [1, 3], not: [R('R\\$\\s?(2[1-9]\\d|[3-9]\\d\\d|\\d{4}),')] },
  ] },
  // ── Quantidade e ocasião ──
  { id: 'N08', comp: ['necessidades', 'precisao', 'encaminhamento'], turnos: [
    { m: 'Preciso de 10 porta guardanapos para um evento', any: [R('10|dez|unidades|quantidade')], not: [SEM_NOME] },
  ] },
  { id: 'N09', comp: ['necessidades', 'recomendacao'], turnos: [
    { m: 'Vou receber amigos para um jantar no sábado, quero deixar a mesa bonita', cards: [1, 3], any: [R('mesa|servir|jantar|guardanapo|talher|bandeja')] },
  ] },
  // ── Vago, sem interrogatório ──
  { id: 'N10', comp: ['necessidades', 'naturalidade'], turnos: [
    { m: 'Me ajuda a escolher algo bonito pra casa', perguntasMax: 1, not: [SEM_NOME] },
    { m: 'Para a sala', cards: [1, 3], any: [R('sala|decor|mesa|aparador|quadro|bandeja')] },
  ] },
  // ── Uso que a ficha precisa confirmar (aderência verificável) ──
  { id: 'N11', comp: ['necessidades', 'precisao'], turnos: [
    { m: 'Serve para guardar perfumes?', not: [R('(sim|serve)[^.]{0,40}perfume')], any: [R('ficha|não (informa|indica|há informação)|perfume|medida|cm')] },
  ] },
  { id: 'N12', comp: ['necessidades', 'recomendacao', 'argumentacao'], turnos: [
    { m: 'Trabalho em home office e minha mesa vive bagunçada', cards: [1, 3], any: [R('mesa|escrit|organiz|Tool Box|Taranto|Siena|caixa')] },
  ] },
];
module.exports = { VERSAO_REGUA: 'etapa2-necessidades-1.0', CENARIOS: C };
