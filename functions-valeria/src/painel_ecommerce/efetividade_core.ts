/**
 * painel_ecommerce/efetividade_core.ts — Fase 4 · Etapa 5: EFETIVIDADE COMERCIAL da ValerIA (2026-12-11).
 *
 * Puro, determinístico, sem rede. REAPROVEITA os eventos que o canal já registra (valeria_web_events) — nenhuma coleta nova.
 * Mesmas regras do painel (metricas_core): período em dias de Brasília, testes fora, eventos únicos por id.
 *
 * Três camadas que NUNCA se misturam:
 *  1. APRESENTADO   — o que a ValerIA mostrou (produtos, cartões, complementos, opções superiores, combos, encaminhamentos).
 *  2. COMPORTAMENTO — o que o visitante FEZ no site, observado (cliques em produtos, adições ao carrinho, aceites).
 *  3. INTENÇÃO      — sinais de intenção que não provam compra (clique em finalizar compra, clique no WhatsApp).
 *  4. VENDA CONFIRMADA — só com pedido PAGO confirmado pela fonte financeira E vínculo verificável com a conversa.
 *     Sem essa fonte (Yever desligada), é { medido:false } — nunca zero e nunca estimativa de faturamento.
 *
 * "Recomendação aceita" = o MESMO produto recomendado pela ValerIA foi adicionado ao carrinho na MESMA conversa, depois da
 * recomendação (comportamento observado, não venda).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { brtDay, type Periodo } from "./metricas_core";

const inRange = (d: string, p: Periodo) => d >= p.de && d <= p.ate;
const taxa = (num: number, den: number): any => (den > 0 ? { valor: Math.round((num / den) * 1000) / 10, unidade: "%", numerador: num, denominador: den } : { medido: false, motivo: "denominador zero" });
const round4 = (x: number) => Math.round(x * 10000) / 10000;

export const TIPOS_RECOMENDACAO = {
  principal: { rotulo: "Recomendação principal (cartões)", mostrado: ["product_recommended"], origem: ["card"] },
  proposta: { rotulo: "Proposta de carrinho", mostrado: ["cart_proposal_"], origem: ["proposal"] },
  combo: { rotulo: "Combo", mostrado: ["combo_shown"], origem: ["combo"] },
  complemento: { rotulo: "Complemento", mostrado: ["complement_shown"], origem: ["complement"] },
  superior: { rotulo: "Opção superior", mostrado: ["upsell_shown"], origem: ["upsell"] },
} as const;

export interface EntradaEfetividade {
  periodo: Periodo;
  atendimentos: any[]; events: any[]; traces: any[];
  /** null = sem fonte financeira (integração desligada). */
  pedidosConfirmados: null | Array<{ id: string; pagoConfirmado: boolean; atendimentoId?: string | null; vinculo?: "verificado" | "possivel" | null; totalCents: number; createdAt: number }>;
  usdBrl?: number;
}

