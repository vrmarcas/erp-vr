/**
 * painel_ecommerce/metricas_core.ts — cálculo PURO (sem rede) dos indicadores do canal web Vitre / ValerIA.
 *
 * Regras (Fase 3.1):
 *  - Período em DIAS DE BRASÍLIA (UTC-3, sem horário de verão), inclusivo: de..ate (YYYY-MM-DD).
 *  - Conversas de teste (isTeste=true, marcadas SÓ pela credencial de teste no servidor) ficam FORA de tudo.
 *    Eventos são excluídos se o próprio evento tiver isTeste OU se pertencerem a uma conversa de teste.
 *  - Contagens distinguem EVENTOS (ações) de CONVERSAS (sessões/atendimentos distintas).
 *  - Eventos são únicos pelo id do documento (o servidor já deduplica por clientEventId).
 *  - Um indicador sem fonte de dados é { medido: false, motivo } — nunca zero.
 *  - Receita: só pedidos com pagamento CONFIRMADO pela API da Yever; atribuição só "confirmada" entra nos oficiais.
 *  - Valores monetários em centavos (inteiros).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

const BRT_OFFSET_MS = 3 * 3600_000;
const brtDay = (ms: number): string => new Date(Number(ms) - BRT_OFFSET_MS).toISOString().slice(0, 10);
const inRange = (day: string, p: Periodo): boolean => day >= p.de && day <= p.ate;
const naoMedido = (motivo: string): any => ({ medido: false, motivo });
const medido = (valor: number, extra?: Record<string, unknown>): any => ({ medido: true, valor, ...(extra || {}) });

export interface Periodo { de: string; ate: string }
function periodo(opts: { dias?: unknown; de?: string; ate?: string }, now = Date.now()): Periodo {
  if (opts.de && opts.ate) return { de: opts.de, ate: opts.ate };
  const dias = Math.max(1, Number(opts.dias) || 30);
  const ate = brtDay(now);
  const de = brtDay(now - (dias - 1) * 86400e3);
  return { de, ate };
}

/**
 * @param {object} input
 *   atendimentos: [{ id, isTeste, createdAt, nomeInformadoEm, requiresHuman, status, encaminhadoWhatsapp }]
 *   events:       [{ id, atendimentoId, type, createdAt, dayKey?, isTeste?, ...counters-data }]
 *   traces:       [{ atendimentoId, createdAt, costUsd }]   (rastros por turno; apagados se a conversa for excluída)
 *   budgets:      [{ id: 'web_vitre__YYYY-MM-DD', costUsdActual, calls }] (agregado do canal; inclui testes)
 *   orders:       [{ id:'yv_<ref>', ...ver yever_state }] | null (null = integração desligada / sem fonte)
 *   carts:        [{ id:'yv_<ref>', ... }] | null
 *   periodo:      { de, ate }
 */
