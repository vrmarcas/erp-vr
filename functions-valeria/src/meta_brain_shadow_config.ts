/**
 * meta_brain_shadow_config.ts — Fase 3.3 (2026-10-21).
 *
 * Configuração do MODO SOMBRA — mesmo padrão fail-closed de
 * `meta_brain_config.ts`/`active_pilot_config.ts`: documento Firestore,
 * sem cache, qualquer ausência/erro de leitura = desligado. Nada neste
 * repositório liga este flag automaticamente — existe só para que uma
 * futura rotina de execução em lote (fora do escopo desta fase: nenhum
 * agendamento foi criado) possa decidir se deve rodar.
 *
 * Nunca confundir com `meta_brain_config.ts` (ativação do cérebro REAL no
 * webhook publicado) — são flags independentes, propositalmente: ligar o
 * modo sombra NUNCA liga o cérebro real, e vice-versa.
 */
import * as admin from "firebase-admin";

const COL = "erp_vr";
const DOC_ID = "valeria_meta_brain_shadow_config";

export interface ShadowModeConfigDoc {
  /** Nunca true por padrão. */
  enabled: boolean;
  /** Dias de retenção dos resultados sombra antes de serem elegíveis para purga — nenhuma rotina de purga automática existe nesta fase (pendência registrada no relatório). */
  retentionDays: number;
}

const DEFAULT_CONFIG: ShadowModeConfigDoc = {
  enabled: false,
  retentionDays: 30,
};

export async function loadShadowModeConfig(): Promise<ShadowModeConfigDoc> {
  try {
    const snap = await admin.firestore().collection(COL).doc(DOC_ID).get();
    const data = snap.exists ? snap.data() : null;
    if (!data) return DEFAULT_CONFIG;
    return {
      enabled: data.enabled === true,
      retentionDays: typeof data.retentionDays === "number" && data.retentionDays > 0 ? data.retentionDays : DEFAULT_CONFIG.retentionDays,
    };
  } catch (e) {
    console.error("[meta_brain_shadow_config] falha ao ler config (fail-closed: modo sombra tratado como desabilitado):", (e as Error).message);
    return DEFAULT_CONFIG;
  }
}

export async function isShadowModeEnabled(): Promise<boolean> {
  const cfg = await loadShadowModeConfig();
  return cfg.enabled === true;
}
