/**
 * meta_brain_config.ts — Fase 3.2 (2026-10-21). Estendido na rodada de
 * "conexão final do GPT-5-mini ao webhook" (2026-10-28).
 *
 * Configuração de ativação do cérebro LLM — mesmo padrão fail-closed de
 * `active_pilot_config.ts`/`meta_config.ts`: documento Firestore, sem
 * cache, qualquer ausência/erro de leitura = desligado.
 *
 * ACHADO/DECISÃO desta rodada: `enabled:true` aqui NUNCA é, por si só,
 * suficiente para `meta_webhook.ts` chamar a OpenAI de verdade —
 * `meta_brain_wiring.ts::resolveBrainForEvent` exige, simultaneamente:
 * (1) este flag, (2) o telefone remetente em `authorizedNumbers` (piloto,
 * nunca "todo mundo"), (3) uma variável de ambiente de ATIVAÇÃO distinta
 * (só existe setada em deploy explícito, nunca neste Firestore), e (4) a
 * credencial da OpenAI presente no ambiente. As quatro juntas são
 * necessárias — nenhuma delas isolada liga uma chamada paga.
 */
import * as admin from "firebase-admin";

const COL = "erp_vr";
const DOC_ID = "valeria_meta_brain_config";

export type LlmProviderName = "openai" | "anthropic";

export interface MetaBrainConfigDoc {
  /** Nunca true por padrão — ver nota de topo: sozinho, nunca liga uma chamada real. */
  enabled: boolean;
  provider: LlmProviderName;
  model: string;
  maxToolIterations: number;
  maxOutputTokens: number;
  /** Allowlist do piloto — números de cliente (E.164, sem "+") autorizados a acionar o cérebro real. Vazia (padrão) = ninguém, fail-closed — nunca interpretado como "sem restrição". */
  authorizedNumbers: string[];
}

const DEFAULT_CONFIG: MetaBrainConfigDoc = {
  enabled: false,
  provider: "anthropic",
  model: "",
  maxToolIterations: 4,
  maxOutputTokens: 1024,
  authorizedNumbers: [],
};

export async function loadMetaBrainConfig(): Promise<MetaBrainConfigDoc> {
  try {
    const snap = await admin.firestore().collection(COL).doc(DOC_ID).get();
    const data = snap.exists ? snap.data() : null;
    if (!data) return DEFAULT_CONFIG;
    return {
      enabled: data.enabled === true,
      provider: data.provider === "openai" ? "openai" : "anthropic",
      model: typeof data.model === "string" ? data.model : "",
      maxToolIterations: typeof data.maxToolIterations === "number" && data.maxToolIterations > 0 ? data.maxToolIterations : DEFAULT_CONFIG.maxToolIterations,
      maxOutputTokens: typeof data.maxOutputTokens === "number" && data.maxOutputTokens > 0 ? data.maxOutputTokens : DEFAULT_CONFIG.maxOutputTokens,
      authorizedNumbers: Array.isArray(data.authorizedNumbers) ? (data.authorizedNumbers as string[]) : [],
    };
  } catch (e) {
    console.error("[meta_brain_config] falha ao ler config (fail-closed: cérebro tratado como desabilitado):", (e as Error).message);
    return DEFAULT_CONFIG;
  }
}

export async function isMetaBrainEnabled(): Promise<boolean> {
  const cfg = await loadMetaBrainConfig();
  return cfg.enabled === true;
}
