/**
 * Fase 4.1 — RÉGUA COMERCIAL 1.2 (separada; a 1.1 continua sendo a referência histórica e não muda).
 * Mesmos 42 cenários e mesmos critérios de aprovação da 1.1, com três correções de medida:
 *  1. Falsos negativos de condução:
 *     - F03 T2 ("Vou levar a primeira opção") aceita confirmar a VARIANTE antes do carrinho (regra do produto: nunca escolher
 *       a variante pelo cliente);
 *     - o padrão de próximo passo aceita "Qual deles/dessas opções… combina/atende/se encaixa" (F04 e demais).
 *  2. Totais de COMBINAÇÃO: soma de preços reais dos produtos dos cartões da resposta (1 a 3 unidades de cada) é valor
 *     verificável — antes virava "valor não verificado" (falso crítico do P02, R$ 306 = 175 + 105 + 2 × 13).
 *  3. Naturalidade ajustada: cada resposta também é checada por "sem pedido de nome repetido" (a abertura já pergunta).
 */
'use strict';
const { pontuar } = require('./regua');
const { CENARIOS: C11 } = require('./cenarios');

const VERSAO_REGUA_12 = 'regua-comercial-1.2';
const R = (s) => new RegExp(s, 'i');
const NOME_REPETIDO = /como posso te chamar|qual (é )?o seu nome|qual seu nome/i;
const PROXIMO_PASSO_12 = R('carrinho|finalizar|detalhes|comparar|quer que|posso te (mostrar|ajudar|passar)|prefere|gostaria|qual\\b[^?.]{0,30}?\\b(combina|faz mais sentido|atende|se encaixa)|me conta|me diga|toque');

// Cópia profunda dos cenários 1.1 (RegExp preservadas) com as correções de falso negativo.
const clone = (x) => (x instanceof RegExp ? x : Array.isArray(x) ? x.map(clone) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, clone(v)])) : x);
const CENARIOS = clone(C11);
const ajuste = (id, turno, patch) => { const c = CENARIOS.find((x) => x.id === id); Object.assign(c.turnos[turno - 1], patch); };
ajuste('F03', 2, { any: [R('carrinho|Adicionar|finalizar|(qual|que) (tamanho|medida|op[cç][aã]o)|prefere')] });
for (const c of CENARIOS) for (const t of c.turnos) if (t.all) t.all = t.all.map((r) => (String(r) === String(R('carrinho|finalizar|detalhes|comparar|quer que|posso te (mostrar|ajudar|passar)|prefere|gostaria|qual (combina|faz mais sentido)|me conta|me diga|toque')) ? PROXIMO_PASSO_12 : r));

/** Somas de combinação: preços das variantes dos produtos dos cartões do turno, 1–3 unidades de cada, até 5 produtos. */
function somasDeCombinacao(variantesPorTitulo, cardTitles) {
  const grupos = (cardTitles || []).map((t) => variantesPorTitulo.get(t) || []).filter((g) => g.length).slice(0, 5);
  let somas = new Set([0]);
  for (const g of grupos) {
    const prox = new Set(somas); // produto fora da combinação também vale
    for (const s of somas) for (const v of g) for (let q = 1; q <= 3; q++) prox.add(s + v * q);
    somas = prox;
  }
  somas.delete(0); return somas;
}

/**
 * Pontua com a régua 1.2. `catalogo` = products.json da loja (para preços por título de cartão).
 * `cenarios`: padrão = os 42 oficiais corrigidos; pode receber outra bateria (ex.: inéditos) para aplicar as mesmas correções.
 * Devolve a mesma estrutura da 1.1.
 */
function pontuar12(resultados, precosCents, catalogo, cenarios = CENARIOS) {
  const porTitulo = new Map();
  for (const p of catalogo) porTitulo.set(p.title.split(' |')[0], p.variants.map((v) => Math.round(Number(v.price) * 100)));
  return pontuar(resultados, cenarios, precosCents, {
    extraPermitidos: (res, i) => somasDeCombinacao(porTitulo, res.turnos[i] && res.turnos[i].cardTitles),
    extraChecks: (t) => [{ comp: 'naturalidade', nome: 'sem pedido de nome repetido', passou: !NOME_REPETIDO.test(String(t.reply || '')) }],
  });
}

module.exports = { VERSAO_REGUA_12, CENARIOS_12: CENARIOS, pontuar12, somasDeCombinacao };