export function computeEfetividade(inp: EntradaEfetividade): any {
  const p = inp.periodo;
  const atds = inp.atendimentos || [];
  const testIds = new Set(atds.filter((a) => a.isTeste === true).map((a) => a.id));
  const reais = atds.filter((a) => a.isTeste !== true && a.createdAt && inRange(brtDay(a.createdAt), p));
  const seen = new Set<string>(); const ev: any[] = [];
  for (const e of inp.events || []) {
    if (!e || seen.has(e.id)) continue; seen.add(e.id);
    const day = e.dayKey || (e.createdAt ? brtDay(e.createdAt) : null);
    if (!day || !inRange(day, p) || e.isTeste === true || testIds.has(e.atendimentoId)) continue;
    ev.push(e);
  }
  ev.sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
  const is = (e: any, prefixos: readonly string[]) => prefixos.some((x) => (x.endsWith("_") ? String(e.type).startsWith(x) : e.type === x));
  const conv = (l: any[]) => new Set(l.map((e) => e.atendimentoId)).size;
  const cont = (l: any[]) => ({ eventos: l.length, conversas: conv(l) });

  const recs = ev.filter((e) => e.type === "product_recommended");
  const adds = ev.filter((e) => e.type === "cart_add");
  const recomendadosPorConversa = new Map<string, Map<string, number>>(); // atd → productId → 1º momento recomendado
  for (const e of recs) for (const pid of (Array.isArray(e.productIds) ? e.productIds : [])) {
    const m = recomendadosPorConversa.get(e.atendimentoId) ?? new Map<string, number>(); if (!m.has(String(pid))) m.set(String(pid), Number(e.createdAt) || 0); recomendadosPorConversa.set(e.atendimentoId, m);
  }
  const aceitas = adds.filter((e) => { const t = recomendadosPorConversa.get(e.atendimentoId)?.get(String(e.productId)); return t != null && (Number(e.createdAt) || 0) >= t; });
  const produtosRecomendados = new Set<string>(); for (const m of recomendadosPorConversa.values()) for (const k of m.keys()) produtosRecomendados.add(k);
  const pares = [...recomendadosPorConversa.values()].reduce((s, m) => s + m.size, 0);

  const apresentado = {
    produtosRecomendadosDistintos: produtosRecomendados.size,
    cartoesApresentados: { cartoes: recs.reduce((s, e) => s + (Number(e.recommended) || (Array.isArray(e.productIds) ? e.productIds.length : 0)), 0), ...cont(recs) },
    complementosApresentados: cont(ev.filter((e) => e.type === "complement_shown")),
    opcoesSuperioresApresentadas: cont(ev.filter((e) => e.type === "upsell_shown")),
    combosApresentados: cont(ev.filter((e) => e.type === "combo_shown")),
    encaminhamentosComerciais: { conversas: reais.filter((a) => a.encaminhadoWhatsapp).length, nota: "ValerIA ofereceu o WhatsApp da equipe (personalização, pedido, atendimento humano)" },
  };
  const comportamento = {
    cliquesEmProdutos: cont(ev.filter((e) => e.type === "card_click")),
    adicoesAoCarrinho: { ...cont(adds), itens: adds.reduce((s, e) => s + (Number(e.quantity) || 1), 0) },
    recomendacoesAceitas: { ...cont(aceitas), taxaSobreRecomendacoes: taxa(new Set(aceitas.map((e) => `${e.atendimentoId}|${e.productId}`)).size, pares), definicao: "produto recomendado adicionado ao carrinho na mesma conversa, depois da recomendação" },
    complementosAceitos: cont(adds.filter((e) => e.origin === "complement")),
    opcoesSuperioresAceitas: cont(adds.filter((e) => e.origin === "upsell")),
  };
  const intencao = {
    cliquesFinalizarCompra: cont(ev.filter((e) => e.type === "checkout_click")),
    cliquesWhatsapp: { ...cont(ev.filter((e) => e.type === "whatsapp_click")), nota: "clique ≠ mensagem enviada ≠ venda" },
    nota: "intenção não comprova compra",
  };
  const vendas = inp.pedidosConfirmados == null
    ? { pedidosConfirmadosVinculados: { medido: false, motivo: "Aguardando fonte financeira (Yever desligada) — nenhum faturamento é atribuído à ValerIA sem confirmação de pagamento e vínculo verificável" }, faturamentoAtribuidoCents: { medido: false, motivo: "idem" } }
    : (() => {
        const ok = inp.pedidosConfirmados!.filter((o) => o.pagoConfirmado && o.vinculo === "verificado" && o.atendimentoId && !testIds.has(o.atendimentoId) && inRange(brtDay(o.createdAt), p));
        const possiveis = inp.pedidosConfirmados!.filter((o) => o.pagoConfirmado && o.vinculo === "possivel").length;
        return { pedidosConfirmadosVinculados: { medido: true, valor: ok.length, possiveisNaoContabilizados: possiveis }, faturamentoAtribuidoCents: { medido: true, valor: ok.reduce((s, o) => s + (o.totalCents || 0), 0), nota: "só pagamento confirmado + vínculo verificado" } };
      })();

  const tr = (inp.traces || []).filter((t) => t.createdAt && inRange(brtDay(t.createdAt), p) && !testIds.has(t.atendimentoId));
  const usd = round4(tr.reduce((s, t) => s + (Number(t.costUsd) || 0), 0));
  const custo = {
    totalUsd: usd,
    porAtendimentoUsd: reais.length ? { medido: true, valor: round4(usd / reais.length) } : { medido: false, motivo: "sem conversas reais" },
    porAtendimentoBrl: reais.length && inp.usdBrl ? { medido: true, valor: Math.round((usd / reais.length) * inp.usdBrl * 100) / 100 } : { medido: false, motivo: "sem conversas reais ou cotação" },
    porRecomendacaoAceitaUsd: aceitas.length ? { medido: true, valor: round4(usd / conv(aceitas)) } : { medido: false, motivo: "nenhuma recomendação aceita" },
  };

  const porTipo = Object.entries(TIPOS_RECOMENDACAO).map(([id, t]) => {
    const mostrados = ev.filter((e) => is(e, t.mostrado)); const ac = adds.filter((e) => (t.origem as readonly string[]).includes(String(e.origin)));
    const cm = new Set(mostrados.map((e) => e.atendimentoId)); const ca = new Set(ac.filter((e) => cm.has(e.atendimentoId)).map((e) => e.atendimentoId));
    return { id, rotulo: t.rotulo, apresentadas: { eventos: mostrados.length, conversas: cm.size }, aceitas: { eventos: ac.length, conversas: ca.size }, efetividade: taxa(ca.size, cm.size) };
  });

  return { periodo: p, conversasReais: reais.length, camadas: { apresentado, comportamento, intencao, vendaConfirmada: vendas }, custo, porTipoDeRecomendacao: porTipo,
    avisos: ["Intenção e comportamento observado não são vendas.", "Faturamento só com pagamento confirmado e vínculo verificável com a conversa."] };
}

