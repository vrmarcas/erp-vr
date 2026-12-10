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
  /**
   * Rodada "visão e briefing comercial" (2026-10-28) — imagens anexadas
   * (role:"user" apenas). `url` é SEMPRE um data URL base64 nesta
   * integração (nunca um link público/assinado — a imagem nunca sai do
   * nosso backend para nenhum lugar além da própria chamada à OpenAI).
   * Opcional e ausente por padrão — preserva 100% a compatibilidade com
   * mensagens só de texto (nenhum código existente passa a enviar isto;
   * só o caminho novo de imagem o preenche).
   */
  images?: Array<{ url: string }>;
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
  /**
   * Rodada "fechamento de confiabilidade" (2026-12-04) — FRENTE 2: teto de
   * tempo desta chamada específica, calculado pelo CHAMADOR
   * (`meta_brain_llm.ts`) a partir do orçamento de parede ainda restante
   * NESTE turno — nunca um valor arbitrário. Opcional: ausente, cada
   * adaptador usa seu próprio padrão de construtor (comportamento
   * idêntico ao de antes desta rodada — nenhum caller existente que não
   * passe este campo é afetado).
   */
  timeoutMs?: number;
  /**
   * ValerIA Core (2026-12-08) — esforço de raciocínio para modelos de raciocínio
   * (gpt-5*). Opcional: ausente = comportamento anterior (padrão do provedor).
   */
  reasoningEffort?: "none" | "minimal" | "low" | "medium" | "high";
}

export type LlmErrorCode = "TIMEOUT" | "RATE_LIMITED" | "PROVIDER_UNAVAILABLE" | "AUTH_REJECTED" | "INVALID_RESPONSE" | "UNKNOWN_ERROR";

/**
 * FASE 3.5E — motivo de parada da resposta, normalizado entre provedores
 * (OpenAI `finish_reason`, Anthropic `stop_reason`). `null` quando o
 * provedor/adaptador não devolveu nada reconhecível. Existe para que
 * `meta_brain_llm.ts` consiga distinguir "o modelo respondeu com texto
 * vazio por decisão" de "o modelo foi cortado por `length` antes de
 * produzir texto visível" — achado real da Fase 3.5D (gpt-5-mini
 * consumiu os 1000 tokens de saída configurados inteiramente em
 * raciocínio interno, sem sobrar nada para o texto visível).
 */
export type LlmFinishReason = "stop" | "length" | "tool_calls" | "content_filter" | "unknown";

export interface LlmUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  /**
   * FASE 3.5E — tokens de raciocínio interno (modelos "reasoning", ex.:
   * gpt-5-mini), já incluídos em `outputTokens` pelo provedor — nunca
   * somados de novo aqui, só exposto para diagnóstico/auditoria. `null`
   * quando o provedor não reporta essa métrica.
   */
  reasoningTokens?: number | null;
  /** Tokens de entrada servidos do cache de prompt (já incluídos em inputTokens; cobrados com desconto). */
  cachedInputTokens?: number | null;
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
  /** Opcional — campo novo (Fase 3.5E); ausente em implementações antigas nunca quebra o contrato, `meta_brain_llm.ts` trata ausência como "desconhecido", nunca como erro. */
  finishReason?: LlmFinishReason | null;
  /**
   * FASE 3.6H.3 — achado real (Piloto 02): um bloqueio DELIBERADO do
   * `CostGuardedLlmClient` (meta_brain_cost_guard.ts — limite de
   * tokens/custo/chamadas já atingido, NUNCA chega a fazer a requisição
   * HTTP) devolvia `ok:false` indistinguível de uma falha real do
   * provedor (rede/timeout/autenticação) — `meta_brain_llm.ts` tratava os
   * dois casos como `PROVIDER_ERROR`, escondendo que, no caso do guard,
   * o sistema de segurança funcionou exatamente como projetado. Presente
   * SÓ quando `ok:false` foi causado por um bloqueio de guarda (nunca
   * por uma falha real) — `meta_brain_llm.ts` usa isto para gerar um
   * `BrainStopReason` distinto (`COST_GUARD_BLOCKED`, nunca `PROVIDER_ERROR`).
   * `message` nunca contém a credencial — só o texto do limite atingido.
   */
  guardBlocked?: { reason: string; message: string } | null;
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
