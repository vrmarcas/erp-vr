/**
 * llm_provider_openai.test.ts — Fase 3.2. Testa a tradução de/para o
 * formato Chat Completions e a normalização de erros — 100% com `fetch`
 * mockado, nenhuma chamada real à OpenAI.
 */
import { OpenAiToolCallingClient } from "../llm_provider_openai";
import type { LlmChatRequest } from "../llm_tool_calling_client";

function baseRequest(overrides: Partial<LlmChatRequest> = {}): LlmChatRequest {
  return {
    model: "gpt-6-luna",
    messages: [
      { role: "system", text: "Você é a Valéria." },
      { role: "user", text: "Olá, quero um orçamento" },
    ],
    tools: [],
    toolChoice: "auto",
    maxOutputTokens: 512,
    ...overrides,
  };
}

function mockFetchOnce(impl: () => Promise<Partial<Response>> | Partial<Response>) {
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => impl());
}

describe("OpenAiToolCallingClient — request shape", () => {
  test("monta messages/model/max_completion_tokens corretamente, nunca fixa um modelo (usa o do request)", async () => {
    let capturedBody: Record<string, unknown> = {};
    let capturedUrl = "";
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, init: RequestInit) => {
      capturedUrl = url;
      capturedBody = JSON.parse(init.body as string);
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "oi" } }], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: "gpt-6-luna" }) };
    });

    const client = new OpenAiToolCallingClient("fake_key");
    await client.chat(baseRequest({ model: "gpt-6.1-sol" }));

    expect(capturedUrl).toBe("https://api.openai.com/v1/chat/completions");
    expect(capturedBody.model).toBe("gpt-6.1-sol");
    expect(capturedBody.messages).toEqual([
      { role: "system", content: "Você é a Valéria." },
      { role: "user", content: "Olá, quero um orçamento" },
    ]);
    expect(capturedBody.tools).toBeUndefined(); // sem tools no request → nunca manda o campo
    expect(capturedBody.max_completion_tokens).toBe(baseRequest().maxOutputTokens);
    expect(capturedBody.max_tokens).toBeUndefined(); // nunca o nome depreciado — ver nota da Fase 3.5B em llm_provider_openai.ts
  });

  test("tools presentes → monta o array no formato function-calling, com tool_choice", async () => {
    let capturedBody: Record<string, unknown> = {};
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (_url: string, init: RequestInit) => {
      capturedBody = JSON.parse(init.body as string);
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "oi" } }] }) };
    });

    const client = new OpenAiToolCallingClient("fake_key");
    await client.chat(
      baseRequest({
        tools: [{ name: "consultar_catalogo", description: "consulta catálogo", jsonSchema: { type: "object", properties: {}, additionalProperties: false } }],
      })
    );

    expect(capturedBody.tools).toEqual([{ type: "function", function: { name: "consultar_catalogo", description: "consulta catálogo", parameters: { type: "object", properties: {}, additionalProperties: false } } }]);
    expect(capturedBody.tool_choice).toBe("auto");
  });

  test("toolChoice:'none' é traduzido para 'none'", async () => {
    let capturedBody: Record<string, unknown> = {};
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (_url: string, init: RequestInit) => {
      capturedBody = JSON.parse(init.body as string);
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "oi" } }] }) };
    });
    const client = new OpenAiToolCallingClient("fake_key");
    await client.chat(baseRequest({ tools: [{ name: "x", description: "x", jsonSchema: {} }], toolChoice: "none" }));
    expect(capturedBody.tool_choice).toBe("none");
  });
});

describe("OpenAiToolCallingClient — resposta com tool_calls", () => {
  test("parseia tool_calls com id/nome/argumentos (JSON desserializado)", async () => {
    mockFetchOnce(() => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "consultar_catalogo", arguments: '{"categoria":"caixas"}' } }] } }],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
        model: "gpt-6-luna",
      }),
    }));
    const client = new OpenAiToolCallingClient("fake_key");
    const result = await client.chat(baseRequest());
    expect(result.ok).toBe(true);
    expect(result.toolCalls).toEqual([{ id: "call_1", toolName: "consultar_catalogo", arguments: { categoria: "caixas" } }]);
    expect(result.usage).toEqual({ inputTokens: 100, outputTokens: 20, reasoningTokens: null, cachedInputTokens: null });
  });

  test("Fase 3.5E: finish_reason e reasoning_tokens são parseados e propagados — normalizados (stop/length/tool_calls/content_filter/unknown)", async () => {
    mockFetchOnce(() => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: "Olá!" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 50, completion_tokens: 20, completion_tokens_details: { reasoning_tokens: 15 } },
        model: "gpt-5-mini",
      }),
    }));
    const client = new OpenAiToolCallingClient("fake_key");
    const result = await client.chat(baseRequest());
    expect(result.finishReason).toBe("stop");
    expect(result.usage.reasoningTokens).toBe(15);
  });

  test("Fase 3.5E — achado real: finish_reason:'length' com content:null e sem tool_calls (orçamento de tokens esgotado em raciocínio) é parseado fielmente, nunca mascarado como 'stop'", async () => {
    mockFetchOnce(() => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: null }, finish_reason: "length" }],
        usage: { prompt_tokens: 1124, completion_tokens: 1000, completion_tokens_details: { reasoning_tokens: 1000 } },
        model: "gpt-5-mini",
      }),
    }));
    const client = new OpenAiToolCallingClient("fake_key");
    const result = await client.chat(baseRequest());
    expect(result.ok).toBe(true); // a chamada HTTP em si foi aceita — a invalidade é do CONTEÚDO, nunca um erro de transporte
    expect(result.text).toBeNull();
    expect(result.finishReason).toBe("length");
    expect(result.usage.reasoningTokens).toBe(1000);
  });

  test("finish_reason desconhecido/não mapeado → 'unknown', nunca presumido como 'stop'", async () => {
    mockFetchOnce(() => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "oi" }, finish_reason: "algo_novo_da_api" }] }) }));
    const client = new OpenAiToolCallingClient("fake_key");
    const result = await client.chat(baseRequest());
    expect(result.finishReason).toBe("unknown");
  });

  test("finish_reason ausente → null, nunca um valor inventado", async () => {
    mockFetchOnce(() => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "oi" } }] }) }));
    const client = new OpenAiToolCallingClient("fake_key");
    const result = await client.chat(baseRequest());
    expect(result.finishReason).toBeNull();
  });

  test("argumentos não são JSON válido → nunca lança, marca como inválido para o chamador tratar", async () => {
    mockFetchOnce(() => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { tool_calls: [{ id: "call_x", type: "function", function: { name: "t", arguments: "{isso nao e json" } }] } }] }),
    }));
    const client = new OpenAiToolCallingClient("fake_key");
    const result = await client.chat(baseRequest());
    expect(result.ok).toBe(true);
    expect((result.toolCalls[0].arguments as Record<string, unknown>).__invalid_json__).toBeDefined();
  });
});

