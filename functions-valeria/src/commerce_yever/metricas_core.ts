/**
 * metricas_core.js — cálculo PURO (sem rede) dos indicadores do canal web Vitre / ValerIA.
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
    ? Object.fromEntries(['pedidosPagos', 'pedidosAssistidos', 'receitaItensAdicionadosPeloChatCents', 'receitaPedidosAssistidosCents', 'ticketMedioAssistidoCents', 'vendasRecuperadas', 'receitaRecuperadaCents', 'cancelamentosEReembolsos', 'receitaLiquidaAssistidaCents', 'custoIaPorPedidoAssistidoUsd'].map((k: any) => [k, naoMedido('integração Yever desligada ou sem dados')]))
    : computeFinanceiro(input.orders, p, custo.conversasReaisUsd.valor);

  const abandono = input.carts == null
    ? { possiveisAbandonos: naoMedido('detecção de abandono desligada'), abandonosVerificadosYever: naoMedido('evento cart_abandoned não recebido (flag desligada)') }
    : computeAbandono(input.carts, input.orders || [], p, ev);

  return { periodo: p, atendimento, funil, custo, financeiro, abandono };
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
