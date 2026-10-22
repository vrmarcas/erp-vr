/**
 * meta_custom_quote_orchestrator.test.ts — Fase 3.6D (2026-10-21).
 *
 * Cobertura mockada (ambiente/identidade/ramificação de troféu/mapeamento
 * de elegibilidade) — os cenários de preço REAL (pricing.ts/quote_core.ts
 * de verdade, orçamento criado de verdade) vivem em
 * meta_custom_quote_orchestrator_firestore_emulator.test.ts.
 */
jest.mock("../environment_guard", () => ({ resolveRuntimeEnvironment: jest.fn() }));
jest.mock("../meta_identity_bridge", () => ({ resolveOrCreateIdentity: jest.fn() }));
jest.mock("../human_handoff", () => ({ requestQuoteReview: jest.fn() }));
jest.mock("../action_executor", () => ({ executeCalculateQuote: jest.fn(), executeCreateQuote: jest.fn() }));
jest.mock("../technical_briefing_store", () => ({ loadLastEligibleSimulation: jest.fn() }));
jest.mock("../kv_store", () => ({ fsRead: jest.fn() }));

import { resolveRuntimeEnvironment } from "../environment_guard";
import { resolveOrCreateIdentity } from "../meta_identity_bridge";
import { requestQuoteReview } from "../human_handoff";
import { executeCalculateQuote, executeCreateQuote } from "../action_executor";
import { loadLastEligibleSimulation } from "../technical_briefing_store";
import { fsRead } from "../kv_store";
import { prepareCustomQuote } from "../meta_custom_quote_orchestrator";
import { emptyTechnicalBriefing } from "../technical_briefing";
import type { TrustedExecutionContext } from "../meta_brain_execution_context";

const CONTEXT: TrustedExecutionContext = { conversationId: "123__c1", organizationId: "org_test", phoneNumberId: "123", from: "c1" };
const IDENTITY_OK = { ok: true as const, record: { atendimentoId: "meta_org_test__123__c1", organizationId: "org_test", clienteId: null }, created: false, reopened: false };

beforeEach(() => {
  jest.clearAllMocks();
  (resolveRuntimeEnvironment as jest.Mock).mockReturnValue("homologacao");
  (resolveOrCreateIdentity as jest.Mock).mockResolvedValue(IDENTITY_OK);
  (requestQuoteReview as jest.Mock).mockResolvedValue({ ok: true, jaSolicitado: false });
  (fsRead as jest.Mock).mockResolvedValue([]);
});

describe("prepareCustomQuote — fail-closed de ambiente/identidade", () => {
  test("ambiente diferente de 'homologacao' (incl. 'production') — NUNCA prossegue, nunca chama action_executor", async () => {
    (resolveRuntimeEnvironment as jest.Mock).mockReturnValue("production");
    const r = await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "caixa", { isTest: false });
    expect(r.outcome).toBe("ENVIRONMENT_BLOCKED");
    expect(executeCalculateQuote).not.toHaveBeenCalled();
    expect(resolveOrCreateIdentity).not.toHaveBeenCalled();
  });

  test("ambiente indeterminado — NUNCA prossegue", async () => {
    (resolveRuntimeEnvironment as jest.Mock).mockReturnValue("indeterminado");
    const r = await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "caixa", { isTest: false });
    expect(r.outcome).toBe("ENVIRONMENT_BLOCKED");
  });

  test("identidade não resolvida — NUNCA chama o motor de preço com um conversationId cru", async () => {
    (resolveOrCreateIdentity as jest.Mock).mockResolvedValue({ ok: false, reason: "ENVIRONMENT_INDETERMINATE" });
    const r = await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "caixa", { isTest: false });
    expect(r.outcome).toBe("IDENTITY_UNRESOLVED");
    expect(executeCalculateQuote).not.toHaveBeenCalled();
  });
});