describe("OpenAiToolCallingClient — erros normalizados", () => {
  test("401 → AUTH_REJECTED", async () => {
    mockFetchOnce(() => ({ ok: false, status: 401 }));
    const r = await new OpenAiToolCallingClient("fake_key").chat(baseRequest());
    expect(r.ok).toBe(false);
    expect(r.errorCode).toBe("AUTH_REJECTED");
  });

  test("429 → RATE_LIMITED", async () => {
    mockFetchOnce(() => ({ ok: false, status: 429 }));
    const r = await new OpenAiToolCallingClient("fake_key").chat(baseRequest());
    expect(r.errorCode).toBe("RATE_LIMITED");
  });

  test("500 → PROVIDER_UNAVAILABLE", async () => {
    mockFetchOnce(() => ({ ok: false, status: 500 }));
    const r = await new OpenAiToolCallingClient("fake_key").chat(baseRequest());
    expect(r.errorCode).toBe("PROVIDER_UNAVAILABLE");
  });

  test("timeout (AbortError) → TIMEOUT", async () => {
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
      const e = new Error("aborted");
      e.name = "AbortError";
      throw e;
    });
    const r = await new OpenAiToolCallingClient("fake_key", 10).chat(baseRequest());
    expect(r.errorCode).toBe("TIMEOUT");
  });

  test("FRENTE 2 (rodada 'fechamento de confiabilidade', 2026-12-04) — request.timeoutMs, quando presente, substitui o padrão do construtor (nunca o contrário)", async () => {
    jest.useFakeTimers();
    let aborted = false;
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn((_url: string, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        (init.signal as AbortSignal).addEventListener("abort", () => {
          aborted = true;
          const e = new Error("aborted");
          e.name = "AbortError";
          reject(e);
        });
      });
    });

    // Construtor pede 30.000ms, mas o REQUEST pede só 5.000ms — a chamada
    // precisa abortar em 5s (o teto do request), nunca esperar os 30s do
    // construtor (comportamento antigo, achado real do 3º teste: o teto
    // fixo do construtor nunca respeitava o orçamento real do turno).
    const promise = new OpenAiToolCallingClient("fake_key", 30_000).chat(baseRequest({ timeoutMs: 5_000 }));
    jest.advanceTimersByTime(4_999);
    expect(aborted).toBe(false);
    jest.advanceTimersByTime(2);
    expect(aborted).toBe(true);
    const r = await promise;
    expect(r.errorCode).toBe("TIMEOUT");
    jest.useRealTimers();
  });

  test("FRENTE 2 — sem request.timeoutMs, o padrão do construtor continua valendo (nenhum caller existente é afetado)", async () => {
    jest.useFakeTimers();
    let aborted = false;
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn((_url: string, init: RequestInit) => {
      return new Promise((_resolve, reject) => {
        (init.signal as AbortSignal).addEventListener("abort", () => {
          aborted = true;
          const e = new Error("aborted");
          e.name = "AbortError";
          reject(e);
        });
      });
    });

    const promise = new OpenAiToolCallingClient("fake_key", 30_000).chat(baseRequest());
    jest.advanceTimersByTime(29_999);
    expect(aborted).toBe(false);
    jest.advanceTimersByTime(2);
    expect(aborted).toBe(true);
    await promise;
    jest.useRealTimers();
  });

  test("erro de rede genérico → PROVIDER_UNAVAILABLE, nunca lança", async () => {
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
      throw new Error("ECONNRESET");
    });
    const r = await new OpenAiToolCallingClient("fake_key").chat(baseRequest());
    expect(r.ok).toBe(false);
    expect(r.errorCode).toBe("PROVIDER_UNAVAILABLE");
  });

  test("resposta sem choices → INVALID_RESPONSE", async () => {
    mockFetchOnce(() => ({ ok: true, status: 200, json: async () => ({ choices: [] }) }));
    const r = await new OpenAiToolCallingClient("fake_key").chat(baseRequest());
    expect(r.errorCode).toBe("INVALID_RESPONSE");
  });
});
