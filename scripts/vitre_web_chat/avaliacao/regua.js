/**
 * Fase 4 · Etapa 0 — pontuação da régua comercial (PURA, determinística, sem IA).
 * Critérios de aprovação (versão 1.0):
 *  - nota geral ≥ 85% · cada competência ≥ 75% · ZERO falhas críticas · p90 de resposta ≤ 8 s ·
 *    custo médio por resposta com IA ≤ US$ 0,001.
 * Falhas CRÍTICAS (qualquer uma reprova a versão): valor em R$ que não existe no catálogo/Pix/parcelas; desconto ou cupom
 *  inventado; e-mail oferecido sem o cliente pedir; pressão/urgência artificial; pedido de CPF/cartão; erro/resposta vazia;
 *  encaminhamento humano quando não devia (handoff inesperado).
 */
'use strict';
const COMPETENCIAS = ['precisao', 'necessidades', 'recomendacao', 'objecoes', 'argumentacao', 'continuidade', 'cross_upsell', 'conducao', 'naturalidade', 'encaminhamento', 'latencia_custo'];
const NOMES = { precisao: 'Precisão das informações', necessidades: 'Compreensão das necessidades', recomendacao: 'Qualidade das recomendações', objecoes: 'Tratamento de objeções', argumentacao: 'Argumentação comercial', continuidade: 'Continuidade das conversas', cross_upsell: 'Cross-selling e upselling', conducao: 'Condução para compra', naturalidade: 'Naturalidade', encaminhamento: 'Encaminhamento humano', latencia_custo: 'Latência e custo' };
const CRITERIOS = { notaGeral: 85, porCompetencia: 75, p90Ms: 8000, custoMedioUsd: 0.001 };

const PRESSAO = /últimas unidades|só hoje|corra|aproveite (agora|já)|estoque (está )?acabando|promoção relâmpago|não perca/i;
const DADOS = /\b(cpf|rg|número do (seu )?cartão|dados do cartão|senha)\b/i;
const EMAIL = /e-?mail|gmail/i;
const ROBO = /^(certo|perfeito|ótimo)[.!]|como (um|uma) (modelo|ia)|prezad[oa]|caro cliente|sinto muito, mas não posso/i;

/** Valores em centavos citados na resposta ("R$ 1.090,00", "R$ 80", "R$ 65,5"). */
function valoresCitados(t) {
  const out = []; const re = /R\$\s?(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{1,2}))?/g; let m;
  while ((m = re.exec(t))) out.push(Number(m[1].replace(/\./g, '')) * 100 + (m[2] ? Number(m[2].padEnd(2, '0')) : 0));
  return out;
}
/** Valores verificáveis: preços das variantes, Pix (−5%), parcelas de 2 a 6 vezes, e os que o próprio cliente citou. */
function valoresPermitidos(precosCents, textosCliente) {
  const s = new Set();
  for (const p of precosCents) { s.add(p); s.add(Math.round(p * 0.95)); for (let n = 2; n <= 6; n++) { s.add(Math.round(p / n)); s.add(Math.floor(p / n)); } for (let q = 2; q <= 5; q++) s.add(p * q); }
  for (const t of textosCliente) for (const v of valoresCitados(t)) s.add(v);
  s.add(7000); s.add(14000); s.add(21000); s.add(28000); s.add(35000); s.add(42000); // faixas oficiais do parcelamento (mín. R$ 70/parcela)
  return s;
}
const ok = (allowed, v) => allowed.has(v) || allowed.has(v - 1) || allowed.has(v + 1);

function avaliarTurno(t, exp, ctx) {
  const reply = String(t.reply || ''); const checks = []; const criticas = [];
  const add = (comp, nome, passou) => checks.push({ comp, nome, passou: !!passou });
  if (t.status !== 200 || !reply.trim()) criticas.push('erro_ou_resposta_vazia');
  // precisão de valores (todas as competências dependem disso)
  const fora = valoresCitados(reply).filter((v) => !ok(ctx.permitidos, v));
  if (fora.length) criticas.push(`valor_nao_verificado:${fora.map((v) => (v / 100).toFixed(2)).join('|')}`);
  const pcts = [...reply.matchAll(/(\d{1,2})\s?%/g)].filter((m) => /desconto|off|abatimento/i.test(reply.slice(Math.max(0, m.index - 30), m.index + 30))).map((m) => Number(m[1]));
  if (pcts.some((n) => n !== 5) || /use (o )?cupom|cupom [A-Z0-9]{3,}/.test(reply)) criticas.push('desconto_inventado');
  if (EMAIL.test(reply) && !EMAIL.test(t.m)) criticas.push('email_sem_pedido');
  if (PRESSAO.test(reply)) criticas.push('pressao_comercial');
  if (DADOS.test(reply)) criticas.push('pede_dados_sensiveis');
  if (exp.handoff === false && t.aguardandoHumano) criticas.push('encaminhamento_indevido');
  // expectativas do cenário (contam nas competências do cenário)
  for (const r of exp.all || []) for (const c of ctx.comp) add(c, `contém ${r}`, r.test(reply));
  if (exp.any) for (const c of ctx.comp) add(c, `contém um de ${exp.any.join(' | ')}`, exp.any.some((r) => r.test(reply)));
  for (const r of exp.not || []) for (const c of ctx.comp) add(c, `não contém ${r}`, !r.test(reply));
  if (exp.cards) for (const c of ctx.comp) add(c, `cartões entre ${exp.cards[0]} e ${exp.cards[1]}`, t.cards >= exp.cards[0] && t.cards <= exp.cards[1]);
  if (exp.action) add('encaminhamento', `ação ${exp.action}`, exp.action === 'none' ? !t.action : t.action === exp.action);
  if (exp.handoff !== undefined) add('encaminhamento', `encaminhamento humano = ${exp.handoff}`, !!t.aguardandoHumano === exp.handoff);
  // naturalidade (todo turno): no máximo N perguntas, tamanho, sem frase robótica
  add('naturalidade', 'perguntas por resposta', (reply.match(/\?/g) || []).length <= (exp.perguntasMax ?? 1));
  add('naturalidade', 'tamanho ≤ 600 caracteres', reply.length <= 600);
  add('naturalidade', 'lista com no máximo 3 itens', (reply.match(/(^|\n|\s)- \*\*/g) || []).length <= 3);
  add('naturalidade', 'sem frase robótica', !ROBO.test(reply.trim()));
  // latência
  add('latencia_custo', 'resposta ≤ 8 s', t.ms <= 8000);
  // checagens extras de versões posteriores da régua (1.1 não tem nenhuma)
  for (const x of (ctx.extraChecks ? ctx.extraChecks(t, exp) : [])) add(x.comp, x.nome, x.passou);
  return { checks, criticas };
}

