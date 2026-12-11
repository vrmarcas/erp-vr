#!/usr/bin/env node
/**
 * Etapa 6 — gera o conjunto SINTÉTICO de conversas para a Central de Inteligência a partir das AVALIAÇÕES da Fase 4
 * (clientes fictícios, catálogo real). Nenhuma conversa real é lida. Usa a rodada mais recente de cada bateria (comportamento
 * atual da ValerIA) e as checagens reprovadas pela régua 1.2.
 * Saída: functions-valeria/src/inteligencia/avaliacoes_sinteticas.json
 * Uso: node etapa6_gerar_dataset.js
 */
'use strict';
const fs = require('fs'); const path = require('path');
const BATERIAS = [
  ['oficial', 'e4g_oficial_2026-12-11.json'],
  ['ineditos', 'e4f_ineditos_2026-12-11.json'],
  ['etapa2', 'e4g_etapa2_2026-12-11.json'],
  ['etapa3', 'e4f_etapa3_2026-12-11.json'],
  ['etapa4', 'e4i_etapa4_2026-12-11.json'],
  ['o04', 'e4f_o04_2026-12-11.json'],
];
const out = [];
for (const [bat, arq] of BATERIAS) {
  const j = require(path.join(__dirname, arq));
  const det = new Map((j.nota12 || j.nota).detalhes.map((d) => [d.id, d.falhas]));
  for (const r of j.resultados) {
    const falhas = (det.get(r.id) || []).map((f) => { const m = /^T(\d+) ([a-z_]+): (.*)$/.exec(f); return m ? { turno: Number(m[1]), competencia: m[2], verificacao: m[3] } : null; }).filter(Boolean);
    out.push({
      id: `${bat}:${r.id}`, origem: 'avaliacao_sintetica',
      falasVisitante: r.turnos.map((t) => t.m),
      respostas: r.turnos.map((t) => String(t.reply || '').slice(0, 500)),
      cartoesPorResposta: r.turnos.map((t) => t.cards || 0),
      produtosPorResposta: r.turnos.map((t) => (t.cardTitles || []).slice(0, 3)),
      turnos: (r.traces || []).map((t) => ({ stopReason: t.stopReason, guardResult: t.guard || null, durationMs: t.ms, tools: t.tools || [] })),
      falhasRegua: falhas,
    });
  }
}
const dest = path.join(__dirname, '..', '..', '..', 'functions-valeria', 'src', 'inteligencia', 'avaliacoes_sinteticas.json');
fs.writeFileSync(dest, JSON.stringify({ geradoEm: new Date().toISOString().slice(0, 10), fonte: 'avaliações sintéticas da Fase 4 (clientes fictícios)', baterias: BATERIAS.map((b) => b[0]), conversas: out }, null, 1));
console.log(`conversas sintéticas: ${out.length} → ${path.relative(process.cwd(), dest)}`);
