/** Adaptador Responses API (preparação do GPT-6.1 Terra) + seleção de modelos homologados. fetch mockado; nada real. */
import { OpenAiResponsesClient, RoutingOpenAiClient, parseResponsesOutput, toResponsesInput } from "../valeria_core/llm_provider_openai_responses";
import { homologatedModels, resolveActiveModel } from "../valeria_core/model_registry";
import { parseWebConfig } from "../web_channel/web_config";
import type { LlmChatRequest, LlmChatResult, LlmToolCallingClient } from "../valeria_core/llm_tool_calling_client";

const tool = { name: "buscar_produtos", description: "busca", jsonSchema: { type: "object", properties: { q: { type: "string" } } } };
const req = (o: Partial<LlmChatRequest> = {}): LlmChatRequest => ({ model: "gpt-6.1-terra", messages: [{ role: "system", text: "Você é a ValerIA." }, { role: "user", text: "quero um porta vinho" }], tools: [tool], toolChoice: "auto", maxOutputTokens: 500, ...o });
function mock(body: unknown, status = 200) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (url: string, init: RequestInit) => { calls.push({ url, body: JSON.parse(String(init.body)) }); return { ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) }; });
  return calls;
}

describe("Responses API — pedido", () => {
  test("system vira instructions; ferramentas no formato Responses; store false; esforço do registro com ferramentas", async () => {
    const calls = mock({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "oi" }] }], usage: { input_tokens: 10, output_tokens: 2 } });
    await new OpenAiResponsesClient("k").chat(req());
    const b = calls[0].body;
    expect(calls[0].url).toBe("https://api.openai.com/v1/responses");
    expect(b.instructions).toBe("Você é a ValerIA."); expect(b.store).toBe(false); expect(b.max_output_tokens).toBe(500);
    expect(b.tools).toEqual([{ type: "function", name: "buscar_produtos", description: "busca", parameters: tool.jsonSchema, strict: false }]);
    expect(b.reasoning).toEqual({ effort: "low" });
    expect(b.input).toEqual([{ role: "user", content: "quero um porta vinho" }]);
  });
  test("histórico com chamada de ferramenta e resultado vira function_call + function_call_output", () => {
    const { input } = toResponsesInput([{ role: "user", text: "a" }, { role: "assistant", text: null, toolCalls: [{ id: "c1", toolName: "buscar_produtos", arguments: { q: "vinho" } }] }, { role: "tool", text: "{\"ok\":true}", toolCallId: "c1" }]);
    expect(input).toEqual([{ role: "user", content: "a" }, { type: "function_call", call_id: "c1", name: "buscar_produtos", arguments: "{\"q\":\"vinho\"}" }, { type: "function_call_output", call_id: "c1", output: "{\"ok\":true}" }]);
  });
});

describe("Responses API — resposta", () => {
  test("function_call vira toolCalls; uso com cache e raciocínio", async () => {
    mock({ status: "completed", model: "gpt-6.1-terra-2026-12-01", output: [{ type: "reasoning" }, { type: "function_call", call_id: "c9", name: "buscar_produtos", arguments: "{\"q\":\"vinho\"}" }], usage: { input_tokens: 1000, output_tokens: 50, input_tokens_details: { cached_tokens: 600 }, output_tokens_details: { reasoning_tokens: 20 } } });
    const r = await new OpenAiResponsesClient("k").chat(req());
    expect(r.ok).toBe(true); expect(r.finishReason).toBe("tool_calls");
    expect(r.toolCalls).toEqual([{ id: "c9", toolName: "buscar_produtos", arguments: { q: "vinho" } }]);
    expect(r.usage).toEqual({ inputTokens: 1000, outputTokens: 50, reasoningTokens: 20, cachedInputTokens: 600 });
  });
  test("incompleto por limite de saída → length; JSON inválido nos argumentos é marcado", () => {
    expect(parseResponsesOutput({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] }).finishReason).toBe("length");
    expect(parseResponsesOutput({ status: "completed", output: [{ type: "function_call", name: "x", arguments: "{" }] }).toolCalls[0].arguments).toEqual({ __invalid_json__: "{" });
  });
  test("erros normalizados", async () => {
    mock({}, 401); expect((await new OpenAiResponsesClient("k").chat(req())).errorCode).toBe("AUTH_REJECTED");
    mock({}, 429); expect((await new OpenAiResponsesClient("k").chat(req())).errorCode).toBe("RATE_LIMITED");
    mock({ sem: "output" }); expect((await new OpenAiResponsesClient("k").chat(req())).errorCode).toBe("INVALID_RESPONSE");
  });
});

describe("roteamento e modelos homologados", () => {
  const fake = (name: string): LlmToolCallingClient & { n: number } => ({ providerName: name, n: 0, async chat() { this.n++; return { ok: true } as LlmChatResult; } });
  test("Terra vai para Responses; Luna para Chat Completions", async () => {
    const c = fake("chat"), r = fake("resp"); const router = new RoutingOpenAiClient(c, r);
    await router.chat(req({ model: "gpt-6.1-terra" })); await router.chat(req({ model: "gpt-6-luna" }));
    expect(r.n).toBe(1); expect(c.n).toBe(1);
  });
  test("lista homologada só aceita modelos registrados com preço; vazia → padrão", () => {
    expect(homologatedModels(["gpt-6-luna", "gpt-4o-mini", "gpt-6.1-terra"])).toEqual(["gpt-6-luna", "gpt-6.1-terra"]);
    expect(homologatedModels([])).toEqual(["gpt-6-luna"]); expect(homologatedModels("x")).toEqual(["gpt-6-luna"]);
  });
  test("Terra NÃO é selecionável na config padrão (não ativado em produção)", () => {
    expect(parseWebConfig({ model: "gpt-6.1-terra" }).model).toBe("gpt-6-luna");
    expect(resolveActiveModel("gpt-6.1-terra", ["gpt-6-luna"])).toBe("gpt-6-luna");
  });
  test("depois de homologado pela administração, a troca é só de configuração", () => {
    const cfg = parseWebConfig({ model: "gpt-6.1-terra", modelosHomologados: ["gpt-6-luna", "gpt-6.1-terra"] });
    expect(cfg.model).toBe("gpt-6.1-terra"); expect(cfg.modelosHomologados).toEqual(["gpt-6-luna", "gpt-6.1-terra"]);
  });
});