function computeMetrics(input: any): any {
  const p = input.periodo;
  const atds = input.atendimentos || [];
  const testIds = new Set(atds.filter((a: any) => a.isTeste === true).map((a: any) => a.id));
  const reais = atds.filter((a: any) => a.isTeste !== true && a.createdAt && inRange(brtDay(a.createdAt), p));
  const testesNoPeriodo = atds.filter((a: any) => a.isTeste === true && a.createdAt && inRange(brtDay(a.createdAt), p)).length;

  const seen = new Set<string>();
  const ev: any[] = [];
  let eventosTesteExcluidos = 0;
  for (const e of input.events || []) {
    if (!e || seen.has(e.id)) continue;
    seen.add(e.id);
    const day = e.dayKey || (e.createdAt ? brtDay(e.createdAt) : null);
    if (!day || !inRange(day, p)) continue;
    if (e.isTeste === true || testIds.has(e.atendimentoId)) { eventosTesteExcluidos++; continue; }
    ev.push(e);
  }
  const by = (type: any) => ev.filter((e: any) => (typeof type === 'function' ? type(e.type) : e.type === type));
  const conv = (list: any) => new Set(list.map((e: any) => e.atendimentoId)).size;
  const contar = (type: any) => { const l = by(type); return { eventos: l.length, conversas: conv(l) }; };
  const soma = (list: any, k: any) => list.reduce((s: any, e: any) => s + (Number(e[k]) || 0), 0);

  const cartAdds = by('cart_add');
  const atendimento = {
    conversasReais: reais.length,
    conversasTesteExcluidas: testesNoPeriodo,
    eventosTesteExcluidos,
    visitantesQueInformaramNome: reais.filter((a: any) => a.nomeInformadoEm).length,
    encaminhamentosHumanos: reais.filter((a: any) => a.requiresHuman === true || a.status === 'aguardando_humano').length,
    conversasComIntencaoComercial: conv(by((t: any) => ['product_recommended', 'cart_add', 'checkout_click', 'cart_view', 'card_click'].includes(t) || /^cart_proposal_|^combo_shown$/.test(t))),
    solicitacoesPersonalizacao: contar('whatsapp_intent'),
  };
  const funil: any = {
    recomendacoes: contar('product_recommended'),
    cliquesEmCartoes: contar('card_click'),
    adicoesAoCarrinho: { ...contar('cart_add'), itens: soma(cartAdds, 'quantity'), valorCatalogo: cartAdds.every((e: any) => typeof e.valueCents === 'number') ? medido(soma(cartAdds, 'valueCents'), { nota: 'preço de catálogo no momento da adição; não é venda' }) : naoMedido('eventos anteriores à 3.1 não guardam o valor por evento') },
    visualizacoesDoCarrinho: contar('cart_view'),
    cliquesFinalizarCompra: contar('checkout_click'),
    complementosMostrados: contar('complement_shown'),
    upgradesMostrados: contar('upsell_shown'),
    recomendacoesDispensadas: contar('recommendation_dismissed'),
  };
  funil.conversao = {
    // denominadores em CONVERSAS (não eventos)
    recomendacaoParaAdicao: ratio(funil.adicoesAoCarrinho.conversas, funil.recomendacoes.conversas),
    adicaoParaCliqueCheckout: ratio(funil.cliquesFinalizarCompra.conversas, funil.adicoesAoCarrinho.conversas),
  };

  // Custo de IA
  const tracesReais = (input.traces || []).filter((t: any) => t.createdAt && inRange(brtDay(t.createdAt), p) && !testIds.has(t.atendimentoId));
  const budgetsPeriodo = (input.budgets || []).filter((b: any) => { const m = /^web_vitre__(\d{4}-\d{2}-\d{2})$/.exec(b.id || ''); return m && inRange(m[1], p); });
  const custo = {
    conversasReaisUsd: medido(round4(tracesReais.reduce((s: any, t: any) => s + (Number(t.costUsd) || 0), 0)), { turnos: tracesReais.length, nota: 'por turno; conversas apagadas pelo visitante não entram' }),
    canalTotalUsd: budgetsPeriodo.length
      ? medido(round4(budgetsPeriodo.reduce((s: any, b: any) => s + (Number(b.costUsdActual) || 0), 0)), { chamadas: budgetsPeriodo.reduce((s: any, b: any) => s + (Number(b.calls) || 0), 0), nota: 'controle do limite diário; inclui testes e conversas apagadas' })
      : naoMedido('nenhum registro de orçamento no período'),
  };

  const financeiro = input.orders == null
    ? Object.fromEntries(['pedidosPagos', 'pedidosAssistidos', 'receitaItensAdicionadosPeloChatCents', 'receitaPedidosAssistidosCents', 'ticketMedioAssistidoCents', 'vendasRecuperadas', 'receitaRecuperadaCents', 'cancelamentosEReembolsos', 'receitaLiquidaAssistidaCents', 'custoIaPorPedidoAssistidoUsd'].map((k: any) => [k, naoMedido('Aguardando integração (Yever)')]))
    : computeFinanceiro(input.orders, p, custo.conversasReaisUsd.valor);

  const abandono = input.carts == null
    ? { possiveisAbandonos: naoMedido('Aguardando integração (Yever)'), abandonosVerificadosYever: naoMedido('Aguardando integração (Yever)') }
    : computeAbandono(input.carts, input.orders || [], p, ev);

  // ── Visão geral: latência real por turno (rastros), separando caminho rápido (sem IA) e turnos com IA ──
  const dur = (l: any[]) => l.map((t: any) => Number(t.durationMs)).filter((x: number) => Number.isFinite(x) && x >= 0).sort((a: number, b: number) => a - b);
  const pct = (a: number[], q: number) => (a.length ? a[Math.min(a.length - 1, Math.floor(q * (a.length - 1) + 0.5))] : null);
  const lat = (l: any[]) => { const a = dur(l); return a.length ? medido(Math.round(a.reduce((x: number, y: number) => x + y, 0) / a.length), { p50: pct(a, 0.5), p90: pct(a, 0.9), turnos: a.length, unidade: "ms" }) : naoMedido("sem turnos com tempo registrado no período"); };
  const rapidos = tracesReais.filter((t: any) => /^(FAST_|WHATSAPP_DETERMINISTIC)/.test(String(t.stopReason || "")));
  const comIa = tracesReais.filter((t: any) => !/^(FAST_|WHATSAPP_DETERMINISTIC)/.test(String(t.stopReason || "")));
  const visao = {
    conversasReais: reais.length,
    conversasTesteExcluidas: testesNoPeriodo,
    respostaMediaGeral: lat(tracesReais),
    respostaMediaComIa: lat(comIa),
    respostaMediaSemIa: lat(rapidos),
    turnosSemIa: rapidos.length,
    proporcaoSemIa: ratio(rapidos.length, tracesReais.length),
    porModelo: Object.values(comIa.reduce((acc: any, t: any) => {
      const k = String(t.modelUsed || t.model || "não registrado");
      const r = acc[k] ?? (acc[k] = { modelo: k, turnos: 0, custoUsd: 0, tokensEntrada: 0, tokensCache: 0, tokensSaida: 0, _d: [] as number[] });
      r.turnos++; r.custoUsd += Number(t.costUsd) || 0; r.tokensEntrada += Number(t.inputTokens) || 0; r.tokensCache += Number(t.cachedInputTokens) || 0; r.tokensSaida += Number(t.outputTokens) || 0;
      if (Number.isFinite(Number(t.durationMs))) r._d.push(Number(t.durationMs));
      return acc;
    }, {})).map((r: any) => { const a = r._d.sort((x: number, y: number) => x - y); const { _d, ...rest } = r; void _d; return { ...rest, custoUsd: round4(rest.custoUsd), p50Ms: pct(a, 0.5), p90Ms: pct(a, 0.9) }; }).sort((a: any, b: any) => b.turnos - a.turnos),
    falhasDoProvedorIa: tracesReais.filter((t: any) => t.stopReason === "PROVIDER_ERROR").length,
  };
  // Funil = indicadores INDEPENDENTES (cada um conta conversas únicas; não é jornada sequencial comprovada).
  (funil as any).conversasIniciadas = reais.length;
  (funil as any).conversasComIntencao = atendimento.conversasComIntencaoComercial;
  (funil as any).encaminhamentosWhatsapp = { conversas: reais.filter((a: any) => a.encaminhadoWhatsapp).length, nota: "botão preparado; clique ≠ mensagem enviada" };
  (funil as any).complementosAceitos = { eventos: cartAdds.filter((e: any) => e.origin === "complement").length, conversas: conv(cartAdds.filter((e: any) => e.origin === "complement")) };
  (funil as any).upgradesAceitos = { eventos: cartAdds.filter((e: any) => e.origin === "upsell").length, conversas: conv(cartAdds.filter((e: any) => e.origin === "upsell")) };
  // ── Produtos (ids; o chamador traduz para títulos do catálogo) ──
  const rank = (pairs: Array<[string, string]>) => {
    const m = new Map<string, { eventos: number; conversas: Set<string> }>();
    for (const [pid, atd] of pairs) { if (!pid) continue; const r = m.get(pid) ?? { eventos: 0, conversas: new Set<string>() }; r.eventos++; r.conversas.add(atd); m.set(pid, r); }
    return [...m.entries()].map(([productId, r]) => ({ productId, eventos: r.eventos, conversas: r.conversas.size })).sort((a, b) => b.conversas - a.conversas || b.eventos - a.eventos).slice(0, 10);
  };
  const recPairs: Array<[string, string]> = [];
  for (const e of by("product_recommended")) for (const pid of (Array.isArray(e.productIds) ? e.productIds : [])) recPairs.push([String(pid), e.atendimentoId]);
  const produtos = {
    maisRecomendados: recPairs.length ? rank(recPairs) : (by("product_recommended").length ? naoMedido("eventos anteriores à versão que registra os produtos") : []),
    maisClicados: rank(by("card_click").map((e: any) => [String(e.productId || ""), e.atendimentoId] as [string, string])),
    maisAdicionadosPeloChat: rank(cartAdds.map((e: any) => [String(e.productId || ""), e.atendimentoId] as [string, string])),
    complementos: { apresentados: contar("complement_shown"), aceitos: (funil as any).complementosAceitos },
    upgrades: { apresentados: contar("upsell_shown"), aceitos: (funil as any).upgradesAceitos },
    maisProcurados: naoMedido("busca por texto não é registrada como evento (só recomendações, cliques e adições)"),
  };
  return { periodo: p, visao, atendimento, funil, produtos, custo, financeiro, abandono };
}

