#!/usr/bin/env node
/**
 * Validação final de desempenho (Etapa 4): compara execuções da MESMA amostra (cenarios_perf.js), produção × candidata, rodadas
 * intercaladas nas mesmas condições. Separa:
 *  - latência percebida (cliente: envio → resposta, inclui rede local e emulador);
 *  - latência do servidor (durationMs do turno, gravado pela função);
 *  - tempo da OpenAI (timings.llmMs: soma das chamadas ao modelo no turno);
 *  - inicialização a frio (1º POST /session e 1ª mensagem de cada rodada, com o emulador recém-iniciado);
 *  - chamadas ao modelo por turno e custo por resposta com IA; nota da régua 1.2.
 * Uso: node comparar_desempenho.js --prod a.json b.json --cand c.json d.json
 */
'use strict';
const path = require('path');
const args = process.argv.slice(2);
const grupo = (flag) => { const i = args.indexOf(flag); const out = []; for (let k = i + 1; k < args.length && !args[k].startsWith('--'); k++) out.push(args[k]); return out.map((f) => require(path.resolve(f))); };
const q = (a, p) => { const s = a.filter((x) => typeof x === 'number').sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))] : null; };
const med = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
function resumo(runs) {
  const cli = [], srv = [], llm = [], calls = [], custo = [], over = [], frioSessao = [], frioTurno = [], notas = [];
  for (const j of runs) {
    notas.push(j.nota12 ? j.nota12.geral : null);
    j.resultados.forEach((r, ri) => {
      if (ri === 0) { frioSessao.push(r.sessaoMs); if (r.turnos[0]) frioTurno.push(r.turnos[0].ms); }
      const ia = (r.traces || []).filter((t) => t.stopReason);
      r.turnos.forEach((t, i) => {
        if (ri === 0 && i === 0) return; // turno a frio fica só na métrica de inicialização
        cli.push(t.ms);
        const tr = ia[i];
        if (tr) { srv.push(tr.ms); over.push(t.ms - tr.ms); if (tr.costUsd > 0) { custo.push(tr.costUsd); llm.push(tr.timings ? tr.timings.llmMs : null); calls.push(tr.timings ? tr.timings.llmCalls : null); } }
      });
    });
  }
  const c = calls.filter((x) => typeof x === 'number');
  return {
    notas, turnos: cli.length,
    cliente: { p50: q(cli, .5), p90: q(cli, .9), max: q(cli, 1) },
    servidor: { p50: q(srv, .5), p90: q(srv, .9), max: q(srv, 1) },
    openai: { p50: q(llm, .5), p90: q(llm, .9), max: q(llm, 1) },
    sobrecargaLocal: { p50: q(over, .5), p90: q(over, .9) },
    frio: { sessao: frioSessao, primeiroTurno: frioTurno },
    chamadas: { media: c.length ? Math.round((c.reduce((x, y) => x + y, 0) / c.length) * 100) / 100 : null, umaChamada: c.filter((x) => x === 1).length, duasOuMais: c.filter((x) => x >= 2).length, tresOuMais: c.filter((x) => x >= 3).length },
    custo: { mediaUsd: custo.length ? Math.round((custo.reduce((x, y) => x + y, 0) / custo.length) * 1e6) / 1e6 : null, respostasIa: custo.length },
    acima8sCliente: cli.filter((x) => x > 8000).length, acima8sServidor: srv.filter((x) => x > 8000).length,
  };
}
const P = resumo(grupo('--prod')), C = resumo(grupo('--cand'));
const linha = (n, a, b) => console.log(`| ${n} | ${a} | ${b} |`);
const f = (o) => `${o.p50 ?? '—'} / ${o.p90 ?? '—'} / ${o.max ?? '—'} ms`;
console.log('| Métrica | Produção (0b6b216) | Candidata (Etapa 4) |\n|---|---|---|');
linha('Nota régua 1.2 (por rodada)', P.notas.join(' · '), C.notas.join(' · '));
linha('Latência percebida (cliente) p50 / p90 / máx', f(P.cliente), f(C.cliente));
linha('Latência do servidor p50 / p90 / máx', f(P.servidor), f(C.servidor));
linha('Tempo da OpenAI p50 / p90 / máx', f(P.openai), f(C.openai));
linha('Sobrecarga local (cliente − servidor) p50 / p90', `${P.sobrecargaLocal.p50} / ${P.sobrecargaLocal.p90} ms`, `${C.sobrecargaLocal.p50} / ${C.sobrecargaLocal.p90} ms`);
linha('Inicialização a frio: 1ª sessão (ms)', P.frio.sessao.join(' · '), C.frio.sessao.join(' · '));
linha('Inicialização a frio: 1ª resposta (ms)', P.frio.primeiroTurno.join(' · '), C.frio.primeiroTurno.join(' · '));
linha('Chamadas ao modelo por resposta (média)', `${P.chamadas.media} (1: ${P.chamadas.umaChamada} · 2+: ${P.chamadas.duasOuMais} · 3+: ${P.chamadas.tresOuMais})`, `${C.chamadas.media} (1: ${C.chamadas.umaChamada} · 2+: ${C.chamadas.duasOuMais} · 3+: ${C.chamadas.tresOuMais})`);
linha('Custo médio por resposta com IA', `US$ ${P.custo.mediaUsd} (${P.custo.respostasIa})`, `US$ ${C.custo.mediaUsd} (${C.custo.respostasIa})`);
linha('Respostas > 8 s (cliente / servidor)', `${P.acima8sCliente} / ${P.acima8sServidor}`, `${C.acima8sCliente} / ${C.acima8sServidor}`);
console.log(JSON.stringify({ producao: P, candidata: C }));
