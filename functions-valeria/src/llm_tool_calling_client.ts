/**
 * llm_tool_calling_client.ts — Fase 3.2 (2026-10-21).
 *
 * Representação INTERNA, neutra de provedor, de uma conversa com
 * tool-calling — nunca o formato cru de OpenAI nem de Anthropic. Os
 * adaptadores (`llm_provider_openai.ts`/`llm_provider_anthropic.ts`)
 * traduzem PARA este formato na entrada e DESTE formato na saída; nenhum
 * módulo de lógica comercial (`meta_brain_llm.ts`) conhece o formato
 * específico de nenhum provedor.
 *
 * Nenhum modelo é fixado aqui — `model` é sempre um parâmetro de
 * configuração do chamador (`LlmChatRequest.model`), nunca uma constante
 * neste arquivo.
 */

export type LlmRole = "system" | "user" | "assistant" | "tool";

/** Uma mensagem de usuário/assistente pode ter texto E/OU chamadas de ferramenta (nunca ambos ausentes). */
export interface LlmMessage {
  role: LlmRole;
  /** Texto — null quando a mensagem do assistente é só chamadas de ferramenta, sem texto. */
  text: string | null;
  /** Presentes só em mensagens role:"assistant" que pedem ferramentas. */
  toolCalls?: LlmToolCallRequest[];
  /**
   * Presente só em mensagens role:"tool" — associa o resultado à chamada
   * original via `toolCallId` (nunca por ordem/posição, que não é
   * confiável quando há múltiplas chamadas na mesma resposta).
   */
  toolCallId?: string;
}

/** Uma solicitação de chamada de ferramenta feita pelo modelo — SEMPRE com um id para correlacionar o resultado de volta. */
export interface LlmToolCallRequest {
  id: string;
  toolName: string;
  /** Já desserializado — os adaptadores fazem o parse do JSON cru de cada provedor antes de chegar aqui. */
  arguments: unknown;
}

/** Schema de UMA ferramenta oferecida ao modelo — mesmo shape que `meta_brain_tools.ts::listToolSchemas()` já produz. */
export interface LlmToolSchema {
  name: string;
  description: string;
  jsonSchema: Record<string, unknown>;
}

export interface LlmChatRequest {
  model: string;
  messages: LlmMessage[];
  tools: LlmToolSchema[];
  /** "none" só texto (usado para encerrar o turno de ferramentas, ver meta_brain_llm.ts); "auto" deixa o modelo decidir. */
  toolChoice: "auto" | "none";
  maxOutputTokens: number;
}

export type LlmErrorCode = "TIMEOUT" | "RATE_LIMITED" | "PROVIDER_UNAVAILABLE" | "AUTH_REJECTED" | "INVALID_RESPONSE" | "UNKNOWN_ERROR";

export interface LlmUsage {
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface LlmChatResult {
  ok: boolean;
  text: string | null;
  toolCalls: LlmToolCallRequest[];
  usage: LlmUsage;
  model: string;
  latencyMs: number;
  errorCode: LlmErrorCode | null;
  errorMessage: string | null;
}

/**
 * Interface desacoplada — `meta_brain_llm.ts` só conhece isto. Trocar de
 * provedor é trocar qual implementação é injetada, nunca uma mudança de
 * lógica comercial (mesmo padrão já provado com `ValeriaBrain`/`NoOpBrain`
 * e com `QuoteReviewGateway`).
 */
export interface LlmToolCallingClient {
  readonly providerName: string;
  chat(request: LlmChatRequest): Promise<LlmChatResult>;
}
