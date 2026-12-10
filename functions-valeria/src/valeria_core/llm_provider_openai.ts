/**
 * llm_provider_openai.ts — Fase 3.2 (2026-10-21).
 *
 * Adaptador OpenAI para `LlmToolCallingClient` — usa o endpoint Chat
 * Completions (`POST /v1/chat/completions`) com tool-calling, o contrato
 * estável e documentado publicamente para isso. Nenhum nome de modelo é
 * fixado aqui — `model` vem sempre de `LlmChatRequest.model` (resolvido
 * por configuração, nunca hardcoded — requisito explícito da Fase 3.2:
 * "não presumir disponibilidade de um modelo sem verificação").
 *
 * Decisão deliberada: `fetch` nativo (Node 22, já usado para a Graph API
 * da Meta neste mesmo codebase) em vez do pacote `openai` oficial — evita
 * uma dependência nova, sua própria superfície de versionamento/breaking
 * changes, e nada aqui precisa de recursos além de tool-calling via REST
 * (já coberto pelo contrato documentado). Reavaliar só se uma necessidade
 * real (streaming, Assistants API, etc.) justificar o SDK completo.
 *
 * NENHUMA chamada real acontece nesta fase — este arquivo só é exercitado
 * por testes com `fetch` mockado.
 */
import type { LlmChatRequest, LlmChatResult, LlmFinishReason, LlmMessage, LlmToolCallingClient, LlmToolCallRequest } from "./llm_tool_calling_client";

const OPENAI_API_BASE = "https://api.openai.com/v1";

interface OpenAiToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

type OpenAiContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string; detail: "auto" } };

interface OpenAiChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | OpenAiContentPart[] | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

/**
 * Rodada "visão e briefing comercial" (2026-10-28) — quando `m.images`
 * está presente (só role:"user"), o `content` vira o formato multimodal
 * (array de partes) exigido pela API de visão da OpenAI, nunca mais uma
 * string simples SÓ PARA essa mensagem específica — todas as outras
 * mensagens da mesma conversa continuam com `content` string, formato
 * inalterado (compatibilidade 100% preservada: nenhum teste/caminho
 * existente que nunca usa `images` muda de comportamento).
 */
function toOpenAiMessages(messages: LlmMessage[]): OpenAiChatMessage[] {
  return messages.map((m) => {
    if (m.role === "tool") {
      return { role: "tool", content: m.text ?? "", tool_call_id: m.toolCallId ?? "" };
    }
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: "assistant",
        content: m.text,
        tool_calls: m.toolCalls.map((tc) => ({ id: tc.id, type: "function" as const, function: { name: tc.toolName, arguments: JSON.stringify(tc.arguments) } })),
      };
    }
    if (m.role === "user" && m.images && m.images.length > 0) {
      const parts: OpenAiContentPart[] = [{ type: "text", text: m.text ?? "" }, ...m.images.map((img) => ({ type: "image_url" as const, image_url: { url: img.url, detail: "auto" as const } }))];
      return { role: "user", content: parts };
    }
    return { role: m.role, content: m.text ?? "" };
  });
}

function toOpenAiTools(tools: LlmChatRequest["tools"]): Array<Record<string, unknown>> {
  return tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.jsonSchema } }));
}

/** FASE 3.5E — normaliza `finish_reason` da OpenAI para o tipo neutro. Nunca lança nem assume "stop" quando o valor é desconhecido/ausente (fail-visible, nunca mascara um corte real como conclusão normal). */
function mapOpenAiFinishReason(raw: string | undefined | null): LlmFinishReason | null {
  switch (raw) {
    case "stop":
      return "stop";
    case "length":
      return "length";
    case "tool_calls":
      return "tool_calls";
    case "content_filter":
      return "content_filter";
    case undefined:
    case null:
      return null;
    default:
      return "unknown";
  }
}

