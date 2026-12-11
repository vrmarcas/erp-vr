/**
 * commerce_yever/yever_flags.ts — Fase 5: flags da integração Yever SEPARADAS das do chat (WebFeatures).
 * Ficam em `erp_vr/valeria_yever_config.flags`; documento ausente/ilegível ⇒ tudo DESLIGADO (fail-closed).
 * Separadas para que nenhuma flag de backend da Yever apareça no /status público do chat nem mude o widget.
 * Atribuição financeira (attributionItem/attributionJourney) só liga após prova de vínculo correto (passo 5.6).
 */
import * as admin from "firebase-admin";

export interface YeverFlags {
  /** Recebe e registra eventos oficiais da Yever (webhook). Desligado ⇒ 204 e nada é gravado. */
  yeverEvents: boolean;
  /** Confirma o estado do pedido na API oficial autenticada antes de contar como pago. */
  paymentReconciliation: boolean;
  /** Camada 1: marca `_valeria` no pedido pago. */
  attributionItem: boolean;
  /** Camada 2: hash do token do carrinho no "Finalizar compra" do chat. */
  attributionJourney: boolean;
  /** Indicadores ampliados (pedidos, receita, abandono) no painel. */
  metricsExtended: boolean;
  /** Registra carrinhos abandonados informados pela Yever. */
  abandonmentDetection: boolean;
}
export const NO_YEVER_FLAGS: YeverFlags = { yeverEvents: false, paymentReconciliation: false, attributionItem: false, attributionJourney: false, metricsExtended: false, abandonmentDetection: false };
export const YEVER_CONFIG_DOC = "valeria_yever_config";

export function parseYeverFlags(raw: unknown): YeverFlags {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const f = { ...NO_YEVER_FLAGS };
  for (const k of Object.keys(f) as Array<keyof YeverFlags>) f[k] = r[k] === true; // só true literal liga
  return f;
}

export async function loadYeverFlags(): Promise<YeverFlags> {
  try {
    const s = await admin.firestore().collection("erp_vr").doc(YEVER_CONFIG_DOC).get();
    return parseYeverFlags(s.exists ? s.get("flags") : null);
  } catch { return { ...NO_YEVER_FLAGS }; }
}
