#!/usr/bin/env node
/**
 * Fase 4.1 — compara duas execuções (antes × depois) com a MESMA régua (nota gravada por executar.js) e
 * acrescenta DIAGNÓSTICOS que a régua 1.1 não mede (não alteram a nota oficial):
 *  - pedido de nome repetido: respostas que perguntam o nome DEPOIS da abertura (que já pergunta uma vez);
 *  - naturalidade ajustada: a competência "naturalidade" contando também o nome repetido como falha;
 *  - tamanho das respostas, respostas lentas, custo.
 * Uso: node comparar.js <antes.json> <depois.json>
 */
'use strict';
const path = require('path');
const { NOMES, COMPETENCIAS } = require('./regua');
const [antesF, depoisF] = process.argv.slice(2);
const NOME = /como posso te chamar|qual (é )?o seu nome|qual seu nome/i;

function diag(out, nota) {
  const turnos = out.resultados.flatMap((r) => r.turnos);
  const nomeRep = turnos.filter((t) => NOME.test(t.reply || '')).length;
  const nat = nota.competencias.naturalidade;
  const len = turnos.map((t) => (t.reply || '').length);
  return {
    turnos: turnos.length,
    nomeRepetido: nomeRep,
    naturalidadeAjustada: Math.round(((nat.passou + (turnos.length - nomeRep)) / (nat.total + turnos.length)) * 1000) / 10,
    tamanhoMedio: Math.round(len.reduce((a, b) => a + b, 0) / (len.length || 1)),
    acima450: len.filter((n) => n > 450).length,
    acima8s: turnos.filter((t) => t.ms > 8000).length,
  };
}

const load = (f) => require(path.resolve(f));
const antes = load(antesF), depois = load(depoisF);
// Nota oficial = a gravada por executar.js (mesma régua, mesmos cenários, preços do catálogo no momento da execução).
// Referência oficial = régua 1.2 (nota12) quando presente; a 1.1 (nota) é histórica. Use COMPARAR_REGUA=1.1 para o histórico.
const usa11 = process.env.COMPARAR_REGUA === '1.1' || !antes.nota12 || !depois.nota12;
const nA = usa11 ? antes.nota : antes.nota12, nD = usa11 ? depois.nota : depois.nota12;
console.log(`régua: ${usa11 ? '1.1 (histórica)' : '1.2 (oficial)'}`);
const dA = diag(antes, nA), dD = diag(depois, nD);
const linhas = [];
linhas.push('| Competência | Antes | Depois | Variação |', '|---|---|---|---|');
for (const c of COMPETENCIAS) {
  const a = nA.competencias[c].pct, d = nD.competencias[c].pct;
  if (a == null && d == null) continue;
  const v = a != null && d != null ? Math.round((d - a) * 10) / 10 : null;
  linhas.push(`| ${NOMES[c]} | ${a ?? '—'}% | ${d ?? '—'}% | ${v == null ? '—' : (v > 0 ? '+' : '') + v + ' p.p.'} |`);
}
linhas.push(`| **Nota geral** | **${nA.geral}%** | **${nD.geral}%** | **${Math.round((nD.geral - nA.geral) * 10) / 10 > 0 ? '+' : ''}${Math.round((nD.geral - nA.geral) * 10) / 10} p.p.** |`);
const resumo = {
  antes: { geral: nA.geral, aprovado: nA.aprovado, reprovacoes: nA.reprovacoes, criticas: nA.criticas, latencia: nA.latencia, custo: nA.custo, ...dA },
  depois: { geral: nD.geral, aprovado: nD.aprovado, reprovacoes: nD.reprovacoes, criticas: nD.criticas, latencia: nD.latencia, custo: nD.custo, ...dD },
};
// regressões: checagens que passavam antes e falham depois (por cenário)
const regress = [];
for (const da of nA.detalhes) {
  const dd = nD.detalhes.find((x) => x.id === da.id); if (!dd) continue;
  const novas = dd.falhas.filter((f) => !da.falhas.includes(f));
  const corrigidas = da.falhas.filter((f) => !dd.falhas.includes(f));
  if (novas.length || corrigidas.length) regress.push({ id: da.id, novasFalhas: novas, corrigidas });
}
console.log(linhas.join('\n'));
console.log(JSON.stringify({ resumo, mudancasPorCenario: regress }, null, 2));
