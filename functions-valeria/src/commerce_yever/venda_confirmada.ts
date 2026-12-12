/**
 * commerce_yever/venda_confirmada.ts — Fase 5 (passo 5.6): ponte PURA entre pedidos da Yever já processados
 * (estado + verificação na API + atribuição) e a camada 4 da Etapa 5 ("venda confirmada").
 *
 * Regras (as mesmas do painel, aqui garantidas na origem):
 *  - pago = pagamento CONFIRMADO na API autenticada (o "pago" do webhook sozinho não vale);
 *  - vínculo "verificado" = atribuição "confirmada" (marca no item pago ou carrinho comprovado);
 *    "possivel" (ex.: só cookie de analytics) aparece à parte e NUNCA soma faturamento;
 *  - valor = líquido pago (sem cancelados, estornos e chargebacks) MENOS o frete pago pelo comprador: o "faturamento
 *    atribuído à ValerIA" é valor de produto — frete nunca entra (a Yever/transportadora, não a ValerIA, o gera);
 *  - enquanto as flags de atribuição estiverem desligadas, o painel recebe `null` ⇒ "Aguardando integração".
 * Nada aqui lê credencial, chama a Yever ou grava dados.
 */
import type { OrderDoc } from "./yever_state";
import { netPaidCents } from "./yever_state";
import type { AttributionResult } from "./attribution";
import type { YeverFlags } from "./yever_flags";

export type PedidoProcessado = OrderDoc & { attribution?: AttributionResult | null };
export interface PedidoConfirmadoEtapa5 { id: string; pagoConfirmado: boolean; atendimentoId: string | null; vinculo: "verificado" | "possivel" | null; totalCents: number; createdAt: number }

/** Quando a camada 4 pode ser ligada: eventos + conferência de pagamento + ao menos uma camada de atribuição. */
export function camada4Habilitada(f: YeverFlags): boolean {
  return f.yeverEvents && f.paymentReconciliation && (f.attributionItem || f.attributionJourney);
}

/** Frete efetivamente pago pelo comprador (frete − desconto de frete), em centavos. */
export function fretePagoCents(o: Pick<OrderDoc, "amounts">): number {
  return Math.max(0, (o.amounts.shippingCents || 0) - (o.amounts.shippingDiscountCents || 0));
}
/** Valor atribuível: líquido pago sem frete (0 se não pago/estornado). */
export function valorAtribuivelCents(o: OrderDoc): number {
  const liquido = netPaidCents(o);
  return liquido > 0 ? Math.max(0, liquido - fretePagoCents(o)) : 0;
}

export function pedidosParaEfetividade(orders: PedidoProcessado[]): PedidoConfirmadoEtapa5[] {
  return orders.map((o) => {
    const pago = o.everPaid === true && o.verification?.state === "confirmado" && o.status !== "canceled";
    const a = o.attribution ?? null;
    const vinculo = a?.nivel === "confirmada" ? "verificado" as const : a?.nivel === "possivel" ? "possivel" as const : null;
    return {
      id: `yv_${o.reference}`,
      pagoConfirmado: pago,
      atendimentoId: vinculo ? a?.atendimentoId ?? null : null,
      vinculo,
      totalCents: pago ? valorAtribuivelCents(o) : 0, // sem frete (ver cabeçalho)
      createdAt: o.createdAtYever ?? o.firstSeenAtMs,
    };
  });
}
