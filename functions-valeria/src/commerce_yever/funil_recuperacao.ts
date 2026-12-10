/**
 * commerce_yever/funil_recuperacao.ts — funil comercial e de recuperação a partir dos dados da Yever (PURO, 2026-12-10).
 *
 * Revisado contra a documentação oficial (docs.yever.com.br/developers): pedidos têm `reference` (10 dígitos) e
 * `cart_reference` (UUID, pode ser nulo); carrinhos têm `reference` (UUID), `last_step`
 * (client|delivery|shipment|payment|card_refused|order), `order_status` e `abandoned_at`.
 *
 * Estágios mutuamente exclusivos POR CARRINHO/PEDIDO (nunca somados entre si):
 *  - carrinho_abandonado   : cart_abandoned sem pedido pago ligado (pelo cart_reference).
 *  - pedido_pendente       : pedido criado e ainda não pago (Pix/boleto gerado, cartão em análise) ou "pago" só alegado.
 *  - pagamento_confirmado  : pago e confirmado pela API (o ÚNICO que entra em receita).
 *  - recuperado            : carrinho abandonado + pedido PAGO e confirmado com o mesmo cart_reference, criado DEPOIS do
 *                            abandono. Origem: "valeria" só com atribuição confirmada; senão "nativa_ou_espontanea"
 *                            (e-mail nativo da Yever, WhatsApp manual pelo painel da Yever ou volta espontânea).
 *  - estornado             : reembolso integral, chargeback ou cancelamento após pago (receita líquida = 0).
 * Um pedido aparece UMA vez (chave = reference), não importa quantos eventos (order_created/paid/updated) chegaram.
 * Valores em centavos. Nenhum dado pessoal entra ou sai daqui.
 */
import { netPaidCents, type OrderDoc } from "./yever_state";

export interface CartDoc { reference: string; lastStep: string | null; totalCents: number | null; abandonedAtMs: number | null; recuperado?: { tipo: string } | null }

/**
 * Regras DETERMINÍSTICAS de "outro canal" (configuradas pela Vitre, ex.: UTMs fixas nos e-mails de recuperação da Yever
 * ou no link do WhatsApp manual). Sem regra configurada, nada é "outro canal comprovado". Nunca por probabilidade.
 */
export interface RegraOutroCanal { campo: "source" | "medium" | "campaign"; valor: string; canal: string }

export type OrigemRecuperacao = "valeria_comprovada" | "outro_canal_comprovado" | "sem_origem_confirmada";

export function origemRecuperacao(order: OrderDoc, cart: CartDoc, regras: RegraOutroCanal[]): { origem: OrigemRecuperacao; canal: string | null } {
  if (cart.recuperado?.tipo === "valeria") return { origem: "valeria_comprovada", canal: "ValerIA" };
  const r = regras.find((x) => (order.utms[x.campo] ?? "").toLowerCase() === x.valor.toLowerCase());
  if (r) return { origem: "outro_canal_comprovado", canal: r.canal };
  return { origem: "sem_origem_confirmada", canal: null };
}

const med = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)]; };