describe("prepareCustomQuote — troféu nunca precifica automaticamente", () => {
  test("troféu sempre vai para handoff humano, mesmo com briefing completo — nunca chama executeCalculateQuote", async () => {
    const r = await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "trofeu", { isTest: false });
    expect(r.outcome).toBe("ALWAYS_HUMAN_TROFEU");
    expect(executeCalculateQuote).not.toHaveBeenCalled();
    expect(requestQuoteReview).toHaveBeenCalledWith(expect.objectContaining({ conversationId: "meta_org_test__123__c1", motivo: "CUSTOM_TROFEU_HUMAN_REQUIRED" }));
  });
});

describe("prepareCustomQuote — mapeamento de elegibilidade (caixa/placa), nunca inventa preço", () => {
  test("NEEDS_INFORMATION → NEEDS_MORE_INFO, aciona handoff, nunca cria orçamento", async () => {
    (executeCalculateQuote as jest.Mock).mockResolvedValue({ action: "calculate_quote", success: false, eligibility: "NEEDS_INFORMATION", missingFields: ["thicknessMm"], reason: "faltam campos" });
    const r = await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "caixa", { isTest: false });
    expect(r.outcome).toBe("NEEDS_MORE_INFO");
    expect(r.orcamentoId).toBeNull();
    expect(executeCreateQuote).not.toHaveBeenCalled();
    expect(requestQuoteReview).toHaveBeenCalled();
  });

  test("HUMAN_VALIDATION_REQUIRED (item sem fonte canônica de preço) → REQUIRES_HUMAN_VALIDATION, nunca cria orçamento", async () => {
    (executeCalculateQuote as jest.Mock).mockResolvedValue({ action: "calculate_quote", success: false, eligibility: "HUMAN_VALIDATION_REQUIRED", blockedItems: [{ campo: "gravacao", reasonCode: "NO_CANONICAL_PRICE_SOURCE", motivo: "x" }], reason: "precisa humano" });
    const r = await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "caixa", { isTest: false });
    expect(r.outcome).toBe("REQUIRES_HUMAN_VALIDATION");
    expect(executeCreateQuote).not.toHaveBeenCalled();
  });

  test("UNSUPPORTED → outcome UNSUPPORTED, nunca cria orçamento", async () => {
    (executeCalculateQuote as jest.Mock).mockResolvedValue({ action: "calculate_quote", success: false, eligibility: "UNSUPPORTED", reason: "fora de escopo" });
    const r = await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "caixa", { isTest: false });
    expect(r.outcome).toBe("UNSUPPORTED");
  });

  test("TEMPORARILY_UNAVAILABLE (config financeira ausente) → nunca um preço fallback inventado", async () => {
    (executeCalculateQuote as jest.Mock).mockResolvedValue({ action: "calculate_quote", success: false, eligibility: "TEMPORARILY_UNAVAILABLE", reason: "motor indisponível" });
    const r = await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "caixa", { isTest: false });
    expect(r.outcome).toBe("TEMPORARILY_UNAVAILABLE");
  });

  test("eligibility:null (briefing tecnicamente não pronto, ex.: productId nunca resolvido) → REQUIRES_HUMAN_VALIDATION, nunca lança", async () => {
    (executeCalculateQuote as jest.Mock).mockResolvedValue({ action: "calculate_quote", success: false, eligibility: null, reason: "TECHNICAL_BRIEFING_NOT_READY" });
    const r = await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "placa", { isTest: false });
    expect(r.outcome).toBe("REQUIRES_HUMAN_VALIDATION");
  });

  test("ELIGIBLE mas lastEligibleSimulation não encontrado (nunca deveria acontecer) — fail-closed, nunca assume um preço", async () => {
    (executeCalculateQuote as jest.Mock).mockResolvedValue({ action: "calculate_quote", success: true, eligibility: "ELIGIBLE", finalPrice: 123.45, simulationId: "sim_x", pricingVersion: "v1", pieces: [], warnings: [] });
    (loadLastEligibleSimulation as jest.Mock).mockResolvedValue(null);
    const r = await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "caixa", { isTest: false });
    expect(r.outcome).toBe("REQUIRES_HUMAN_VALIDATION");
    expect(executeCreateQuote).not.toHaveBeenCalled();
  });

  test("ELIGIBLE + simulação encontrada + executeCreateQuote com sucesso → DRAFT_CREATED_PENDING_REVIEW, orcamentoId real propagado, NUNCA expõe o preço no resultado", async () => {
    (executeCalculateQuote as jest.Mock).mockResolvedValue({ action: "calculate_quote", success: true, eligibility: "ELIGIBLE", finalPrice: 987.65, simulationId: "sim_x", pricingVersion: "v1", pieces: [], warnings: [] });
    (loadLastEligibleSimulation as jest.Mock).mockResolvedValue({ simulationId: "sim_x", createdAt: Date.now(), productId: "Caixa", finalPrice: 987.65, fingerprint: "fp" });
    (executeCreateQuote as jest.Mock).mockResolvedValue({ action: "create_quote", success: true, orcamentoId: "orc_real_1", n: 1, total: 987.65, pricingVersion: "v1" });
    const r = await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "caixa", { isTest: false });
    expect(r.outcome).toBe("DRAFT_CREATED_PENDING_REVIEW");
    expect(r.orcamentoId).toBe("orc_real_1");
    expect(r.atendimentoId).toBe("meta_org_test__123__c1");
    expect(JSON.stringify(r)).not.toMatch(/987\.65|finalPrice|total/); // nenhum valor numérico de preço vaza no resultado estruturado
    expect(requestQuoteReview).toHaveBeenCalled(); // mesmo elegível, ainda vai para revisão humana — nunca comunicado ao cliente sozinho
  });

  test("ELIGIBLE mas executeCreateQuote falha (IDENTITY_NOT_READY — nome/telefone não confirmados) → REQUIRES_HUMAN_VALIDATION, nunca inventa nome/telefone", async () => {
    (executeCalculateQuote as jest.Mock).mockResolvedValue({ action: "calculate_quote", success: true, eligibility: "ELIGIBLE", finalPrice: 500, simulationId: "sim_x", pricingVersion: "v1", pieces: [], warnings: [] });
    (loadLastEligibleSimulation as jest.Mock).mockResolvedValue({ simulationId: "sim_x", createdAt: Date.now(), productId: "Caixa", finalPrice: 500, fingerprint: "fp" });
    (executeCreateQuote as jest.Mock).mockResolvedValue({ action: "create_quote", success: false, errorCode: "IDENTITY_NOT_READY", reason: "Nome/telefone do cliente ainda não confirmados." });
    const r = await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "caixa", { isTest: false });
    expect(r.outcome).toBe("REQUIRES_HUMAN_VALIDATION");
    expect(r.orcamentoId).toBeNull();
  });

  test("clienteId resolvido pela ponte de identidade é carregado e passado para executeCreateQuote — nunca um cliente diferente", async () => {
    (resolveOrCreateIdentity as jest.Mock).mockResolvedValue({ ok: true, record: { atendimentoId: "meta_org_test__123__c1", organizationId: "org_test", clienteId: "cli_real_1" }, created: false, reopened: false });
    (fsRead as jest.Mock).mockResolvedValue([{ id: "cli_real_1", nome: "Cliente Real", tel: "5516988880001" }]);
    (executeCalculateQuote as jest.Mock).mockResolvedValue({ action: "calculate_quote", success: true, eligibility: "ELIGIBLE", finalPrice: 500, simulationId: "sim_x", pricingVersion: "v1", pieces: [], warnings: [] });
    (loadLastEligibleSimulation as jest.Mock).mockResolvedValue({ simulationId: "sim_x", createdAt: Date.now(), productId: "Caixa", finalPrice: 500, fingerprint: "fp" });
    (executeCreateQuote as jest.Mock).mockResolvedValue({ action: "create_quote", success: true, orcamentoId: "orc_1", n: 1, total: 500, pricingVersion: "v1" });
    await prepareCustomQuote(CONTEXT, emptyTechnicalBriefing(), "caixa", { isTest: false });
    expect(executeCreateQuote).toHaveBeenCalledWith(expect.objectContaining({ cliente: expect.objectContaining({ id: "cli_real_1", nome: "Cliente Real" }), conversationId: "meta_org_test__123__c1" }));
  });
});