function computeFinanceiro(orders: any[], p: Periodo, custoIaUsd: number): any {
  const doPeriodo = orders.filter((o: any) => o.createdAtYever && inRange(brtDay(o.createdAtYever), p));
  const confirmados = doPeriodo.filter((o: any) => o.verification && o.verification.state === 'confirmado' && o.everPaid === true);
  const pendentesVerificacao = doPeriodo.filter((o: any) => o.everPaidClaimed === true && !(o.verification && o.verification.state === 'confirmado')).length;
  const assistidos = confirmados.filter((o: any) => o.attribution && o.attribution.nivel === 'confirmada');
  const possiveis = confirmados.filter((o: any) => o.attribution && o.attribution.nivel === 'possivel').length;
  const liquido = (o: any) => Math.max(0, (o.amounts.totalCents || 0) - refundedCents(o) - (o.chargebackCents || 0));
  const sum = (l: any, f: any) => l.reduce((s: any, o: any) => s + f(o), 0);
  const recuperadasValeria = assistidos.filter((o: any) => o.recovered && o.recovered.tipo === 'valeria');
  const recuperadasOutras = confirmados.filter((o: any) => o.recovered && o.recovered.tipo !== 'valeria').length;
  const estornados = confirmados.filter((o: any) => ['refunded', 'charged_back', 'canceled'].includes(o.status));
  return {
    pedidosPagos: medido(confirmados.length, { valorTotalCents: sum(confirmados, (o: any) => o.amounts.totalCents || 0), pendentesDeVerificacao: pendentesVerificacao }),
    pedidosAssistidos: medido(assistidos.length, { atribuicoesPossiveisNaoContabilizadas: possiveis }),
    receitaItensAdicionadosPeloChatCents: medido(sum(assistidos.filter((o: any) => o.attribution.mecanismo === 'item_tag'), (o: any) => o.attribution.taggedItemsCents || 0), { nota: 'valor dos itens com a marca da ValerIA no pedido pago; sem frete' }),
    receitaPedidosAssistidosCents: medido(sum(assistidos, (o: any) => o.amounts.totalCents || 0), {
      produtosCents: sum(assistidos, (o: any) => o.amounts.productsCents || 0),
      descontosCents: sum(assistidos, (o: any) => o.amounts.discountsCents || 0),
      freteCents: sum(assistidos, (o: any) => o.amounts.shippingCents || 0),
    }),
    ticketMedioAssistidoCents: assistidos.length ? medido(Math.round(sum(assistidos, (o: any) => o.amounts.totalCents || 0) / assistidos.length)) : naoMedido('nenhum pedido assistido confirmado no período'),
    vendasRecuperadas: medido(recuperadasValeria.length, { recuperacoesNativasOuEspontaneasNaoAtribuidas: recuperadasOutras }),
    receitaRecuperadaCents: medido(sum(recuperadasValeria, (o: any) => o.amounts.totalCents || 0), { nota: 'subconjunto dos assistidos — NÃO somar com a receita assistida' }),
    cancelamentosEReembolsos: medido(estornados.length, { reembolsadoCents: sum(estornados, refundedCents), chargebackCents: sum(estornados, (o: any) => o.chargebackCents || 0), canceladosAposPagamento: estornados.filter((o: any) => o.status === 'canceled').length }),
    receitaLiquidaAssistidaCents: medido(sum(assistidos, liquido), { definicao: 'total pago − reembolsos − chargebacks (cancelamento após pagamento zera o pedido)' }),
    custoIaPorPedidoAssistidoUsd: assistidos.length ? medido(round4(custoIaUsd / assistidos.length)) : naoMedido('sem pedidos assistidos confirmados'),
  };
}

