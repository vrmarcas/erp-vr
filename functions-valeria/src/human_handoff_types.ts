/**
 * human_handoff_types.ts — Fase 3.1A (2026-10-21).
 *
 * Tipos compartilhados entre `human_handoff.ts` (ponto de entrada público,
 * nome/assinatura preservados por compatibilidade) e
 * `commercial_effects_gateway.ts` (implementações injetáveis) — extraídos
 * para um arquivo próprio só para evitar import circular entre os dois.
 */
export interface RequestQuoteReviewInput {
  conversationId: string;
  organizationId: string;
  motivo: string;
  requestId: string; // determinístico — idempotência do lado de atdSolicitarHumanoValeria
}

export interface RequestQuoteReviewResult {
  ok: boolean;
  jaSolicitado: boolean;
  error?: string;
  /** true só quando o gateway de homologação simulou o handoff — nunca presente em produção. */
  simulated?: boolean;
}
