#!/usr/bin/env node
/**
 * verificar_skus_vitre.js — Fase 5 (saneamento de SKUs). SOMENTE LEITURA (catálogo público da loja).
 * Confere se as 4 correções comprovadas foram aplicadas na Shopify. Não altera nada.
 * Uso: node scripts/vitre_web_chat/verificar_skus_vitre.js
 */
'use strict';
const CORRECOES = [
  { produto: /Mesa Lateral em Acr[ií]lico Rennes/i, variante: /45X40X45/i, antes: 'MRL003', depois: 'MLR003' },
  { produto: /Mesa Lateral em Acr[ií]lico Rennes/i, variante: /50X40X55/i, antes: 'MRL001', depois: 'MLRE001' },
  { produto: /Mesa Lateral em Acr[ií]lico Aprilia/i, variante: null, antes: 'MLA0001', depois: 'MLA001' },
  { produto: /Porta C[aá]psulas em Acr[ií]lico Cubo/i, variante: null, antes: 'CPC001', depois: 'CPCAP001' },
];
(async () => {
  const vs = [];
  for (let p = 1; p <= 10; p++) {
    const j = await (await fetch(`https://vitredecor.com/products.json?limit=250&page=${p}`, { headers: { 'User-Agent': 'Mozilla/5.0' } })).json();
    if (!j.products || !j.products.length) break;
    for (const x of j.products) for (const v of x.variants) vs.push({ produto: x.title, variante: v.title, sku: (v.sku || '').trim().toUpperCase(), id: v.id });
  }
  let pend = 0;
  for (const c of CORRECOES) {
    const v = vs.find((x) => c.produto.test(x.produto) && (!c.variante || c.variante.test(x.variante)));
    const estado = !v ? 'NÃO ENCONTRADA' : v.sku === c.depois ? 'CORRIGIDO' : v.sku === c.antes ? 'PENDENTE' : `INESPERADO (${v.sku})`;
    if (estado !== 'CORRIGIDO') pend++;
    console.log(`${estado.padEnd(14)} ${c.antes} → ${c.depois}  (${v ? v.produto.split(' | ')[0] + ' · ' + v.variante + ' · variante ' + v.id : '—'})`);
  }
  console.log(pend ? `\n${pend} correção(ões) pendente(s).` : '\n✔ As 4 correções estão aplicadas na loja.');
})();