function refundedCents(o: any): number {
  if (o.status === 'canceled' && o.everPaid) return o.amounts.totalCents || 0; // cancelado após pago: nada fica como receita
  return o.refundedCents || 0;
}

function computeAbandono(carts: any[], orders: any[], p: Periodo, _ev: any[]): any {
  const doPeriodo = carts.filter((c: any) => c.abandonedAt && inRange(brtDay(c.abandonedAt), p));
  const pagos = new Set(orders.filter((o: any) => o.everPaid && o.cartReference).map((o: any) => o.cartReference));
  // "Possível abandono" inferido: conversa que clicou em finalizar compra e não tem pedido confirmado ligado em 24h.
  return {
    abandonosVerificadosYever: medido(doPeriodo.length, {
      porEtapa: doPeriodo.reduce((m: any, c: any) => { m[c.lastStep || 'desconhecida'] = (m[c.lastStep || 'desconhecida'] || 0) + 1; return m; }, {}),
      posteriormentePagos: doPeriodo.filter((c: any) => pagos.has(c.reference)).length,
      nota: 'abandono registrado pela Yever (com nome do cliente); não prova perda da venda',
    }),
    possiveisAbandonos: naoMedido('inferência por conversa ainda não ligada a pedidos (requer camada 2 comprovada)'),
  };
}

const ratio = (a: number, b: number): any => (b > 0 ? { valor: Math.round((a / b) * 1000) / 10, unidade: '%', numerador: a, denominador: b } : { medido: false, motivo: 'denominador zero' });
const round4 = (x: number): number => Math.round(x * 10000) / 10000;

export { computeMetrics, periodo, brtDay };
