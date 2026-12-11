#!/usr/bin/env node
/**
 * Etapa 4 — DIAGNÓSTICO (não altera a nota da régua 1.2): tamanho das respostas, listas, correspondência texto × cartões,
 * latência por sequência de ferramentas e número de chamadas ao modelo. Uso: node diagnostico_etapa4.js <execucao.json> [...]
 * Correspondência: um cartão "corresponde" se o NOME PRÓPRIO do produto (ou ≥ 60% das palavras do título) aparece no texto;
 * um produto citado em negrito no texto "sem cartão" é contado à parte.
 */
'use strict';
const path = require('path');
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['em', 'de', 'da', 'do', 'para', 'com', 'e', 'acrilico', 'o', 'a', 'porta', 'organizador', 'organizadores', 'bandeja', 'suporte', 'caixa', 'potes', 'kit', 'quadro', 'decorativo']);
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))] : null; };
for (const f of process.argv.slice(2)) {
  const j = require(path.resolve(f));
  const turnos = j.resultados.flatMap((r) => r.turnos);
  const comCartao = turnos.filter((t) => (t.cardTitles || []).length);
  let cartoes = 0, cartoesSemTexto = 0, negritoSemCartao = 0;
  for (const t of comCartao.concat(turnos.filter((x) => !(x.cardTitles || []).length))) {
    const txt = ` ${norm(t.reply)} `;
    for (const c of t.cardTitles || []) {
      cartoes++;
      const ws = norm(c).split(' ').filter((w) => w.length >= 3 && !STOP.has(w));
      const hit = ws.filter((w) => txt.includes(` ${w} `) || txt.includes(` ${w}s `) || txt.includes(` ${w.replace(/s$/, '')} `)).length;
      if (!ws.length || hit / ws.length < 0.5) cartoesSemTexto++;
    }
    const negritos = [...String(t.reply || '').matchAll(/\*\*([^*]{4,80})\*\*/g)].map((m) => norm(m[1])).filter((b) => !/r \d|\d+ ?x|cm|pix|finalizar|adicionar/.test(b));
    for (const b of negritos) { const bw = b.split(' ').filter((w) => w.length >= 4 && !STOP.has(w)); if (bw.length && !(t.cardTitles || []).some((c) => bw.some((w) => norm(c).includes(w)))) negritoSemCartao++; }
  }
  const len = turnos.map((t) => (t.reply || '').length);
  const listas = turnos.map((t) => (String(t.reply || '').match(/(^|\n|\s)- \*\*/g) || []).length);
  const ia = j.resultados.flatMap((r) => (r.traces || []).filter((x) => x.costUsd > 0));
  const det = ia.filter((x) => (x.tools || []).some((y) => /detalhar/.test(y)));
  console.log(`\n# ${path.basename(f)} (${j.versaoCodigo || ''})`);
  console.log(`respostas: ${turnos.length} | tamanho p50 ${q(len, .5)} p90 ${q(len, .9)} | >450: ${len.filter((n) => n > 450).length} | >600: ${len.filter((n) => n > 600).length} | listas >3 itens: ${listas.filter((n) => n > 3).length}`);
  console.log(`cartões: ${cartoes} | cartão sem o produto no texto: ${cartoesSemTexto} | produto em destaque sem cartão: ${negritoSemCartao}`);
  console.log(`latência p50 ${q(turnos.map((t) => t.ms), .5)} p90 ${q(turnos.map((t) => t.ms), .9)} max ${Math.max(...turnos.map((t) => t.ms))} | turnos IA ${ia.length} | com detalhar_produto ${det.length} (p50 ${q(det.map((x) => x.ms), .5)} ms) | sem ferramenta p50 ${q(ia.filter((x) => !(x.tools || []).length).map((x) => x.ms), .5)} ms`);
}
