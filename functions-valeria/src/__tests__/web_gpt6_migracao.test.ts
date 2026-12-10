/**
 * Hotfix 2026-12-10 — migração gpt-5-mini (desativado em 2026-12-11) → gpt-6-luna. Sem rede, sem chamadas pagas.
 * Regras da doc oficial: Luna só faz function calling no Chat Completions com reasoning_effort "none";
 * Terra exige a Responses API para ferramentas.
 */
import { effectiveReasoningEffort, OpenAiToolCallingClient } from "../valeria_core/llm_provider_openai";
import { estimateCostUsd, pricingFor, CostGuardedLlmClient, newCostGuardSessionState } from "../valeria_core/llm_cost_guard";
import { parseWebConfig, DEFAULT_WEB_CONFIG } from "../web_channel/web_config";

describe("GPT-6 — esforço de raciocínio por modelo", () => {
  test("Luna com ferramentas → sempre none", () => {
    for (const e of [undefined, "minimal", "low", "medium", "high"]) expect(effectiveReasoningEffort("gpt-6-luna", e, true)).toBe("none");
  });
  test("Luna sem ferramentas → minimal vira none; low/medium preservados", () => {
    expect(effectiveReasoningEffort("gpt-6-luna", "minimal", false)).toBe("none");
    expect(effectiveReasoningEffort("gpt-6-luna", "low", false)).toBe("low");
  });
  test("Terra com ferramentas → bloqueado (exige Responses API); sem ferramentas segue", () => {
    expect(effectiveReasoningEffort("gpt-6.1-terra", "low", true)).toBe("REQUIRES_RESPONSES_API");
    expect(effectiveReasoningEffort("gpt-6.1-terra", "minimal", false)).toBe("none");
  });
  test("outros modelos: inalterado", () => {
    expect(effectiveReasoningEffort("gpt-5-mini", "minimal", true)).toBe("minimal");
  });
  test("cliente: Terra com ferramentas não faz chamada de rede", async () => {
    const f = jest.spyOn(global, "fetch" as never).mockImplementation((() => Promise.reject(new Error("não deveria chamar"))) as never);
    const c = new OpenAiToolCallingClient("chave-falsa-de-teste");
    const r = await c.chat({ model: "gpt-6.1-terra", messages: [{ role: "user", content: "oi" }], tools: [{ name: "t", description: "d", parameters: { type: "object", properties: {} } }], maxOutputTokens: 100 } as never);
    expect(r.ok).toBe(false);
    expect(r.errorMessage).toBe("MODELO_EXIGE_RESPONSES_API_PARA_FERRAMENTAS");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("GPT-6 — custos oficiais (Standard) com cache", () => {
  test("Luna: US$0,10 entrada / 0,01 cache / 0,50 saída por 1M", () => {
    expect(estimateCostUsd("gpt-6-luna", { inputTokens: 1_000_000, outputTokens: 1_000_000, cachedInputTokens: 0 })).toBeCloseTo(0.6, 6);
    expect(estimateCostUsd("gpt-6-luna", { inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 1_000_000 })).toBeCloseTo(0.01, 6);
  });
  test("Terra: US$1 / 0,05 / 5", () => {
    expect(estimateCostUsd("gpt-6.1-terra", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(6, 6);
  });
  test("snapshot com sufixo usa o preço da família (nunca custo zero)", () => {
    expect(pricingFor("gpt-6-luna-2026-11-30")?.inputPerMTokUsd).toBe(0.1);
    expect(estimateCostUsd("gpt-6-luna-2026-11-30", { inputTokens: 10_000, outputTokens: 1_000 })).toBeGreaterThan(0);
  });
});

describe("GPT-6 — configuração do canal web", () => {
  test("padrão = gpt-6-luna; config antigo 'gpt-5-mini' NÃO é aceito (cai no padrão, nunca fallback para o desativado)", () => {
    expect(DEFAULT_WEB_CONFIG.model).toBe("gpt-6-luna");
    expect(parseWebConfig({ model: "gpt-5-mini" }).model).toBe("gpt-6-luna");
    expect(parseWebConfig({ model: "gpt-5-mini-2025-08-07" }).model).toBe("gpt-6-luna");
    expect(parseWebConfig({ model: "gpt-6.1-terra" }).model).toBe("gpt-6-luna"); // Terra só com adaptador Responses
  });
  test("perf: effort 'none' aceito e padrão", () => {
    expect(parseWebConfig({}).perf.effortFirst).toBe("none");
    expect(parseWebConfig({ perf: { effortFirst: "none", effortAfterTools: "none" } }).perf.effortAfterTools).toBe("none");
  });
});

describe("GPT-6 — controle orçamentário", () => {
  test("modelo sem preço cadastrado é bloqueado antes da chamada (nunca custo zero)", async () => {
    const inner = { chat: jest.fn() };
    const g = new CostGuardedLlmClient(inner as never, { allowedModels: ["gpt-9-desconhecido"], maxCallsPerExecution: 4, maxTotalTokensPerExecution: 99999, maxCostUsdPerExecution: 1, maxCostUsdPerSession: 1 }, newCostGuardSessionState());
    const r = await g.chat({ model: "gpt-9-desconhecido", messages: [], tools: [], maxOutputTokens: 10 } as never);
    expect(r.ok).toBe(false);
    expect(inner.chat).not.toHaveBeenCalled();
  });
  test("Luna com cache: custo registrado pelo guard usa o desconto de cache", async () => {
    const inner = { chat: jest.fn(async () => ({ ok: true, text: "oi", toolCalls: [], usage: { inputTokens: 4000, outputTokens: 100, cachedInputTokens: 3000 }, model: "gpt-6-luna", latencyMs: 1, errorCode: null, errorMessage: null, finishReason: "stop" })) };
    const st = newCostGuardSessionState();
    const g = new CostGuardedLlmClient(inner as never, { allowedModels: ["gpt-6-luna"], maxCallsPerExecution: 4, maxTotalTokensPerExecution: 99999, maxCostUsdPerExecution: 1, maxCostUsdPerSession: 1 }, st);
    await g.chat({ model: "gpt-6-luna", messages: [], tools: [], maxOutputTokens: 10 } as never);
    expect(st.costUsd).toBeCloseTo((1000 * 0.1 + 3000 * 0.01 + 100 * 0.5) / 1e6, 9);
  });
});
