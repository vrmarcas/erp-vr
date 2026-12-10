/**
 * meta_brain_gpt6_luna.test.ts — 2026-12-10: gpt-5-mini é desativado em
 * 2026-12-11. Troca mínima do cérebro Meta de homologação para gpt-6-luna:
 * allowlist, preço (com cache), reasoning_effort "none" e bloqueio de
 * modelo sem preço. fetch mockado; nenhuma chamada real.
 */
import { OpenAiToolCallingClient } from "../llm_provider_openai";
import { CostGuardedLlmClient, DEFAULT_COST_GUARD_LIMITS, MULTI_TURN_TEST_COST_GUARD_LIMITS, estimateCostUsd, pricingFor } from "../meta_brain_cost_guard";
import type { LlmChatRequest, LlmChatResult, LlmToolCallingClient } from "../llm_tool_calling_client";

const req = (o: Partial<LlmChatRequest> = {}): LlmChatRequest => ({ model: "gpt-6-luna", messages: [{ role: "user", text: "oi" }], tools: [], toolChoice: "auto", maxOutputTokens: 256, ...o });
const tool = { name: "buscar", description: "x", parameters: { type: "object", properties: {} } };

function capture(model = "gpt-6-luna") {
  const bodies: Record<string, unknown>[] = [];
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (_u: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "oi" } }], usage: { prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 600 } }, model }) };
  });
  return bodies;
}

describe("cérebro Meta — gpt-6-luna", () => {
  test("luna com ferramentas envia reasoning_effort none", async () => {
    const b = capture();
    await new OpenAiToolCallingClient("k").chat(req({ tools: [tool as never] }));
    expect(b[0].reasoning_effort).toBe("none");
    expect(b[0].max_completion_tokens).toBe(256);
  });
  test("gpt-5-mini continua sem reasoning_effort (comportamento anterior intacto)", async () => {
    const b = capture("gpt-5-mini");
    await new OpenAiToolCallingClient("k").chat(req({ model: "gpt-5-mini", tools: [tool as never] }));
    expect(b[0]).not.toHaveProperty("reasoning_effort");
  });
  test("tokens em cache são lidos da resposta", async () => {
    capture();
    const r = await new OpenAiToolCallingClient("k").chat(req());
    expect(r.usage.cachedInputTokens).toBe(600);
  });
  test("allowlist padrão e multi-turno aceitam gpt-6-luna", () => {
    expect(DEFAULT_COST_GUARD_LIMITS.allowedModels).toContain("gpt-6-luna");
    expect(MULTI_TURN_TEST_COST_GUARD_LIMITS.allowedModels).toContain("gpt-6-luna");
  });
  test("custo do luna usa preço oficial com desconto de cache; snapshot datado cai na família", () => {
    const c = estimateCostUsd("gpt-6-luna", { inputTokens: 1000, outputTokens: 100, cachedInputTokens: 600 });
    expect(c).toBeCloseTo((400 * 0.1 + 600 * 0.01 + 100 * 0.5) / 1e6, 12);
    expect(pricingFor("gpt-6-luna-2026-11-20")).toEqual(pricingFor("gpt-6-luna"));
    expect(pricingFor("gpt-6-lunatico")).toBeNull();
  });
  test("modelo permitido mas sem preço é bloqueado antes da rede", async () => {
    const inner: LlmToolCallingClient & { calls: number } = { providerName: "f", calls: 0, async chat() { this.calls++; return {} as LlmChatResult; } };
    const g = new CostGuardedLlmClient(inner, { ...DEFAULT_COST_GUARD_LIMITS, allowedModels: ["modelo-sem-preco"] });
    const r = await g.chat(req({ model: "modelo-sem-preco" }));
    expect(inner.calls).toBe(0);
    expect(r.guardBlocked?.reason).toBe("MODEL_NOT_PRICED");
  });
  test("modelo fora da allowlist continua MODEL_NOT_ALLOWED", async () => {
    const inner: LlmToolCallingClient = { providerName: "f", async chat() { throw new Error("nunca"); } };
    const r = await new CostGuardedLlmClient(inner).chat(req({ model: "gpt-6.1-terra" }));
    expect(r.guardBlocked?.reason).toBe("MODEL_NOT_ALLOWED");
  });
});