function parseToolCalls(toolCalls: OpenAiToolCall[] | undefined): LlmToolCallRequest[] {
  if (!toolCalls) return [];
  const parsed: LlmToolCallRequest[] = [];
  for (const tc of toolCalls) {
    let args: unknown;
    try {
      args = JSON.parse(tc.function.arguments);
    } catch {
      // Argumentos não são JSON válido — nunca lança; meta_brain_llm.ts trata
      // isso como uma chamada de ferramenta inválida (igual argumentos errados).
      args = { __invalid_json__: tc.function.arguments };
    }
    parsed.push({ id: tc.id, toolName: tc.function.name, arguments: args });
  }
  return parsed;
}

export class OpenAiToolCallingClient implements LlmToolCallingClient {
  readonly providerName = "openai";
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly apiBase: string;

  /**
   * ValerIA Core (2026-12-08) — `apiBase` opcional, padrão inalterado
   * (`https://api.openai.com/v1`). Existe SÓ para que o E2E do Emulator
   * aponte para um servidor OpenAI-compatível LOCAL (nenhuma chamada paga)
   * — o adaptador web só aceita sobrescrever quando FUNCTIONS_EMULATOR=true
   * (ver web_channel/web_llm_wiring.ts). Nunca muda o comportamento de quem
   * não passa o parâmetro.
   */
  constructor(apiKey: string, timeoutMs = 30_000, apiBase: string = OPENAI_API_BASE) {
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
    this.apiBase = apiBase.replace(/\/$/, "");
  }

  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    const startedAt = Date.now();
    const controller = new AbortController();
    // FRENTE 2 (rodada "fechamento de confiabilidade", 2026-12-04) —
    // achado real do 3º teste: esta chamada abortava sempre aos 30.000ms
    // fixos (padrão do construtor), mesmo quando o TURNO ainda tinha
    // orçamento de parede disponível (`BrainLimits.maxWallClockMs`,
    // meta_brain_llm.ts) — matando uma chamada que só precisava de mais
    // alguns segundos para terminar. `request.timeoutMs`, quando presente,
    // é o teto já calculado pelo chamador a partir do tempo restante do
    // turno — sempre usado no lugar do padrão fixo. Nunca cria um teto
    // MAIOR que o padrão por conta própria: só respeita o que o chamador
    // decidiu ser seguro.
    const effectiveTimeoutMs = request.timeoutMs ?? this.timeoutMs;
    const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);

    const body: Record<string, unknown> = {
      model: request.model,
      messages: toOpenAiMessages(request.messages),
      // Fase 3.5B (2026-10-21) — achado de compatibilidade confirmado pela
      // documentação oficial (developers.openai.com/api/docs/api-reference/chat/create):
      // `max_tokens` está DEPRECIADO em favor de `max_completion_tokens`
      // para modelos de raciocínio (gpt-5-mini é um deles — tem
      // `reasoning_effort`/tokens de raciocínio). Nunca usar o nome antigo
      // aqui, mesmo que ainda seja aceito por modelos mais antigos — este
      // adaptador já assume a nomenclatura atual.
      max_completion_tokens: request.maxOutputTokens,
    };
    // GPT-6 (doc oficial do modelo, 2026-12-10): no Chat Completions, gpt-6-luna só faz function calling com
    // reasoning_effort "none"; gpt-6.1-terra exige a Responses API para ferramentas. A regra fica AQUI (um lugar),
    // para nenhum chamador conseguir enviar uma combinação que a API recusa.
    const effort = effectiveReasoningEffort(request.model, request.reasoningEffort, request.tools.length > 0);
    if (effort === "REQUIRES_RESPONSES_API") {
      clearTimeout(timer);
      return { ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: request.model, latencyMs: 0, errorCode: "INVALID_RESPONSE", errorMessage: "MODELO_EXIGE_RESPONSES_API_PARA_FERRAMENTAS" };
    }
    if (effort) body.reasoning_effort = effort;
    if (request.tools.length > 0) {
      body.tools = toOpenAiTools(request.tools);
      body.tool_choice = request.toolChoice === "none" ? "none" : "auto";
    }

    try {
      const res = await fetch(`${this.apiBase}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const latencyMs = Date.now() - startedAt;

      if (res.status === 401 || res.status === 403) {
        return { ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: request.model, latencyMs, errorCode: "AUTH_REJECTED", errorMessage: "OPENAI_AUTH_REJECTED" };
      }
      if (res.status === 429) {
        return { ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: request.model, latencyMs, errorCode: "RATE_LIMITED", errorMessage: "OPENAI_RATE_LIMITED" };
      }
      if (res.status >= 500) {
        return { ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: request.model, latencyMs, errorCode: "PROVIDER_UNAVAILABLE", errorMessage: `OPENAI_SERVER_ERROR:${res.status}` };
      }
      if (!res.ok) {
        const bodyText = await res.text().catch(() => "");
        return { ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: request.model, latencyMs, errorCode: "INVALID_RESPONSE", errorMessage: `OPENAI_REJECTED:${res.status}:${bodyText.slice(0, 200)}` };
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null; tool_calls?: OpenAiToolCall[] }; finish_reason?: string | null }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number }; prompt_tokens_details?: { cached_tokens?: number } };
        model?: string;
      };
      const choice = data.choices?.[0];
      if (!choice) {
        return { ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: request.model, latencyMs, errorCode: "INVALID_RESPONSE", errorMessage: "OPENAI_SEM_CHOICES" };
      }

      const finishReason = mapOpenAiFinishReason(choice.finish_reason);
      const reasoningTokens = data.usage?.completion_tokens_details?.reasoning_tokens ?? null;
      if (finishReason === "length" && !choice.message?.content && !(choice.message?.tool_calls?.length)) {
        // Achado real da Fase 3.5D: modelos de raciocínio (ex.: gpt-5-mini)
        // podem consumir todo o orçamento de max_completion_tokens em
        // tokens de raciocínio internos, sem sobrar nada para o texto
        // visível NEM para uma chamada de ferramenta — nunca mascarado
        // como uma resposta "stop" normal.
        console.warn(`[llm_provider_openai] finish_reason="length" sem texto nem tool_calls — orçamento de tokens provavelmente esgotado em raciocínio interno (reasoningTokens=${reasoningTokens ?? "desconhecido"}, maxOutputTokens=${request.maxOutputTokens}).`);
      }

      return {
        ok: true,
        text: choice.message?.content ?? null,
        toolCalls: parseToolCalls(choice.message?.tool_calls),
        usage: { inputTokens: data.usage?.prompt_tokens ?? null, outputTokens: data.usage?.completion_tokens ?? null, reasoningTokens, cachedInputTokens: data.usage?.prompt_tokens_details?.cached_tokens ?? null },
        model: data.model ?? request.model,
        latencyMs,
        errorCode: null,
        errorMessage: null,
        finishReason,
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
        errorMessage: isAbort ? "OPENAI_TIMEOUT" : "OPENAI_NETWORK_ERROR",
      };
    }
  }
}


/**
 * Esforço de raciocínio efetivo por modelo (Chat Completions):
 *  - gpt-6-luna: com ferramentas → SEMPRE "none" (única combinação aceita pela API); sem ferramentas, "minimal" vira "none".
 *  - gpt-6.1-terra: com ferramentas → não suportado no Chat Completions (exige Responses API) → bloqueado antes da rede.
 *  - demais modelos: o valor pedido, sem alteração.
 */
export function effectiveReasoningEffort(model: string, requested: string | undefined, hasTools: boolean): string | undefined | "REQUIRES_RESPONSES_API" {
  if (/^gpt-6\.1-terra/.test(model) && hasTools) return "REQUIRES_RESPONSES_API";
  if (/^gpt-6/.test(model)) {
    if (/^gpt-6-luna/.test(model) && hasTools) return "none";
    return requested === "minimal" ? "none" : requested;
  }
  return requested;
}
