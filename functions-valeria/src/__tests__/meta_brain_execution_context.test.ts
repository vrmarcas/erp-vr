/**
 * meta_brain_execution_context.test.ts — Fase 3.5G.
 *
 * Testa o módulo que corrige o achado de segurança da Fase 3.5F (o LLM
 * inventou conversationId:"1"/organizationId:"vr_marcas"): a identidade de
 * execução é SEMPRE resolvida aqui, nunca por um argumento de tool-call.
 */
import {
  VALERIA_META_ORGANIZATION_ID,
  conversationIdFor,
  resolveOrganizationIdForPhoneNumber,
  validateTrustedExecutionContext,
  buildTrustedExecutionContext,
  buildSyntheticTrustedExecutionContext,
  type TrustedExecutionContext,
} from "../meta_brain_execution_context";

describe("conversationIdFor", () => {
  test("sempre phoneNumberId__from, determinístico", () => {
    expect(conversationIdFor("123", "556299990000")).toBe("123__556299990000");
  });
});

describe("resolveOrganizationIdForPhoneNumber", () => {
  test("hoje sempre devolve a constante única da VR Marcas, independente do phoneNumberId", async () => {
    expect(await resolveOrganizationIdForPhoneNumber("123")).toBe(VALERIA_META_ORGANIZATION_ID);
    expect(await resolveOrganizationIdForPhoneNumber("qualquer_outro")).toBe(VALERIA_META_ORGANIZATION_ID);
  });
});

describe("buildTrustedExecutionContext / buildSyntheticTrustedExecutionContext", () => {
  test("monta um contexto consistente a partir de phoneNumberId/from", async () => {
    const ctx = await buildTrustedExecutionContext("123", "556299990000");
    expect(ctx).toEqual({
      conversationId: "123__556299990000",
      organizationId: VALERIA_META_ORGANIZATION_ID,
      phoneNumberId: "123",
      from: "556299990000",
      profileName: null, // Fase 3.6G.1 — nunca definido quando o chamador não passa um
    });
  });

  test("aceita profileName opcional (Fase 3.6G.1) — nunca inventado quando ausente", async () => {
    const ctx = await buildTrustedExecutionContext("123", "556299990000", "João da Loja");
    expect(ctx.profileName).toBe("João da Loja");
  });

  test("variante sombra produz exatamente o mesmo formato, nunca um valor inventado pelo LLM", async () => {
    const ctx = await buildSyntheticTrustedExecutionContext("local_harness_phone", "conv_teste_1");
    expect(ctx.conversationId).toBe("local_harness_phone__conv_teste_1");
    expect(ctx.organizationId).toBe(VALERIA_META_ORGANIZATION_ID);
  });
});

describe("validateTrustedExecutionContext — fail-closed", () => {
  test("contexto válido → ok", () => {
    const ctx: TrustedExecutionContext = { conversationId: "123__c1", organizationId: "org1", phoneNumberId: "123", from: "c1" };
    expect(validateTrustedExecutionContext(ctx)).toEqual({ ok: true });
  });

  test("contexto null/undefined → MISSING_FIELD", () => {
    expect(validateTrustedExecutionContext(null).ok).toBe(false);
    expect(validateTrustedExecutionContext(undefined).ok).toBe(false);
  });

  test.each(["conversationId", "organizationId", "phoneNumberId", "from"] as const)("campo '%s' vazio → MISSING_FIELD", (field) => {
    const ctx: TrustedExecutionContext = { conversationId: "123__c1", organizationId: "org1", phoneNumberId: "123", from: "c1" };
    const broken = { ...ctx, [field]: "" };
    const r = validateTrustedExecutionContext(broken);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("MISSING_FIELD");
  });

  test("conversationId que não bate com phoneNumberId/from → INCONSISTENT_CONVERSATION_ID", () => {
    const ctx: TrustedExecutionContext = { conversationId: "outra_coisa_qualquer", organizationId: "org1", phoneNumberId: "123", from: "c1" };
    const r = validateTrustedExecutionContext(ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("INCONSISTENT_CONVERSATION_ID");
  });
});
