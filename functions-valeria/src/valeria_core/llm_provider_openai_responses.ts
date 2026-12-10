/**
 * valeria_core/llm_provider_openai_responses.ts — adaptador da Responses API da OpenAI (POST /v1/responses).
 *
 * Preparado para o GPT-6.1 Terra (2026-12-10): a doc oficial exige a Responses API para ferramentas no Terra. Mesmo
 * contrato `LlmToolCallingClient` do adaptador Chat Completions — o motor de conversa, o cost guard e as ferramentas
 * não mudam. `store: false`: nada da conversa fica guardado na OpenAI; o histórico é sempre reenviado por nós.
 *
 * Mapeamento:
 *  - system → `instructions` (concatenado);
 *  - user/assistant (texto) → item de mensagem; imagens do usuário → `input_image`;
 *  - assistant com toolCalls → itens `function_call` (call_id, name, arguments JSON);
 *  - tool → `function_call_output` (call_id, output);
 *  - saída: `output_text` vira texto; `function_call` vira toolCalls; `status: incomplete` por
 *    `max_output_tokens` vira finishReason "length".
 */
import type { LlmChatRequest, LlmChatResult, LlmFinishReason, LlmMessage, LlmToolCallRequest, LlmToolCallingClient } from "./llm_tool_calling_client";
import { registeredModel } from "./model_registry";

const OPENAI_API_BASE = "https://api.openai.com/v1";

type InputItem = Record<string, unknown>;

export function toResponsesInput(messages: LlmMessage[]): { instructions: string | undefined; input: InputItem[] } {
  const sys: string[] = [];
  const input: InputItem[] = [];
  for (const m of messages) {
    if (m.role === "system") { if (m.text) sys.push(m.text); continue; }
    if (m.role === "tool") { input.push({ type: "function_call_output", call_id: m.toolCallId ?? "", output: m.text ?? "" }); continue; }
    if (m.role === "assistant") {
      if (m.text) input.push({ role: "assistant", content: m.text });
      for (const tc of m.toolCalls ?? []) input.push({ type: "function_call", call_id: tc.id, name: tc.toolName, arguments: typeof tc.arguments === "string" ? tc.arguments : JSON.stringify(tc.arguments ?? {}) });
      continue;
    }
    if (m.images && m.images.length) {
      input.push({ role: "user", content: [...(m.text ? [{ type: "input_text", text: m.text }] : []), ...m.images.map((i) => ({ type: "input_image", image_url: i.url }))] });
    } else {
      input.push({ role: "user", content: m.text ?? "" });
    }
  }
  return { instructions: sys.length ? sys.join("\n\n") : undefined, input };
}

interface ResponsesOutputItem { type?: string; content?: Array<{ type?: string; text?: string }>; call_id?: string; name?: string; arguments?: string }
interface ResponsesBody {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: ResponsesOutputItem[];
  usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } };
  model?: string;
}

export function parseResponsesOutput(data: ResponsesBody): { text: string | null; toolCalls: LlmToolCallRequest[]; finishReason: LlmFinishReason } {
  const texts: string[] = [];
  const toolCalls: LlmToolCallRequest[] = [];
  for (const it of data.output ?? []) {
    if (it.type === "message") for (const c of it.content ?? []) { if (c.type === "output_text" && c.text) texts.push(c.text); }
    if (it.type === "function_call" && it.name) {
      let args: unknown = {};
      try { args = it.arguments ? JSON.parse(it.arguments) : {}; } catch { args = { __invalid_json__: it.arguments }; }
      toolCalls.push({ id: it.call_id ?? `call_${toolCalls.length}`, toolName: it.name, arguments: args });
    }
  }
  const finishReason: LlmFinishReason = data.status === "incomplete"
    ? (data.incomplete_details?.reason === "max_output_tokens" ? "length" : data.incomplete_details?.reason === "content_filter" ? "content_filter" : "unknown")
    : toolCalls.length ? "tool_calls" : "stop";
  return { text: texts.length ? texts.join("") : null, toolCalls, finishReason };
}

export class OpenAiResponsesClient implements LlmToolCallingClient {
  readonly providerName = "openai_responses";
  private readonly apiBase: string;
  constructor(private readonly apiKey: string, private readonly timeoutMs = 30_000, apiBase: string = OPENAI_API_BASE) {
    this.apiBase = apiBase.replace(/\/$/, "");
  }

  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    const startedAt = Date.now();
    const fail = (errorCode: LlmChatResult["errorCode"], errorMessage: string): LlmChatResult => ({ ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: request.model, latencyMs: Date.now() - startedAt, errorCode, errorMessage });
    const { instructions, input } = toResponsesInput(request.messages);
    const reg = registeredModel(request.model);
    const effort = request.tools.length && reg ? (request.reasoningEffort && request.reasoningEffort !== "minimal" ? request.reasoningEffort : reg.effortWithTools) : request.reasoningEffort;
    const body: Record<string, unknown> = { model: request.model, input, max_output_tokens: request.maxOutputTokens, store: false };
    if (instructions) body.instructions = instructions;
    if (effort) body.reasoning = { effort };
    if (request.tools.length) {
      body.tools = request.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.jsonSchema, strict: false }));
      body.tool_choice = request.toolChoice === "none" ? "none" : "auto";
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), request.timeoutMs ?? this.timeoutMs);
    try {
      const res = await fetch(`${this.apiBase}/responses`, { method: "POST", headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctrl.signal });
      clearTimeout(timer);
      if (res.status === 401 || res.status === 403) return fail("AUTH_REJECTED", "OPENAI_AUTH_REJECTED");
      if (res.status === 429) return fail("RATE_LIMITED", "OPENAI_RATE_LIMITED");
      if (res.status >= 500) return fail("PROVIDER_UNAVAILABLE", `OPENAI_SERVER_ERROR:${res.status}`);
      if (!res.ok) { const t = await res.text().catch(() => ""); return fail("INVALID_RESPONSE", `OPENAI_REJECTED:${res.status}:${t.slice(0, 200)}`); }
      const data = (await res.json()) as ResponsesBody;
      if (!Array.isArray(data.output)) return fail("INVALID_RESPONSE", "OPENAI_SEM_OUTPUT");
      const out = parseResponsesOutput(data);
      return {
        ok: true, text: out.text, toolCalls: out.toolCalls, finishReason: out.finishReason,
        usage: { inputTokens: data.usage?.input_tokens ?? null, outputTokens: data.usage?.output_tokens ?? null, reasoningTokens: data.usage?.output_tokens_details?.reasoning_tokens ?? null, cachedInputTokens: data.usage?.input_tokens_details?.cached_tokens ?? null },
        model: data.model ?? request.model, latencyMs: Date.now() - startedAt, errorCode: null, errorMessage: null,
      };
    } catch (e) {
      clearTimeout(timer);
      return (e as Error).name === "AbortError" ? fail("TIMEOUT", "OPENAI_TIMEOUT") : fail("PROVIDER_UNAVAILABLE", "OPENAI_NETWORK_ERROR");
    }
  }
}

/** Escolhe o adaptador pela API que o modelo exige (registro). Modelo fora do registro → Chat Completions (o cost guard decide). */
export class RoutingOpenAiClient implements LlmToolCallingClient {
  readonly providerName = "openai_routing";
  constructor(private readonly chatClient: LlmToolCallingClient, private readonly responsesClient: LlmToolCallingClient) {}
  chat(request: LlmChatRequest): Promise<LlmChatResult> {
    return registeredModel(request.model)?.api === "responses" ? this.responsesClient.chat(request) : this.chatClient.chat(request);
  }
}
