/**
 * valeria_core/conversation_engine.ts — ValerIA Core (2026-12-08).
 *
 * Loop de tool-calling da ValerIA, EXTRAÍDO de
 * `meta_brain_llm.ts::ValeriaLlmBrain.runTurn` (branch
 * feat/meta-whatsapp-cloud-api-fase2-piloto4-dez2026 @ c7d39a2) sem nenhuma
 * dependência de transporte: nada de `phoneNumberId`, `from`, Graph API,
 * histórico de homologação Meta ou identidade por telefone. Quem conhece
 * o canal (Meta, web, futuramente outro) é o ADAPTADOR que chama
 * `runConversationTurn` — ele resolve identidade, histórico, prompt de marca,
 * ferramentas permitidas e o destino da resposta.
 *
 * Mantém exatamente as mesmas garantias do loop original:
 *  - limites explícitos (iterações, parede, tokens, caracteres, chamadas
 *    de ferramenta por resposta) — estouro encerra o turno SEM resposta
 *    inventada (`finalText:null`);
 *  - resposta vazia/truncada nunca vira FINAL_TEXT;
 *  - bloqueio do cost guard distinguido de falha de provedor;
 *  - ferramenta classificada como EXTERNAL_EFFECT encerra a oferta de
 *    ferramentas no resto do turno;
 *  - quem decide permissão/efeito de uma ferramenta é SEMPRE o executor
 *    injetado, nunca o modelo nem este loop;
 *  - gate final opcional (`finalAuthorizer`) re-checa controle humano
 *    imediatamente antes de devolver a resposta.
 *
 * Migração futura da Meta (NÃO executada nesta rodada): `ValeriaLlmBrain`
 * passa a montar `systemPrompt`/`history`/`currentUserMessage` como já faz
 * e delega o laço a esta função, mantendo seu contrato `ValeriaBrain`
 * intacto — ver valeria_core/README.md.
 */
import type { LlmChatRequest, LlmMessage, LlmToolCallingClient, LlmToolSchema } from "./llm_tool_calling_client";

export type ToolEffectClass = "READ_ONLY" | "EXTERNAL_EFFECT";

export interface CoreToolResult {
  ok: boolean;
  data: unknown;
  errorCode: string | null;
  errorMessage: string | null;
  simulated?: boolean;
}

/** Executor de ferramentas do canal — recebe o contexto confiável resolvido pelo ADAPTADOR (nunca pelo modelo). */
export type CoreToolExecutor<C> = (toolName: string, rawArgs: unknown, context: C) => Promise<CoreToolResult>;

export interface CoreLimits {
  maxToolIterations: number;
  maxWallClockMs: number;
  maxTotalTokens: number;
  maxResponseChars: number;
  maxOutputTokens: number;
  maxToolCallsPerResponse: number;
}

/** Mesmos valores de `DEFAULT_BRAIN_LIMITS` (meta_brain_llm.ts) — nenhum limite novo inventado. */
export const DEFAULT_CORE_LIMITS: CoreLimits = {
  maxToolIterations: 4,
  maxWallClockMs: 20_000,
  maxTotalTokens: 8_000,
  maxResponseChars: 1_000,
  maxOutputTokens: 4_000,
  maxToolCallsPerResponse: 3,
};

export type CoreStopReason =
  | "FINAL_TEXT"
  | "EMPTY_RESPONSE"
  | "TRUNCATED_RESPONSE"
  | "MAX_ITERATIONS"
  | "MAX_WALL_CLOCK"
  | "MAX_TOKENS"
  | "PROVIDER_ERROR"
  | "COST_GUARD_BLOCKED"
  | "HUMAN_MODE";

export interface CoreToolCallTrace {
  toolName: string;
  arguments: unknown;
  ok: boolean;
  simulated: boolean;
  errorCode: string | null;
  resultData: unknown;
}

export interface CoreLlmCallTrace {
  finishReason: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  hadToolCalls: boolean;
  ok: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  guardBlockedReason: string | null;
  /** Latência desta chamada ao provedor (ms). */
  durationMs?: number;
}

export interface CoreTurnResult {
  stopReason: CoreStopReason;
  finalText: string | null;
  iterationsUsed: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  /** Tokens de entrada servidos do cache de prompt (subconjunto de inputTokens). */
  cachedInputTokens: number;
  /** Modelo efetivamente reportado pelo provedor (último), ou null. */
  modelUsed: string | null;
  toolCalls: CoreToolCallTrace[];
  llmCalls: CoreLlmCallTrace[];
  durationMs: number;
  /** Soma da latência das chamadas ao provedor e da execução de ferramentas (ms), para diagnóstico de gargalo. */
  llmMs?: number;
  toolMs?: number;
}