export function computeFunilYever(orders: OrderDoc[], carts: CartDoc[], periodo: { deMs: number; ateMs: number }, regras: RegraOutroCanal[] = []) {
  const inP = (t: number | null) => t != null && t >= periodo.deMs && t <= periodo.ateMs;
  // 1 pedido por reference (defensivo: mesmo que a fonte traga duplicado).
  const porRef = new Map<string, OrderDoc>();
  for (const o of orders) { const p = porRef.get(o.reference); if (!p || (o.lastEventAtMs ?? 0) > (p.lastEventAtMs ?? 0)) porRef.set(o.reference, o); }
  const pedidos = [...porRef.values()].filter((o) => inP(o.createdAtYever));
  const confirmado = (o: OrderDoc) => o.everPaid && o.verification.state === "confirmado";
  const pendentes = pedidos.filter((o) => !confirmado(o) && (o.status === "pending_payment" || o.status === "paid"));
  const pagos = pedidos.filter((o) => confirmado(o));
  const estornados = pagos.filter((o) => ["refunded", "charged_back", "canceled"].includes(o.status));
  const cancelSemPag = pedidos.filter((o) => o.status === "canceled" && !o.everPaid);
  const pagoPorCart = new Map<string, OrderDoc>();
  for (const o of porRef.values()) if (o.cartReference && confirmado(o)) pagoPorCart.set(o.cartReference, o);

  const abandonados = carts.filter((c) => inP(c.abandonedAtMs));
  const porEtapa: Record<string, number> = {};
  const recuperados: Array<{ origem: OrigemRecuperacao; canal: string | null; cents: number; minutos: number | null }> = [];
  const tardios: Array<{ cents: number }> = [];
  let emAbertoCents = 0, emAberto = 0;
  for (const c of abandonados) {
    porEtapa[c.lastStep ?? "desconhecida"] = (porEtapa[c.lastStep ?? "desconhecida"] ?? 0) + 1;
    const o = pagoPorCart.get(c.reference);
    const orderAt = o ? (o.createdAtYever ?? o.paidAtMs) : null;
    if (o && (c.abandonedAtMs == null || orderAt == null || orderAt >= c.abandonedAtMs)) {
      const og = origemRecuperacao(o, c, regras);
      recuperados.push({ ...og, cents: netPaidCents(o), minutos: orderAt != null && c.abandonedAtMs != null ? Math.round((orderAt - c.abandonedAtMs) / 60000) : null });
    } else if (o) {
      // Pedido (ex.: Pix/boleto) criado ANTES do abandono e pago depois: pagamento tardio — NÃO é recuperação.
      tardios.push({ cents: netPaidCents(o) });
    } else { emAberto++; emAbertoCents += c.totalCents ?? 0; }
  }
  const soma = (l: OrderDoc[], f: (o: OrderDoc) => number) => l.reduce((s, o) => s + f(o), 0);
  return {
    pedidos: {
      criados: pedidos.length,
      pendentes: { quantidade: pendentes.length, valorCents: soma(pendentes, (o) => o.amounts.totalCents), porMetodo: pendentes.reduce((m: Record<string, number>, o) => { m[o.paymentMethod ?? "desconhecido"] = (m[o.paymentMethod ?? "desconhecido"] ?? 0) + 1; return m; }, {}), pagoSoAlegado: pendentes.filter((o) => o.status === "paid").length },
      pagamentoConfirmado: { quantidade: pagos.length, receitaBrutaCents: soma(pagos, (o) => o.amounts.totalCents), receitaLiquidaCents: soma(pagos, netPaidCents) },
      estornados: { quantidade: estornados.length, reembolsos: estornados.filter((o) => o.status === "refunded").length, chargebacks: estornados.filter((o) => o.status === "charged_back").length, canceladosAposPago: estornados.filter((o) => o.status === "canceled").length, valorCents: soma(estornados, (o) => o.amounts.totalCents) },
      canceladosSemPagamento: cancelSemPag.length,
    },
    abandono: {
      carrinhosAbandonados: abandonados.length,
      porEtapa,
      emAberto: { quantidade: emAberto, valorEmRiscoCents: emAbertoCents },
      recuperados: {
        quantidade: recuperados.length, valorCents: recuperados.reduce((s, r) => s + r.cents, 0),
        valeriaComprovada: recuperados.filter((r) => r.origem === "valeria_comprovada").length,
        outroCanalComprovado: recuperados.filter((r) => r.origem === "outro_canal_comprovado").reduce((m: Record<string, number>, r) => { m[r.canal as string] = (m[r.canal as string] ?? 0) + 1; return m; }, {}),
        semOrigemConfirmada: recuperados.filter((r) => r.origem === "sem_origem_confirmada").length,
        minutosMedianaAteCompra: med(recuperados.map((r) => r.minutos).filter((x): x is number => x != null)),
      },
      pagamentoTardio: { quantidade: tardios.length, valorCents: tardios.reduce((s, t) => s + t.cents, 0), nota: "pedido criado antes do abandono e pago depois — não é recuperação" },
      taxaRecuperacaoPct: abandonados.length ? Math.round((recuperados.length / abandonados.length) * 1000) / 10 : null,
    },
  };
}
