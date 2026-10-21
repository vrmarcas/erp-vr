/**
 * meta_brain_cost_guard.test.ts — Fase 3.5.
 *
 * Prova que `CostGuardedLlmClient` é um bloqueio TÉCNICO real (nunca
 * meramente informativo, seção 6 do pedido): toda vez que um limite é
 * excedido, o cliente INTERNO nunca é chamado. Cobre os itens 10
 * (modelo não autorizado) e 15 (limites de custo) da seção 7, e serve de
 * base para 11/12/13/14 (credencial/rate limit/timeout/resposta
 * malformada já cobertos por llm_provider_openai.test.ts — aqui só prova
 * que o guard nunca interfere nesses erros, só repassa).
 */
import { CostGuardedLlmClient, DEFAULT_COST_GUARD_LIMITS, newCostGuardSessionState, estimateCostUsd, KNOWN_MODEL_PRICING, type CostGuardLimits } from "../meta_brain_cost_guard";
import type { LlmChatRequest, LlmChatResult, LlmToolCallingClient } from "../llm_tool_calling_client";

function baseRequest(overrides: Partial<LlmChatRequest> = {}): LlmChatRequest {
  return { model: "gpt-5-mini", messages: [{ role: "user", text: "oi" }], tools: [], toolChoice: "auto", maxOutputTokens: 256, ...overrides };
}

function okResult(overrides: Partial<LlmChatResult> = {}): LlmChatResult {
  return { ok: true, text: "oi", toolCalls: [], usage: { inputTokens: 100, outputTokens: 50 }, model: "gpt-5-mini", latencyMs: 5, errorCode: null, errorMessage: null, ...overrides };
}

class FakeInnerClient implements LlmToolCallingClient {
  readonly providerName = "fake_inner";
  public calls: LlmChatRequest[] = [];
  private queue: LlmChatResult[];
  constructor(queue: LlmChatResult[]) {
    this.queue = [...queue];
  }
  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    this.calls.push(request);
    const next = this.queue.shift();
    if (!next) throw new Error("fila esgotada");
    return next;
  }
}