export interface CoreTurnInput<C> {
  client: LlmToolCallingClient;
  model: string;
  limits?: CoreLimits;
  systemPrompt: string;
  history: LlmMessage[];
  currentUserMessage: LlmMessage;
  tools: LlmToolSchema[];
  toolExecutor: CoreToolExecutor<C>;
  /** Classificação de efeito por nome — fornecida pelo adaptador (nunca inferida pelo nome aqui). Ausente = READ_ONLY. */
  effectClassOf: (toolName: string) => ToolEffectClass | null;
  context: C;
  /** Gate final de controle humano (opcional). */
  finalAuthorizer?: () => Promise<{ authorized: boolean; reason?: string }>;
  /**
   * Opcional (padrão false = comportamento do loop original): na ÚLTIMA iteração
   * permitida, não oferece ferramentas — o modelo precisa responder com o que já
   * coletou, em vez de terminar o turno sem texto (MAX_ITERATIONS).
   */
  forceAnswerOnLastIteration?: boolean;
  /** Opcional — repassado ao provedor (modelos de raciocínio). */
  reasoningEffort?: "none" | "minimal" | "low" | "medium" | "high";
  /** Esforço de raciocínio nas chamadas que redigem a resposta DEPOIS de executar ferramentas (os dados já estão nos resultados): mais rápido. */
  reasoningEffortAfterTools?: "none" | "minimal" | "low" | "medium" | "high";
  startedAt?: number;
  logPrefix?: string;
}

const MIN_CALL_TIMEOUT_MS = 8_000;
const MAX_CALL_TIMEOUT_MS = 45_000;
const CALL_TIMEOUT_SAFETY_MARGIN_MS = 2_000;

export function computeCallTimeoutMs(turnStartedAt: number, maxWallClockMs: number, now = Date.now()): number {
  const remaining = maxWallClockMs - (now - turnStartedAt) - CALL_TIMEOUT_SAFETY_MARGIN_MS;
  return Math.max(MIN_CALL_TIMEOUT_MS, Math.min(MAX_CALL_TIMEOUT_MS, remaining));
}

