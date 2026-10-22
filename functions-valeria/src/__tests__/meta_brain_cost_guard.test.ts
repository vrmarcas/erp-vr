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
import { CostGuardedLlmClient, DEFAULT_COST_GUARD_LIMITS, MULTI_TURN_TEST_COST_GUARD_LIMITS, newCostGuardSessionState, estimateCostUsd, KNOWN_MODEL_PRICING, costGuardLimitsFor, type CostGuardLimits } from "../meta_brain_cost_guard";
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

// FASE 3.6I — achado real (Piloto 02): o teto POR EXECUÇÃO (8.000 tokens)
// é fácil de esgotar numa conversa de vários turnos, mesmo sem nenhum
// problema (o próprio Piloto 02 chegou a 8.997 só no turno 1, por causa
// de 1 retry de validação). `MULTI_TURN_TEST_COST_GUARD_LIMITS` é um
// teto maior, OPT-IN — nunca o padrão.
describe("MULTI_TURN_TEST_COST_GUARD_LIMITS — teto maior só para testes de múltiplos turnos, NUNCA o padrão (Fase 3.6I)", () => {
  test("DEFAULT_COST_GUARD_LIMITS continua exatamente como era — esta rodada nunca altera o teto padrão", () => {
    expect(DEFAULT_COST_GUARD_LIMITS.maxTotalTokensPerExecution).toBe(8_000);
    expect(DEFAULT_COST_GUARD_LIMITS.maxCallsPerExecution).toBe(4);
    expect(DEFAULT_COST_GUARD_LIMITS.maxCostUsdPerExecution).toBe(0.05);
    expect(DEFAULT_COST_GUARD_LIMITS.maxCostUsdPerSession).toBe(1.0);
  });

  test("MULTI_TURN_TEST_COST_GUARD_LIMITS tem teto por execução maior, mas preserva o teto de SESSÃO e a allowlist de modelos", () => {
    expect(MULTI_TURN_TEST_COST_GUARD_LIMITS.maxTotalTokensPerExecution).toBeGreaterThan(DEFAULT_COST_GUARD_LIMITS.maxTotalTokensPerExecution);
    expect(MULTI_TURN_TEST_COST_GUARD_LIMITS.maxCallsPerExecution).toBeGreaterThan(DEFAULT_COST_GUARD_LIMITS.maxCallsPerExecution);
    expect(MULTI_TURN_TEST_COST_GUARD_LIMITS.maxCostUsdPerExecution).toBeGreaterThan(DEFAULT_COST_GUARD_LIMITS.maxCostUsdPerExecution);
    expect(MULTI_TURN_TEST_COST_GUARD_LIMITS.maxCostUsdPerSession).toBe(DEFAULT_COST_GUARD_LIMITS.maxCostUsdPerSession); // teto de sessão NUNCA muda
    expect(MULTI_TURN_TEST_COST_GUARD_LIMITS.allowedModels).toEqual(DEFAULT_COST_GUARD_LIMITS.allowedModels);
  });

  test("é opt-in de verdade — um CostGuardedLlmClient criado sem passar limites explícitos continua usando o teto padrão (8.000), nunca o de múltiplos turnos", async () => {
    const inner = new FakeInnerClient([{ ok: true, text: "ok", toolCalls: [], usage: { inputTokens: 7000, outputTokens: 1500 }, model: "gpt-5-mini", latencyMs: 1, errorCode: null, errorMessage: null }]);
    const guard = new CostGuardedLlmClient(inner); // sem 2º argumento — usa o default internamente
    await guard.chat(baseRequest());
    const r2 = await guard.chat(baseRequest()); // 8.500 tokens acumulados > 8.000 (padrão) — bloqueado
    expect(r2.ok).toBe(false);
    expect(r2.guardBlocked?.reason).toBe("EXECUTION_TOKEN_LIMIT_EXCEEDED");
  });

  test("com MULTI_TURN_TEST_COST_GUARD_LIMITS passado explicitamente, a mesma sequência (8.500 tokens) NÃO é bloqueada — exatamente o cenário real do Piloto 02 coberto", async () => {
    const resposta = { ok: true as const, text: "ok", toolCalls: [], usage: { inputTokens: 7000, outputTokens: 1500 }, model: "gpt-5-mini", latencyMs: 1, errorCode: null, errorMessage: null };
    const inner = new FakeInnerClient([resposta, resposta]);
    const guard = new CostGuardedLlmClient(inner, MULTI_TURN_TEST_COST_GUARD_LIMITS);
    await guard.chat(baseRequest());
    const r2 = await guard.chat(baseRequest());
    expect(r2.ok).toBe(true);
  });
});

// FASE 3.6J — "confirme que o executor REALMENTE utiliza a configuração
// multi-turno... não basta que essas funcionalidades existam isoladamente".
// `costGuardLimitsFor` é a MESMA função que run_real_pilot_cli.ts importa
// e usa para escolher o teto — nunca uma segunda implementação da regra.
describe("costGuardLimitsFor — mesma regra usada pelo executor real (Fase 3.6J)", () => {
  test("1 ou 2 mensagens (Pilotos 01/02 originais) → DEFAULT_COST_GUARD_LIMITS, nunca o teto maior", () => {
    expect(costGuardLimitsFor(1)).toBe(DEFAULT_COST_GUARD_LIMITS);
    expect(costGuardLimitsFor(2)).toBe(DEFAULT_COST_GUARD_LIMITS);
  });

  test("3+ mensagens (ex.: Piloto 03) → MULTI_TURN_TEST_COST_GUARD_LIMITS", () => {
    expect(costGuardLimitsFor(3)).toBe(MULTI_TURN_TEST_COST_GUARD_LIMITS);
    expect(costGuardLimitsFor(5)).toBe(MULTI_TURN_TEST_COST_GUARD_LIMITS);
  });
});
