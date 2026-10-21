/**
 * meta_brain_config.ts — Fase 3.2 (2026-10-21).
 *
 * Configuração de ativação do cérebro LLM — mesmo padrão fail-closed de
 * `active_pilot_config.ts`/`meta_config.ts`: documento Firestore, sem
 * cache, qualquer ausência/erro de leitura = desligado. NADA nesta fase
 * lê este flag para decidir usar `ValeriaLlmBrain` de verdade —
 * `meta_webhook.ts` continua instanciando só `NoOpBrain` (requisito
 * explícito da Fase 3.2, seção 9). Este módulo só existe para a Fase 3.3+
 * já ter, pronta e testada, a peça de configuração que vai gatear a troca
 * futura.
 */
import * as admin from "firebase-admin";

const COL = "erp_vr";
const DOC_ID = "valeria_meta_brain_config";

export type LlmProviderName = "openai" | "anthropic";

export interface MetaBrainConfigDoc {
  /** Nunca true por padrão — a troca de NoOpBrain por ValeriaLlmBrain é sempre uma decisão explícita de código (Fase 3.3+), nunca só desta flag. */
  enabled: boolean;
  provider: LlmProviderName;
  model: string;
  maxToolIterations: number;
  maxOutputTokens: number;
}

const DEFAULT_CONFIG: MetaBrainConfigDoc = {
  enabled: false,
  provider: "anthropic",
  model: "",
  maxToolIterations: 4,
  maxOutputTokens: 1024,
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
