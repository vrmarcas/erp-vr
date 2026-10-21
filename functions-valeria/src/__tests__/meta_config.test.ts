/**
 * meta_config.test.ts — Fase 2. Prova fail-closed por padrão (requisito
 * central da seção 13: "nenhuma configuração nova deve fazer o sistema
 * assumir automaticamente o controle do WhatsApp real") e a decisão pura
 * de elegibilidade — cenário 17 (número não autorizado) e 18 (canal
 * desabilitado, aqui na forma do gate em si).
 */
import { computeMetaEligibilityReason, type MetaConfigDoc } from "../meta_config";

const BASE: MetaConfigDoc = {
  provider: "disabled",
  autoSendEnabled: false,
  authorizedPhoneNumberIds: [],
  authorizedTestNumbers: [],
  environment: "dev",
};

describe("computeMetaEligibilityReason — decisão pura", () => {
  test("provider:'disabled' (padrão de fábrica) → META_PROVIDER_DISABLED, mesmo com tudo mais permitido", () => {
    const cfg: MetaConfigDoc = { ...BASE, authorizedPhoneNumberIds: ["123"], authorizedTestNumbers: ["556299990000"] };
    expect(computeMetaEligibilityReason(cfg, "123", "556299990000")).toBe("META_PROVIDER_DISABLED");
  });

  test("provider:'homolog' mas phone_number_id fora da allowlist → PHONE_NUMBER_ID_NOT_AUTHORIZED — cenário 17", () => {
    const cfg: MetaConfigDoc = { ...BASE, provider: "homolog", authorizedPhoneNumberIds: ["999"], authorizedTestNumbers: ["556299990000"] };
    expect(computeMetaEligibilityReason(cfg, "123", "556299990000")).toBe("PHONE_NUMBER_ID_NOT_AUTHORIZED");
  });

  test("phone_number_id autorizado mas remetente fora da allowlist de homologação → SENDER_NOT_IN_HOMOLOG_ALLOWLIST — cenário 17", () => {
    const cfg: MetaConfigDoc = { ...BASE, provider: "homolog", authorizedPhoneNumberIds: ["123"], authorizedTestNumbers: ["556200000000"] };
    expect(computeMetaEligibilityReason(cfg, "123", "556299990000")).toBe("SENDER_NOT_IN_HOMOLOG_ALLOWLIST");
  });

  test("todas as condições satisfeitas → ELIGIBLE_HOMOLOG_ONLY (nunca um estado 'ELIGIBLE_REAL')", () => {
    const cfg: MetaConfigDoc = { ...BASE, provider: "homolog", authorizedPhoneNumberIds: ["123"], authorizedTestNumbers: ["556299990000"] };
    expect(computeMetaEligibilityReason(cfg, "123", "556299990000")).toBe("ELIGIBLE_HOMOLOG_ONLY");
  });
});

describe("loadMetaConfig — fail-closed", () => {
  test("documento ausente no Firestore → config padrão 100% desligada", async () => {
    jest.resetModules();
    jest.doMock("firebase-admin", () => ({
      firestore: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) }) }),
    }));
    const { loadMetaConfig } = await import("../meta_config");
    const cfg = await loadMetaConfig();
    expect(cfg.provider).toBe("disabled");
    expect(cfg.autoSendEnabled).toBe(false);
    expect(cfg.authorizedPhoneNumberIds).toEqual([]);
    expect(cfg.authorizedTestNumbers).toEqual([]);
  });

  test("erro de leitura do Firestore → fail-closed, nunca lança para o chamador", async () => {
    jest.resetModules();
    jest.doMock("firebase-admin", () => ({
      firestore: () => ({
        collection: () => ({
          doc: () => ({
            get: async () => {
              throw new Error("FIRESTORE_INDISPONIVEL");
            },
          }),
        }),
      }),
    }));
    const { loadMetaConfig } = await import("../meta_config");
    const cfg = await loadMetaConfig();
    expect(cfg.provider).toBe("disabled");
  });

  test("documento existe com provider:'homolog' mas autoSendEnabled ausente → default false (nunca assume true)", async () => {
    jest.resetModules();
    jest.doMock("firebase-admin", () => ({
      firestore: () => ({
        collection: () => ({
          doc: () => ({ get: async () => ({ exists: true, data: () => ({ provider: "homolog" }) }) }),
        }),
      }),
    }));
    const { loadMetaConfig } = await import("../meta_config");
    const cfg = await loadMetaConfig();
    expect(cfg.provider).toBe("homolog");
    expect(cfg.autoSendEnabled).toBe(false);
  });
});
