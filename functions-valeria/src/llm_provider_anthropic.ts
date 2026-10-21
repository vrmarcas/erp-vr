/**
 * llm_provider_anthropic.ts — Fase 3.2 (2026-10-21).
 *
 * Adaptador Anthropic para `LlmToolCallingClient` — usa a Messages API
 * (`POST /v1/messages`) com tool use, o contrato estável e documentado
 * publicamente para isso. `system` é um campo de NÍVEL SUPERIOR na
 * Anthropic (nunca uma mensagem com role "system" dentro do array
 * `messages` — diferença real de formato em relação à OpenAI, por isso
 * esta tradução existe). Nenhum nome de modelo é fixado aqui — vem sempre
 * de `LlmChatRequest.model`.
 *
 * Mesma decisão de `llm_provider_openai.ts`: `fetch` nativo em vez do
 * SDK `@anthropic-ai/sdk`, para não introduzir uma dependência nova sem
 * necessidade (tool-calling via REST já é suficiente aqui).
 *
 * NENHUMA chamada real acontece nesta fase.
 */
import type { LlmChatRequest, LlmChatResult, LlmFinishReason, LlmMessage, LlmToolCallingClient, LlmToolCallRequest } from "./llm_tool_calling_client";

/** FASE 3.5E — normaliza `stop_reason` da Anthropic para o tipo neutro, mesmo espírito de mapOpenAiFinishReason (llm_provider_openai.ts). */
function mapAnthropicStopReason(raw: string | undefined | null): LlmFinishReason | null {
  switch (raw) {
    case "end_turn":
    case "stop_sequence":
      return "stop";
    case "max_tokens":
      return "length";
    case "tool_use":
      return "tool_calls";
    case undefined:
    case null:
      return null;
    default:
      return "unknown";
  }
}

const ANTHROPIC_API_BASE = "https://api.anthropic.com/v1";
const ANTHROPIC_API_VERSION = "2023-06-01"; // header obrigatório da Messages API, documentado e estável

type AnthropicContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string };

interface AnthropicMessage {
  role: "user" | "assistant";
  content: AnthropicContentBlock[];
}

/**
 * Anthropic não tem role "tool" — um resultado de ferramenta é uma
 * mensagem "user" com um bloco `tool_result`. Mensagens consecutivas do
 * mesmo role puro (vários resultados de ferramenta seguidos) precisam
 * ser agrupadas num único bloco "user" — a API rejeita roles repetidos
 * consecutivos.
 */
function toAnthropicMessages(messages: LlmMessage[]): { system: string | null; messages: AnthropicMessage[] } {
  let system: string | null = null;
  const result: AnthropicMessage[] = [];

  for (const m of messages) {
    if (m.role === "system") {
      system = system ? `${system}\n\n${m.text ?? ""}` : m.text ?? "";
      continue;
    }
    if (m.role === "tool") {
      const block: AnthropicContentBlock = { type: "tool_result", tool_use_id: m.toolCallId ?? "", content: m.text ?? "" };
      const last = result[result.length - 1];
      if (last && last.role === "user") last.content.push(block);
      else result.push({ role: "user", content: [block] });
      continue;
    }
    const blocks: AnthropicContentBlock[] = [];
    if (m.text) blocks.push({ type: "text", text: m.text });
    if (m.role === "assistant" && m.toolCalls) {
      for (const tc of m.toolCalls) blocks.push({ type: "tool_use", id: tc.id, name: tc.toolName, input: tc.arguments });
    }
    result.push({ role: m.role as "user" | "assistant", content: blocks });
  }

  return { system, messages: result };
}

function toAnthropicTools(tools: LlmChatRequest["tools"]): Array<Record<string, unknown>> {
  return tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.jsonSchema }));
}

export class AnthropicToolCallingClient implements LlmToolCallingClient {
  readonly providerName = "anthropic";
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(apiKey: string, timeoutMs = 30_000) {
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    const { system, messages } = toAnthropicMessages(request.messages);
    const body: Record<string, unknown> = {
      model: request.model,
      max_tokens: request.maxOutputTokens,
      messages,
    };
    if (system) body.system = system;
    if (request.tools.length > 0) {
      body.tools = toAnthropicTools(request.tools);
      body.tool_choice = request.toolChoice === "none" ? { type: "none" } : { type: "auto" };
    }

    try {
      const res = await fetch(`${ANTHROPIC_API_BASE}/messages`, {
        method: "POST",
        headers: { "x-api-key": this.apiKey, "anthropic-version": ANTHROPIC_API_VERSION, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const latencyMs = Date.now() - startedAt;

      if (res.status === 401 || res.status === 403) {
        return { ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: request.model, latencyMs, errorCode: "AUTH_REJECTED", errorMessage: "ANTHROPIC_AUTH_REJECTED" };
      }
      if (res.status === 429) {
        return { ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: request.model, latencyMs, errorCode: "RATE_LIMITED", errorMessage: "ANTHROPIC_RATE_LIMITED" };
      }
      if (res.status === 529 || res.status >= 500) {
        return { ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: request.model, latencyMs, errorCode: "PROVIDER_UNAVAILABLE", errorMessage: `ANTHROPIC_SERVER_ERROR:${res.status}` };
      }
      if (!res.ok) {
        const bodyText = await res.text().catch(() => "");
        return { ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: request.model, latencyMs, errorCode: "INVALID_RESPONSE", errorMessage: `ANTHROPIC_REJECTED:${res.status}:${bodyText.slice(0, 200)}` };
      }

      const data = (await res.json()) as {
        content?: AnthropicContentBlock[];
        usage?: { input_tokens?: number; output_tokens?: number };
        model?: string;
        stop_reason?: string | null;
      };

      let text: string | null = null;
      const toolCalls: LlmToolCallRequest[] = [];
      for (const block of data.content ?? []) {
        if (block.type === "text") text = (text ? text + "\n" : "") + block.text;
        else if (block.type === "tool_use") toolCalls.push({ id: block.id, toolName: block.name, arguments: block.input });
      }

      return {
        ok: true,
        text,
        toolCalls,
        usage: { inputTokens: data.usage?.input_tokens ?? null, outputTokens: data.usage?.output_tokens ?? null },
        model: data.model ?? request.model,
        latencyMs,
        errorCode: null,
        errorMessage: null,
        finishReason: mapAnthropicStopReason(data.stop_reason),
      };
    } catch (e) {
      clearTimeout(timer);
      const isAbort = (e as Error)?.name === "AbortError";
      return {
        ok: false,
        text: null,
        toolCalls: [],
        usage: { inputTokens: null, outputTokens: null },
        model: request.model,
        latencyMs: Date.now() - startedAt,
        errorCode: isAbort ? "TIMEOUT" : "PROVIDER_UNAVAILABLE",
        errorMessage: isAbort ? "ANTHROPIC_TIMEOUT" : "ANTHROPIC_NETWORK_ERROR",
      };
    }
  }
}