describe("estimateCostUsd — tabela de preços", () => {
  test("calcula custo real a partir da tabela conhecida (gpt-5-mini)", () => {
    expect(KNOWN_MODEL_PRICING["gpt-5-mini"]).toEqual({ inputPerMTokUsd: 0.25, outputPerMTokUsd: 2.0 });
    const cost = estimateCostUsd("gpt-5-mini", { inputTokens: 1_000_000, outputTokens: 1_000_000 });
    expect(cost).toBeCloseTo(0.25 + 2.0, 5);
  });

  test("modelo desconhecido → custo estimado 0 (a allowlist, não esta função, é quem bloqueia)", () => {
    expect(estimateCostUsd("modelo-desconhecido", { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBe(0);
  });
});

describe("10. Modelo não autorizado — bloqueio técnico real", () => {
  test("modelo fora da allowlist → cliente interno NUNCA é chamado, erro MODEL_NOT_ALLOWED", async () => {
    const inner = new FakeInnerClient([okResult()]);
    const guard = new CostGuardedLlmClient(inner, { ...DEFAULT_COST_GUARD_LIMITS, allowedModels: ["gpt-5-mini"] });
    const r = await guard.chat(baseRequest({ model: "gpt-6-luna" }));
    expect(inner.calls).toHaveLength(0);
    expect(r.ok).toBe(false);
    expect(r.errorMessage).toMatch(/MODEL_NOT_ALLOWED/);
  });

  test("allowlist vazia → bloqueia TUDO (fail-closed), nunca interpretado como 'sem restrição'", async () => {
    const inner = new FakeInnerClient([okResult()]);
    const guard = new CostGuardedLlmClient(inner, { ...DEFAULT_COST_GUARD_LIMITS, allowedModels: [] });
    const r = await guard.chat(baseRequest());
    expect(inner.calls).toHaveLength(0);
    expect(r.ok).toBe(false);
  });
});

describe("Limite de chamadas por execução", () => {
  test("a (N+1)-ésima chamada é bloqueada, nunca repassada ao cliente interno", async () => {
    const limits: CostGuardLimits = { ...DEFAULT_COST_GUARD_LIMITS, maxCallsPerExecution: 2 };
    const inner = new FakeInnerClient([okResult(), okResult(), okResult()]);
    const guard = new CostGuardedLlmClient(inner, limits);
    await guard.chat(baseRequest());
    await guard.chat(baseRequest());
    const third = await guard.chat(baseRequest());
    expect(inner.calls).toHaveLength(2); // nunca uma terceira chamada real
    expect(third.ok).toBe(false);
    expect(third.errorMessage).toMatch(/EXECUTION_CALL_LIMIT_EXCEEDED/);
  });
});

describe("Limite de tokens por execução", () => {
  test("tokens acumulados ultrapassando o teto bloqueiam a chamada seguinte", async () => {
    const limits: CostGuardLimits = { ...DEFAULT_COST_GUARD_LIMITS, maxTotalTokensPerExecution: 100 };
    const inner = new FakeInnerClient([okResult({ usage: { inputTokens: 80, outputTokens: 80 } }), okResult()]);
    const guard = new CostGuardedLlmClient(inner, limits);
    await guard.chat(baseRequest()); // 160 tokens já > 100
    const second = await guard.chat(baseRequest());
    expect(inner.calls).toHaveLength(1);
    expect(second.errorMessage).toMatch(/EXECUTION_TOKEN_LIMIT_EXCEEDED/);
  });
});

describe("15. Limites de custo — por execução e por sessão", () => {
  test("custo acumulado por execução ultrapassando o teto bloqueia a próxima chamada", async () => {
    const limits: CostGuardLimits = { ...DEFAULT_COST_GUARD_LIMITS, maxCostUsdPerExecution: 0.001, maxCallsPerExecution: 10, maxTotalTokensPerExecution: 1_000_000 };
    // 1000 tokens de entrada a US$0.25/1M = US$0.00025, nunca sozinho estoura — soma de 2 chamadas estoura.
    const inner = new FakeInnerClient([okResult({ usage: { inputTokens: 10_000, outputTokens: 10_000 } }), okResult()]);
    const guard = new CostGuardedLlmClient(inner, limits);
    await guard.chat(baseRequest()); // custo ~0.0025+0.02=0.0225 > 0.001
    const second = await guard.chat(baseRequest());
    expect(inner.calls).toHaveLength(1);
    expect(second.errorMessage).toMatch(/EXECUTION_COST_LIMIT_EXCEEDED/);
  });

  test("custo acumulado da SESSÃO (compartilhado entre execuções/instâncias) ultrapassando o teto bloqueia chamadas futuras, mesmo de uma execução NOVA", async () => {
    const session = newCostGuardSessionState();
    const limits: CostGuardLimits = { ...DEFAULT_COST_GUARD_LIMITS, maxCostUsdPerSession: 0.01, maxCostUsdPerExecution: 999, maxCallsPerExecution: 999 };

    const inner1 = new FakeInnerClient([okResult({ usage: { inputTokens: 100_000, outputTokens: 0 } })]); // custo 0.025 > 0.01
    const guard1 = new CostGuardedLlmClient(inner1, limits, session);
    await guard1.chat(baseRequest());
    expect(session.costUsd).toBeGreaterThan(0.01);

    // NOVA execução (nova instância de guard), MESMA sessão — já deve nascer bloqueada.
    const inner2 = new FakeInnerClient([okResult()]);
    const guard2 = new CostGuardedLlmClient(inner2, limits, session);
    const r = await guard2.chat(baseRequest());
    expect(inner2.calls).toHaveLength(0);
    expect(r.errorMessage).toMatch(/SESSION_COST_LIMIT_EXCEEDED/);
  });

  test("telemetria registra tokens/custo/latência de toda chamada bem-sucedida, e o motivo de toda chamada bloqueada", async () => {
    const session = newCostGuardSessionState();
    const inner = new FakeInnerClient([okResult()]);
    const guard = new CostGuardedLlmClient(inner, { ...DEFAULT_COST_GUARD_LIMITS, allowedModels: ["gpt-5-mini"] }, session);
    await guard.chat(baseRequest());
    await guard.chat(baseRequest({ model: "modelo-proibido" }));

    expect(session.telemetry).toHaveLength(2);
    expect(session.telemetry[0]).toMatchObject({ blocked: false, inputTokens: 100, outputTokens: 50 });
    expect(session.telemetry[0].costUsd).toBeGreaterThan(0);
    expect(session.telemetry[1]).toMatchObject({ blocked: true, blockedReason: "MODEL_NOT_ALLOWED" });
  });
});

describe("12/13/14. Rate limit / timeout / resposta malformada — o guard nunca interfere, só repassa", () => {
  test("erro do provedor (RATE_LIMITED) passa intacto, mas ainda conta como 1 chamada", async () => {
    const inner = new FakeInnerClient([{ ok: false, text: null, toolCalls: [], usage: { inputTokens: 0, outputTokens: 0 }, model: "gpt-5-mini", latencyMs: 1, errorCode: "RATE_LIMITED", errorMessage: "rate limited" }]);
    const guard = new CostGuardedLlmClient(inner);
    const r = await guard.chat(baseRequest());
    expect(r.errorCode).toBe("RATE_LIMITED");
    expect(inner.calls).toHaveLength(1);
  });
});
