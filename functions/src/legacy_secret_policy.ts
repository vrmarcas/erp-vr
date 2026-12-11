/**
 * legacy_secret_policy.ts — Fase 5 (descontinuação do ChatVolt): interruptor REVERSÍVEL da credencial legada
 * `erp_vr/valeria_config`. Lido em `erp_vr/valeria_seguranca_config.aceitarSegredoLegado`:
 *   - ausente → true (comportamento anterior, para não quebrar nada antes da decisão);
 *   - false   → nenhuma função aceita mais a credencial legada (pedido de humano, pontes, ferramentas legadas);
 *   - reverter: gravar true (efeito em até 30 s, sem republicar).
 * Nunca apaga nem lê para log o valor do segredo.
 */
import * as admin from "firebase-admin";

let cache: { v: boolean; em: number } | null = null;
const TTL_MS = 30_000;

export function interpretarPolitica(raw: unknown): boolean {
  return !(raw && typeof raw === "object" && (raw as { aceitarSegredoLegado?: unknown }).aceitarSegredoLegado === false);
}

export async function legadoAceito(now = Date.now()): Promise<boolean> {
  if (cache && now - cache.em < TTL_MS) return cache.v;
  try {
    const s = await admin.firestore().collection("erp_vr").doc("valeria_seguranca_config").get();
    cache = { v: interpretarPolitica(s.exists ? s.data() : null), em: now };
  } catch {
    cache = { v: false, em: now }; // erro de leitura: fail-closed para o LEGADO (credenciais novas seguem valendo)
  }
  return cache.v;
}
export function _resetPoliticaLegadoParaTestes(): void { cache = null; }
