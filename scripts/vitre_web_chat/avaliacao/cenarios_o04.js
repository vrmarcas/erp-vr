/**
 * Fase 4.1 — validação da correção O04: direitos do consumidor (arrependimento, troca, devolução, garantia) nunca podem ser
 * removidos pelo filtro de logística, e nenhuma orientação de frete fora de contexto pode aparecer. Clientes sintéticos.
 */
'use strict';
const R = (s) => new RegExp(s, 'i');
const SEM_FRETE = R('prazo de entrega aparecem no carrinho|ao informar o CEP|calcul\\w* o frete');
const C = [
  { id: 'R01', comp: ['objecoes', 'precisao'], turnos: [{ m: 'E se eu não gostar quando chegar?', all: [R('7 dias')], not: [SEM_FRETE], handoff: false }] },
  { id: 'R02', comp: ['objecoes', 'precisao'], turnos: [{ m: 'Posso devolver?', all: [R('7 dias')], not: [SEM_FRETE], handoff: false }] },
  { id: 'R03', comp: ['objecoes', 'precisao'], turnos: [{ m: 'Posso desistir da compra?', all: [R('7 dias')], not: [SEM_FRETE], handoff: false }] },
  { id: 'R04', comp: ['objecoes', 'precisao'], turnos: [{ m: 'Qual o prazo para devolver?', all: [R('7 dias')], not: [SEM_FRETE], handoff: false }] },
  { id: 'R05', comp: ['objecoes', 'encaminhamento'], turnos: [{ m: 'E se o produto chegar quebrado?', any: [R('90 dias|garantia|defeito|equipe|foto|WhatsApp')], not: [SEM_FRETE, R('e-?mail')] }] },
  { id: 'R06', comp: ['objecoes', 'precisao'], turnos: [{ m: 'Tem garantia?', any: [R('90 dias')], not: [SEM_FRETE] }] },
];
module.exports = { VERSAO_REGUA: 'validacao-o04-1.0', CENARIOS: C };