export async function runConversationTurn<C>(input: CoreTurnInput<C>): Promise<CoreTurnResult> {
  const limits = input.limits ?? DEFAULT_CORE_LIMITS;
  const startedAt = input.startedAt ?? Date.now();
  const tag = input.logPrefix ?? "[valeria_core]";
  const messages: LlmMessage[] = [{ role: "system", text: input.systemPrompt }, ...input.history, input.currentUserMessage];

  const toolCalls: CoreToolCallTrace[] = [];
  const llmCalls: CoreLlmCallTrace[] = [];
  let totalTokens = 0;
  let inputTokens = 0;
  let cachedInputTokens = 0;
  let modelUsed: string | null = null;
  let outputTokens = 0;
  let effectToolFired = false;
  let finalText: string | null = null;
  let stopReason: CoreStopReason = "MAX_ITERATIONS";
  let iterationsUsed = 0;
  let llmMs = 0;
  let toolMs = 0;
  let tokenBudgetFinal = false;

  for (let iteration = 0; iteration < limits.maxToolIterations; iteration++) {
    iterationsUsed = iteration + 1;
    if (Date.now() - startedAt > limits.maxWallClockMs) { stopReason = "MAX_WALL_CLOCK"; break; }
    // Teto de tokens do turno estourado DEPOIS de executar ferramentas: não descarta o trabalho feito — faz UMA última chamada sem
    // ferramentas para redigir a resposta (custo extra limitado). Sem ferramentas executadas, mantém a parada.
    if (totalTokens > limits.maxTotalTokens) {
      if (toolCalls.length > 0 && !tokenBudgetFinal) tokenBudgetFinal = true;
      else { stopReason = "MAX_TOKENS"; break; }
    }

    const lastIteration = input.forceAnswerOnLastIteration === true && iteration === limits.maxToolIterations - 1;
    const noTools = effectToolFired || lastIteration || tokenBudgetFinal || input.tools.length === 0;
    const request: LlmChatRequest = {
      model: input.model,
      messages,
      tools: noTools ? [] : input.tools,
      toolChoice: noTools ? "none" : "auto",
      maxOutputTokens: Math.max(256, limits.maxOutputTokens),
      timeoutMs: computeCallTimeoutMs(startedAt, limits.maxWallClockMs),
      ...((toolCalls.length > 0 ? input.reasoningEffortAfterTools ?? input.reasoningEffort : input.reasoningEffort) ? { reasoningEffort: (toolCalls.length > 0 ? input.reasoningEffortAfterTools ?? input.reasoningEffort : input.reasoningEffort)! } : {}),
    };

    const callT0 = Date.now();
    const result = await input.client.chat(request);
    const callMs = Date.now() - callT0;
    llmMs += callMs;
    const inTok = result.usage.inputTokens ?? 0;
    const outTok = result.usage.outputTokens ?? 0;
    inputTokens += inTok;
    outputTokens += outTok;
    totalTokens += inTok + outTok;
    cachedInputTokens += result.usage.cachedInputTokens ?? 0;
    if (result.model) modelUsed = result.model;

    llmCalls.push({
      finishReason: result.finishReason ?? null,
      inputTokens: result.usage.inputTokens ?? null,
      outputTokens: result.usage.outputTokens ?? null,
      reasoningTokens: result.usage.reasoningTokens ?? null,
      hadToolCalls: result.ok && !!result.toolCalls && result.toolCalls.length > 0,
      ok: result.ok,
      errorCode: result.ok ? null : result.errorCode ?? null,
      errorMessage: result.ok ? null : result.errorMessage ?? null,
      guardBlockedReason: result.guardBlocked?.reason ?? null,
      durationMs: callMs,
    });

    if (!result.ok) {
      stopReason = result.guardBlocked ? "COST_GUARD_BLOCKED" : "PROVIDER_ERROR";
      console.warn(`${tag} chamada ao provedor não concluída (${stopReason}): ${result.errorCode ?? ""}`);
      break;
    }

    if (!result.toolCalls || result.toolCalls.length === 0) {
      if (result.text && result.text.trim().length > 0) {
        finalText = result.text;
        stopReason = "FINAL_TEXT";
      } else {
        stopReason = result.finishReason === "length" ? "TRUNCATED_RESPONSE" : "EMPTY_RESPONSE";
      }
      break;
    }

    const calls = result.toolCalls.slice(0, limits.maxToolCallsPerResponse);
    if (result.toolCalls.length > limits.maxToolCallsPerResponse) {
      console.warn(`${tag} modelo pediu ${result.toolCalls.length} ferramentas, processando só ${limits.maxToolCallsPerResponse}.`);
    }
    messages.push({ role: "assistant", text: result.text, toolCalls: calls });

    for (const call of calls) {
      const toolT0 = Date.now();
      const toolResult = await input.toolExecutor(call.toolName, call.arguments, input.context);
      toolMs += Date.now() - toolT0;
      // Nunca loga argumentos/dados (podem conter texto do visitante).
      console.log(`${tag} ferramenta ${call.toolName} ok=${toolResult.ok}${toolResult.ok ? "" : ` errorCode=${toolResult.errorCode}`}`);
      messages.push({ role: "tool", text: JSON.stringify(toolResult), toolCallId: call.id });
      toolCalls.push({
        toolName: call.toolName,
        arguments: call.arguments,
        ok: toolResult.ok,
        simulated: toolResult.simulated === true,
        errorCode: toolResult.errorCode,
        resultData: toolResult.data,
      });
      if (toolResult.ok && input.effectClassOf(call.toolName) === "EXTERNAL_EFFECT") {
        effectToolFired = true;
      }
    }
  }

  const base = () => ({
    iterationsUsed,
    totalTokens,
    inputTokens,
    outputTokens,
    cachedInputTokens,
    modelUsed,
    toolCalls,
    llmCalls,
    durationMs: Date.now() - startedAt,
    llmMs,
    toolMs,
  });

  if (stopReason !== "FINAL_TEXT" || !finalText) {
    return { ...base(), stopReason, finalText: null };
  }

  if (input.finalAuthorizer) {
    const auth = await input.finalAuthorizer();
    if (!auth.authorized) {
      console.warn(`${tag} resposta final descartada — controle humano assumido durante o turno (${auth.reason ?? "?"}).`);
      return { ...base(), stopReason: "HUMAN_MODE", finalText: null };
    }
  }

  const text = finalText.length > limits.maxResponseChars ? finalText.slice(0, limits.maxResponseChars) : finalText;
  return { ...base(), stopReason: "FINAL_TEXT", finalText: text };
}
