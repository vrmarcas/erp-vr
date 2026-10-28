/**
 * meta_brain_wiring.test.ts — rodada "conexão final do GPT-5-mini ao
 * webhook" (2026-10-28).
 *
 * Testa a decisão PURA (`computeRealBrainAuthorizationReason`) e o
 * resolvedor completo (`resolveBrainForEvent`, com `firebase-admin`
 * mockado) — nunca chama a OpenAI real.
 */
import { computeRealBrainAuthorizationReason, type RealBrainAuthorizationReason } from "../meta_brain_wiring";
import type { MetaBrainConfigDoc } from "../meta_brain_config";

function cfg(overrides: Partial<MetaBrainConfigDoc> = {}): MetaBrainConfigDoc {
  return {
    enabled: true,
    provider: "openai",
    model: "gpt-5-mini",
    maxToolIterations: 4,
    maxOutputTokens: 1024,
    authorizedNumbers: ["556299990000"],
    ...overrides,
  };
}

const ALLOWED_MODELS = ["gpt-5-mini", "gpt-5-mini-2025-08-07"];

describe("computeRealBrainAuthorizationReason — as 4 camadas obrigatórias, cada uma isolada bloqueia", () => {
  test("enabled:false → BRAIN_DISABLED_IN_CONFIG, mesmo com todo o resto correto", () => {
    const reason = computeRealBrainAuthorizationReason(cfg({ enabled: false }), "556299990000", true, true, ALLOWED_MODELS);
    expect(reason).toBe<RealBrainAuthorizationReason>("BRAIN_DISABLED_IN_CONFIG");
  });

  test("telefone fora da allowlist → PHONE_NOT_IN_PILOT_ALLOWLIST", () => {
    const reason = computeRealBrainAuthorizationReason(cfg(), "556288880000", true, true, ALLOWED_MODELS);
    expect(reason).toBe<RealBrainAuthorizationReason>("PHONE_NOT_IN_PILOT_ALLOWLIST");
  });

  test("allowlist vazia (padrão) → PHONE_NOT_IN_PILOT_ALLOWLIST para QUALQUER número, nunca 'sem restrição'", () => {
    const reason = computeRealBrainAuthorizationReason(cfg({ authorizedNumbers: [] }), "556299990000", true, true, ALLOWED_MODELS);
    expect(reason).toBe<RealBrainAuthorizationReason>("PHONE_NOT_IN_PILOT_ALLOWLIST");
  });

  test("variável de ambiente de ativação ausente → ACTIVATION_ENV_FLAG_NOT_SET, mesmo com Firestore 100% configurado", () => {
    const reason = computeRealBrainAuthorizationReason(cfg(), "556299990000", true, false, ALLOWED_MODELS);
    expect(reason).toBe<RealBrainAuthorizationReason>("ACTIVATION_ENV_FLAG_NOT_SET");
  });

  test("credencial OpenAI ausente → CREDENTIAL_MISSING", () => {
    const reason = computeRealBrainAuthorizationReason(cfg(), "556299990000", false, true, ALLOWED_MODELS);
    expect(reason).toBe<RealBrainAuthorizationReason>("CREDENTIAL_MISSING");
  });

  test("provider:'anthropic' (padrão do documento) → PROVIDER_NOT_SUPPORTED, nunca tenta OpenAI nem lança", () => {
    const reason = computeRealBrainAuthorizationReason(cfg({ provider: "anthropic" }), "556299990000", true, true, ALLOWED_MODELS);
    expect(reason).toBe<RealBrainAuthorizationReason>("PROVIDER_NOT_SUPPORTED");
  });

  test("modelo fora da allowlist do cost guard → MODEL_NOT_ALLOWED", () => {
    const reason = computeRealBrainAuthorizationReason(cfg({ model: "gpt-9-ultra-nunca-testado" }), "556299990000", true, true, ALLOWED_MODELS);
    expect(reason).toBe<RealBrainAuthorizationReason>("MODEL_NOT_ALLOWED");
  });

  test("as 4 camadas + modelo permitido simultaneamente → AUTHORIZED", () => {
    const reason = computeRealBrainAuthorizationReason(cfg(), "556299990000", true, true, ALLOWED_MODELS);
    expect(reason).toBe<RealBrainAuthorizationReason>("AUTHORIZED");
  });
});

describe("resolveBrainForEvent — sem nenhuma camada satisfeita (estado real hoje, nada configurado) → sempre NoOpBrain", () => {
  const _cols: Record<string, Record<string, unknown>> = {};
  jest.mock("firebase-admin", () => ({
    firestore: () => ({
      collection: (name: string) => ({
        doc: (id: string) => ({
          get: jest.fn(async () => ({ exists: !!(_cols[name] ?? {})[id], data: () => (_cols[name] ?? {})[id] })),
        }),
      }),
    }),
  }));

  test("Firestore vazio (documento ausente) + nenhuma env var setada → NoOpBrain, authorization=BRAIN_DISABLED_IN_CONFIG", async () => {
    jest.resetModules();
    delete process.env.VALERIA_META_WEBHOOK_REAL_BRAIN_AUTHORIZED;
    delete process.env.VALERIA_META_BRAIN_OPENAI_API_KEY;
    const { resolveBrainForEvent } = await import("../meta_brain_wiring");
    const { newCostGuardSessionState } = await import("../meta_brain_cost_guard");
    const { NoOpBrain } = await import("../meta_brain_interface");
    const result = await resolveBrainForEvent("556299990000", newCostGuardSessionState());
    expect(result.authorization).toBe("BRAIN_DISABLED_IN_CONFIG");
    expect(result.brain).toBeInstanceOf(NoOpBrain);
  });
});