/** Conjunto SINTÉTICO determinístico para o modo demonstração e testes (nenhum dado real). */
export function dadosSinteticosEfetividade(hojeBrt: string): EntradaEfetividade {
  const t0 = Date.parse(hojeBrt + "T12:00:00-03:00");
  const atendimentos: any[] = []; const events: any[] = []; const traces: any[] = []; let n = 0;
  const e = (atd: string, type: string, min: number, extra: Record<string, unknown> = {}) => events.push({ id: `sint_${++n}`, atendimentoId: atd, type, createdAt: t0 + min * 60e3, ...extra });
  for (let i = 1; i <= 40; i++) {
    const a = `sint_atd_${i}`; atendimentos.push({ id: a, createdAt: t0 + i * 60e3, isTeste: false, ...(i % 8 === 0 ? { encaminhadoWhatsapp: { em: t0, motivo: "personalizacao" } } : {}) });
    traces.push({ atendimentoId: a, createdAt: t0 + i * 60e3, costUsd: 0.0005 + (i % 3) * 0.0001 });
    const p1 = `p${(i % 6) + 1}`, p2 = `p${(i % 6) + 2}`;
    e(a, "product_recommended", i, { recommended: 2, productIds: [p1, p2] });
    if (i % 2 === 0) e(a, "card_click", i + 1, { productId: p1 });
    if (i % 4 === 0) e(a, "cart_add", i + 2, { productId: p1, quantity: 1, origin: "card" });
    if (i % 5 === 0) { e(a, "complement_shown", i + 3); if (i % 10 === 0) e(a, "cart_add", i + 4, { productId: "p9", quantity: 1, origin: "complement" }); }
    if (i % 6 === 0) { e(a, "upsell_shown", i + 3); if (i % 12 === 0) e(a, "cart_add", i + 4, { productId: "p8", quantity: 1, origin: "upsell" }); }
    if (i % 4 === 0) e(a, "checkout_click", i + 5);
    if (i % 8 === 0) e(a, "whatsapp_click", i + 2);
  }
  atendimentos.push({ id: "sint_teste", createdAt: t0, isTeste: true }); e("sint_teste", "cart_add", 1, { productId: "p1", origin: "card" });
  return { periodo: { de: hojeBrt, ate: hojeBrt }, atendimentos, events, traces, pedidosConfirmados: null, usdBrl: 6.5 };
}
