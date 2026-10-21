/**
 * meta_config.ts — Fase 2 (2026-10-21), gate mestre do canal Meta WhatsApp
 * Cloud API.
 *
 * Mesmo padrão de active_pilot_config.ts: decisão PURA testável sem
 * Firestore + wrapper de I/O fail-closed, sem cache (frescor máximo —
 * precisamos conseguir desligar o canal novo imediatamente, sem esperar
 * TTL de cache de outra config expirar). Documento:
 * `erp_vr/valeria_meta_config` (mesmo padrão chave-valor de kv_store.ts).
 *
 * DELIBERADAMENTE SEPARADO de `valeriaV2Enabled` (feature_flags.ts),
 * `shadowEnabled` (shadow_config.ts) e `activePilotEnabled`
 * (active_pilot_config.ts) — nenhum dos três é lido aqui. O canal Meta é
 * um quarto gate independente, só para o transporte WhatsApp Cloud API.
 *
 * Nesta fase (Fase 2), `provider` nunca deve ser considerado "ativo" para
 * efeito de envio automático real — ver `autoSendEnabled`, que é o gate
 * adicional que controla se o pipeline chega a produzir uma resposta.
 * Por padrão (documento ausente, ou qualquer erro de leitura), TUDO fica
 * desligado.
 */
import * as admin from "firebase-admin";

const COL = "erp_vr";
const DOC_ID = "valeria_meta_config";

export type MetaProviderMode = "disabled" | "homolog";

export interface MetaConfigDoc {
  /** "disabled" (padrão) = canal totalmente inerte. "homolog" = processa e persiste em coleções isoladas, nunca envia de verdade a menos que autoSendEnabled também esteja true. */
  provider: MetaProviderMode;
  /** Kill switch de saída — separado do kill switch de entrada (`provider`). Precisa das DUAS condições true para qualquer envio real ser tentado. */
  autoSendEnabled: boolean;
  /** `phone_number_id` autorizados a serem processados — qualquer outro é rejeitado e só logado para diagnóstico. */
  authorizedPhoneNumberIds: string[];
  /** Números de cliente (E.164, sem "+") autorizados para a homologação — mesma filosofia de test_phone_allowlist.ts, mas coleção própria para nunca se misturar com a allowlist do Chatvolt. */
  authorizedTestNumbers: string[];
  environment: "dev" | "prod";
}

const DEFAULT_CONFIG: MetaConfigDoc = {
  provider: "disabled",
  autoSendEnabled: false,
  authorizedPhoneNumberIds: [],
  authorizedTestNumbers: [],
  environment: "dev",
};

/** Sempre lê o Firestore, sem cache. Falha de leitura = fail-closed (canal tratado como desligado). */
export async function loadMetaConfig(): Promise<MetaConfigDoc> {
  try {
    const snap = await admin.firestore().collection(COL).doc(DOC_ID).get();
    const data = snap.exists ? snap.data() : null;
    if (!data) return DEFAULT_CONFIG;
    return {
      provider: data.provider === "homolog" ? "homolog" : "disabled",
      autoSendEnabled: !!data.autoSendEnabled,
      authorizedPhoneNumberIds: Array.isArray(data.authorizedPhoneNumberIds) ? (data.authorizedPhoneNumberIds as string[]) : [],
      authorizedTestNumbers: Array.isArray(data.authorizedTestNumbers) ? (data.authorizedTestNumbers as string[]) : [],
      environment: data.environment === "prod" ? "prod" : "dev",
    };
  } catch (e) {
    console.error("[meta_config] falha ao ler config (fail-closed: canal tratado como desligado):", (e as Error).message);
    return DEFAULT_CONFIG;
  }
}

export type MetaEligibilityReason =
  | "META_PROVIDER_DISABLED"
  | "PHONE_NUMBER_ID_NOT_AUTHORIZED"
  | "SENDER_NOT_IN_HOMOLOG_ALLOWLIST"
  | "ELIGIBLE_HOMOLOG_ONLY";

/**
 * Decisão pura — testável sem Firestore. Nunca retorna um motivo que
 * implique envio real automático: o máximo que este gate autoriza é
 * processar/persistir em homologação. `autoSendEnabled` é checado à parte,
 * por quem for efetivamente enviar (meta_message_sender.ts), nunca aqui.
 */
export function computeMetaEligibilityReason(
  cfg: MetaConfigDoc,
  phoneNumberId: string,
  fromNumber: string
): MetaEligibilityReason {
  if (cfg.provider === "disabled") return "META_PROVIDER_DISABLED";
  if (!cfg.authorizedPhoneNumberIds.includes(phoneNumberId)) return "PHONE_NUMBER_ID_NOT_AUTHORIZED";
  if (!cfg.authorizedTestNumbers.includes(fromNumber)) return "SENDER_NOT_IN_HOMOLOG_ALLOWLIST";
  return "ELIGIBLE_HOMOLOG_ONLY";
}

export interface MetaEligibilityResult {
  reason: MetaEligibilityReason;
  eligible: boolean;
  cfg: MetaConfigDoc;
}

export async function metaEligibilityForEvent(phoneNumberId: string, fromNumber: string): Promise<MetaEligibilityResult> {
  const cfg = await loadMetaConfig();
  const reason = computeMetaEligibilityReason(cfg, phoneNumberId, fromNumber);
  return { reason, eligible: reason === "ELIGIBLE_HOMOLOG_ONLY", cfg };
}

/** Kill switch imediato — usado pelo webhook para decidir se sequer tenta processar o corpo da requisição. */
export async function isMetaChannelActive(): Promise<boolean> {
  const cfg = await loadMetaConfig();
  return cfg.provider !== "disabled";
}

/** Segundo kill switch, independente — controla só a SAÍDA (envio real). Nunca true por padrão. */
export async function isMetaAutoSendEnabled(): Promise<boolean> {
  const cfg = await loadMetaConfig();
  return cfg.provider !== "disabled" && cfg.autoSendEnabled === true;
}
