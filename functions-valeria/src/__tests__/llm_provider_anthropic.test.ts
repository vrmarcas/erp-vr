/**
 * llm_provider_anthropic.test.ts — Fase 3.2. Testa a tradução de/para a
 * Messages API (incluindo a diferença real de formato: `system` é campo
 * de nível superior, nunca uma mensagem) — 100% com `fetch` mockado.
 */
import { AnthropicToolCallingClient } from "../llm_provider_anthropic";
import type { LlmChatRequest } from "../llm_tool_calling_client";

function baseRequest(overrides: Partial<LlmChatRequest> = {}): LlmChatRequest {
  return {
    model: "claude-haiku-5-5",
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

describe("AnthropicToolCallingClient — request shape", () => {
  test("system vira campo de nível superior, nunca uma mensagem dentro do array messages", async () => {
    let capturedBody: Record<string, unknown> = {};
    let capturedHeaders: Record<string, string> = {};
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, init: RequestInit) => {
      capturedBody = JSON.parse(init.body as string);
      capturedHeaders = init.headers as Record<string, string>;
      return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "oi" }] }) };
    });

    const client = new AnthropicToolCallingClient("fake_key");
    await client.chat(baseRequest({ model: "claude-sonnet-5-5" }));

    expect(capturedBody.system).toBe("Você é a Valéria.");
    expect(capturedBody.messages).toEqual([{ role: "user", content: [{ type: "text", text: "Olá, quero um orçamento" }] }]);
    expect(capturedBody.model).toBe("claude-sonnet-5-5");
    expect(capturedHeaders["x-api-key"]).toBe("fake_key");
    expect(capturedHeaders["anthropic-version"]).toBe("2023-06-01");
  });

  test("tools presentes → monta input_schema (nome diferente de 'parameters' da OpenAI)", async () => {
    let capturedBody: Record<string, unknown> = {};
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (_url: string, init: RequestInit) => {
      capturedBody = JSON.parse(init.body as string);
      return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "oi" }] }) };
    });
    const client = new AnthropicToolCallingClient("fake_key");
    await client.chat(baseRequest({ tools: [{ name: "consultar_catalogo", description: "consulta catálogo", jsonSchema: { type: "object" } }] }));
    expect(capturedBody.tools).toEqual([{ name: "consultar_catalogo", description: "consulta catálogo", input_schema: { type: "object" } }]);
    expect(capturedBody.tool_choice).toEqual({ type: "auto" });
  });

  test("histórico com assistant tool_use + resultado de ferramenta (role:'tool') vira bloco tool_result dentro de uma mensagem 'user'", async () => {
    let capturedBody: Record<string, unknown> = {};
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (_url: string, init: RequestInit) => {
      capturedBody = JSON.parse(init.body as string);
      return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: "oi" }] }) };
    });
    const client = new AnthropicToolCallingClient("fake_key");
    await client.chat({
      ...baseRequest(),
      messages: [
        { role: "system", text: "sys" },
        { role: "user", text: "quero uma caixa" },
        { role: "assistant", text: null, toolCalls: [{ id: "call_1", toolName: "consultar_catalogo", arguments: { categoria: "caixas" } }] },
        { role: "tool", text: '{"ok":true}', toolCallId: "call_1" },
      ],
    });
    const messages = capturedBody.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    expect(messages[1].content).toEqual([{ type: "tool_use", id: "call_1", name: "consultar_catalogo", input: { categoria: "caixas" } }]);
    expect(messages[2].content).toEqual([{ type: "tool_result", tool_use_id: "call_1", content: '{"ok":true}' }]);
  });
});

describe("AnthropicToolCallingClient — resposta com tool_use", () => {
  test("parseia blocos de texto e tool_use, acumula texto de múltiplos blocos", async () => {
    mockFetchOnce(() => ({
      ok: true,
      status: 200,
      json: async () => ({
        content: [
          { type: "text", text: "Vou consultar o catálogo." },
          { type: "tool_use", id: "toolu_1", name: "consultar_catalogo", input: { categoria: "caixas" } },
        ],
        usage: { input_tokens: 50, output_tokens: 15 },
        model: "claude-haiku-5-5",
      }),
    }));
    const client = new AnthropicToolCallingClient("fake_key");
    const result = await client.chat(baseRequest());
    expect(result.ok).toBe(true);
    expect(result.text).toBe("Vou consultar o catálogo.");
    expect(result.toolCalls).toEqual([{ id: "toolu_1", toolName: "consultar_catalogo", arguments: { categoria: "caixas" } }]);
    expect(result.usage).toEqual({ inputTokens: 50, outputTokens: 15 });
  });
});

describe("AnthropicToolCallingClient — erros normalizados", () => {
  test("401 → AUTH_REJECTED", async () => {
    mockFetchOnce(() => ({ ok: false, status: 401 }));
    const r = await new AnthropicToolCallingClient("fake_key").chat(baseRequest());
    expect(r.errorCode).toBe("AUTH_REJECTED");
  });

  test("429 → RATE_LIMITED", async () => {
    mockFetchOnce(() => ({ ok: false, status: 429 }));
    const r = await new AnthropicToolCallingClient("fake_key").chat(baseRequest());
    expect(r.errorCode).toBe("RATE_LIMITED");
  });

  test("529 (sobrecarregado, específico da Anthropic) → PROVIDER_UNAVAILABLE", async () => {
    mockFetchOnce(() => ({ ok: false, status: 529 }));
    const r = await new AnthropicToolCallingClient("fake_key").chat(baseRequest());
    expect(r.errorCode).toBe("PROVIDER_UNAVAILABLE");
  });

  test("timeout → TIMEOUT, nunca lança", async () => {
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
      const e = new Error("aborted");
      e.name = "AbortError";
      throw e;
    });
    const r = await new AnthropicToolCallingClient("fake_key", 10).chat(baseRequest());
    expect(r.errorCode).toBe("TIMEOUT");
  });
});