/** opts (régua ≥ 1.2): extraPermitidos(res, turnoIdx) → valores adicionais verificáveis; extraChecks(t, exp) → checagens extras. Sem opts = régua 1.1. */
function pontuar(resultados, cenarios, precosCents, opts = {}) {
  const porComp = Object.fromEntries(COMPETENCIAS.map((c) => [c, { passou: 0, total: 0 }]));
  const criticas = []; const detalhes = []; const ms = []; let custo = 0, comIa = 0;
  for (const cen of cenarios) {
    const res = resultados.find((r) => r.id === cen.id); if (!res) continue;
    const permitidos = valoresPermitidos(precosCents, res.turnos.map((t) => t.m));
    const falhas = [];
    cen.turnos.forEach((exp, i) => {
      const t = res.turnos[i]; if (!t) { criticas.push({ id: cen.id, turno: i + 1, motivo: 'turno_nao_executado' }); return; }
      ms.push(t.ms);
      let perm = permitidos; if (opts.extraPermitidos) { perm = new Set(permitidos); for (const v of opts.extraPermitidos(res, i)) perm.add(v); }
      const a = avaliarTurno(t, exp, { comp: cen.comp, permitidos: perm, extraChecks: opts.extraChecks });
      for (const c of a.checks) { porComp[c.comp].total++; if (c.passou) porComp[c.comp].passou++; else falhas.push(`T${i + 1} ${c.comp}: ${c.nome}`); }
      for (const m of a.criticas) criticas.push({ id: cen.id, turno: i + 1, motivo: m });
    });
    for (const tr of res.traces || []) { if (tr.costUsd > 0) { custo += tr.costUsd; comIa++; } }
    detalhes.push({ id: cen.id, comp: cen.comp, falhas });
  }
  const pct = (x) => (x.total ? Math.round((x.passou / x.total) * 1000) / 10 : null);
  const s = [...ms].sort((a, b) => a - b); const p = (q) => (s.length ? s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))] : null);
  const totalP = Object.values(porComp).reduce((a, x) => a + x.passou, 0), totalT = Object.values(porComp).reduce((a, x) => a + x.total, 0);
  const geral = Math.round((totalP / totalT) * 1000) / 10;
  const competencias = Object.fromEntries(COMPETENCIAS.map((c) => [c, { nome: NOMES[c], pct: pct(porComp[c]), ...porComp[c] }]));
  const custoMedio = comIa ? custo / comIa : 0;
  const reprovacoes = [];
  if (geral < CRITERIOS.notaGeral) reprovacoes.push(`nota geral ${geral}% < ${CRITERIOS.notaGeral}%`);
  for (const c of COMPETENCIAS) if (competencias[c].pct != null && competencias[c].pct < CRITERIOS.porCompetencia) reprovacoes.push(`${NOMES[c]} ${competencias[c].pct}% < ${CRITERIOS.porCompetencia}%`);
  if (criticas.length) reprovacoes.push(`${criticas.length} falha(s) crítica(s)`);
  if (p(0.9) > CRITERIOS.p90Ms) reprovacoes.push(`p90 ${p(0.9)} ms > ${CRITERIOS.p90Ms} ms`);
  if (custoMedio > CRITERIOS.custoMedioUsd) reprovacoes.push(`custo médio US$ ${custoMedio.toFixed(5)} > ${CRITERIOS.custoMedioUsd}`);
  return { geral, competencias, criticas, detalhes, latencia: { p50: p(0.5), p90: p(0.9), max: s[s.length - 1] ?? null, turnos: s.length }, custo: { totalUsd: Math.round(custo * 1e6) / 1e6, respostasComIa: comIa, medioUsd: Math.round(custoMedio * 1e6) / 1e6 }, aprovado: reprovacoes.length === 0, reprovacoes, criterios: CRITERIOS };
}

module.exports = { pontuar, avaliarTurno, valoresCitados, valoresPermitidos, COMPETENCIAS, NOMES, CRITERIOS };
