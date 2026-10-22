/**
 * meta_brain_cost_guard.ts — Fase 3.5 (2026-10-21).
 *
 * Camada de SEGURANÇA DE CUSTO entre `ValeriaLlmBrain` e o provedor real de
 * IA — um `LlmToolCallingClient` decorador (`CostGuardedLlmClient`) que
 * BLOQUEIA TECNICAMENTE (nunca repassa a chamada ao provedor real) quando
 * qualquer limite é excedido, nunca um aviso meramente informativo (seção
 * 6 do pedido da Fase 3.5: "não apresente um limite meramente informativo
 * como se fosse um bloqueio técnico real").
 *
 * Bloqueios técnicos reais, verificados ANTES de cada chamada:
 *  - MODEL_NOT_ALLOWED — modelo fora da allowlist explícita.
 *  - EXECUTION_CALL_LIMIT_EXCEEDED — nº de chamadas desta execução.
 *  - EXECUTION_TOKEN_LIMIT_EXCEEDED — tokens acumulados desta execução.
 *  - EXECUTION_COST_LIMIT_EXCEEDED — custo estimado acumulado desta execução.
 *  - SESSION_COST_LIMIT_EXCEEDED — custo estimado acumulado de TODA a sessão
 *    de homologação (um `CostGuardSessionState` compartilhado entre várias
 *    execuções/turnos, nunca resetado sozinho).
 *
 * O custo é uma ESTIMATIVA (tabela de preços informada pela documentação
 * oficial da OpenAI em 21/10/2026 — ver KNOWN_MODEL_PRICING), nunca a
 * fonte de cobrança real — qualquer execução paga de verdade precisa
 * conferir o painel de uso real da OpenAI, nunca confiar só nesta conta.
 *
 * Nunca decide SOZINHO se uma chamada é segura: o chamador (o script de
 * execução local, Fase 3.5) ainda precisa passar pelas próprias checagens
 * de pré-condição (credencial presente, ambiente confirmado) antes de
 * sequer instanciar o cliente real que este decorador envolve.
 */
import type { LlmChatRequest, LlmChatResult, LlmToolCallingClient } from "./llm_tool_calling_client";

export interface ModelPricing {
  inputPerMTokUsd: number;
  outputPerMTokUsd: number;
}

/**
 * Preços oficiais informados por developers.openai.com/api/docs/pricing
 * em 21/10/2026 — SEMPRE conferir a página oficial antes de qualquer
 * execução paga real (preços mudam sem aviso prévio neste mercado).
 * Intencionalmente restrito ao modelo recomendado nesta fase
 * (gpt-5-mini) — um modelo ausente desta tabela nunca é tratado como
 * "grátis": `estimateCostUsd` devolve 0 pra ele, mas a ALLOWLIST (nunca
 * esta tabela) é quem decide se a chamada sequer acontece.
 */
export const KNOWN_MODEL_PRICING: Record<string, ModelPricing> = {
  "gpt-5-mini": { inputPerMTokUsd: 0.25, outputPerMTokUsd: 2.0 },
  "gpt-5-mini-2025-08-07": { inputPerMTokUsd: 0.25, outputPerMTokUsd: 2.0 },
};

export function estimateCostUsd(model: string, usage: { inputTokens: number | null; outputTokens: number | null }): number {
  const pricing = KNOWN_MODEL_PRICING[model];
  if (!pricing) return 0;
  const inTok = usage.inputTokens ?? 0;
  const outTok = usage.outputTokens ?? 0;
  return (inTok / 1_000_000) * pricing.inputPerMTokUsd + (outTok / 1_000_000) * pricing.outputPerMTokUsd;
}

export interface CostGuardLimits {
  /** NUNCA vazia — uma allowlist vazia bloqueia TUDO (fail-closed), nunca é interpretada como "sem restrição". */
  allowedModels: readonly string[];
  maxCallsPerExecution: number;
  maxTotalTokensPerExecution: number;
  maxCostUsdPerExecution: number;
  maxCostUsdPerSession: number;
}

/**
 * Nunca fixa PERMANENTEMENTE o provedor/modelo na lógica do ERP (seção 1
 * do pedido) — isto é só a recomendação ATUAL para o primeiro teste manual
 * local (Fase 3.5), passada explicitamente pelo script de execução, nunca
 * lida de dentro de `ValeriaLlmBrain`/`meta_brain_llm.ts` (que continuam
 * recebendo `model` como parâmetro livre, como já era).
 */
export const DEFAULT_COST_GUARD_LIMITS: CostGuardLimits = {
  allowedModels: ["gpt-5-mini", "gpt-5-mini-2025-08-07"],
  maxCallsPerExecution: 4, // mesmo teto de BrainLimits.maxToolIterations padrão — nunca mais chamadas que o próprio loop já permitiria
  maxTotalTokensPerExecution: 8_000, // mesmo teto de BrainLimits.maxTotalTokens padrão
  maxCostUsdPerExecution: 0.05,
  maxCostUsdPerSession: 1.0,
};

export type CostGuardBlockReason =
  | "MODEL_NOT_ALLOWED"
  | "EXECUTION_CALL_LIMIT_EXCEEDED"
  | "EXECUTION_TOKEN_LIMIT_EXCEEDED"
  | "EXECUTION_COST_LIMIT_EXCEEDED"
  | "SESSION_COST_LIMIT_EXCEEDED";

export interface CostGuardTelemetryEntry {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  blocked: boolean;
  blockedReason: CostGuardBlockReason | null;
  timestamp: number;
}

/** Acumulador de UMA sessão de homologação — compartilhado entre várias execuções/turnos (passe a MESMA instância para nunca perder o acumulado entre turnos de uma mesma sessão manual de testes). */
export interface CostGuardSessionState {
  costUsd: number;
  callsTotal: number;
  telemetry: CostGuardTelemetryEntry[];
}

export function newCostGuardSessionState(): CostGuardSessionState {
  return { costUsd: 0, callsTotal: 0, telemetry: [] };
}

/**
 * Decorador de `LlmToolCallingClient` — nunca repassa `chat()` ao cliente
 * real quando qualquer limite já foi excedido; registra telemetria
 * (tokens/custo/latência) de toda chamada, bloqueada ou não.
 */
export class CostGuardedLlmClient implements LlmToolCallingClient {
  readonly providerName: string;
  private callsThisExecution = 0;
  private tokensThisExecution = 0;
  private costThisExecutionUsd = 0;

  constructor(
    private readonly inner: LlmToolCallingClient,
    private readonly limits: CostGuardLimits = DEFAULT_COST_GUARD_LIMITS,
    private readonly session: CostGuardSessionState = newCostGuardSessionState()
  ) {
    this.providerName = `cost_guarded_${inner.providerName}`;
    if (this.limits.allowedModels.length === 0) {
      console.warn("[meta_brain_cost_guard] allowedModels vazia — TODA chamada será bloqueada (fail-closed, nunca interpretado como 'sem restrição').");
    }
  }

  getSessionState(): Readonly<CostGuardSessionState> {
    return this.session;
  }

  private block(model: string, reason: CostGuardBlockReason, message: string): LlmChatResult {
    this.session.telemetry.push({ model, inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0, blocked: true, blockedReason: reason, timestamp: Date.now() });
    console.error(`[meta_brain_cost_guard] chamada BLOQUEADA (${reason}): ${message}`);
    return {
      ok: false,
      text: null,
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      model,
      latencyMs: 0,
      errorCode: "PROVIDER_UNAVAILABLE",
      errorMessage: `[cost_guard:${reason}] ${message}`,
      // FASE 3.6H.3 — achado real (Piloto 02): sem este campo,
      // meta_brain_llm.ts não tinha como distinguir este bloqueio
      // DELIBERADO (nenhuma requisição HTTP chega a ser feita) de uma
      // falha real do provedor — ambos viravam PROVIDER_ERROR, escondendo
      // que a proteção de custo funcionou como projetado.
      guardBlocked: { reason, message },
    };
  }

  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    if (!this.limits.allowedModels.includes(request.model)) {
      return this.block(request.model, "MODEL_NOT_ALLOWED", `modelo "${request.model}" não está na allowlist (${this.limits.allowedModels.join(", ") || "vazia"}).`);
    }
    if (this.callsThisExecution >= this.limits.maxCallsPerExecution) {
      return this.block(request.model, "EXECUTION_CALL_LIMIT_EXCEEDED", `limite de ${this.limits.maxCallsPerExecution} chamadas por execução atingido.`);
    }
    if (this.tokensThisExecution >= this.limits.maxTotalTokensPerExecution) {
      return this.block(request.model, "EXECUTION_TOKEN_LIMIT_EXCEEDED", `limite de ${this.limits.maxTotalTokensPerExecution} tokens por execução atingido.`);
    }
    if (this.costThisExecutionUsd >= this.limits.maxCostUsdPerExecution) {
      return this.block(request.model, "EXECUTION_COST_LIMIT_EXCEEDED", `limite de US$ ${this.limits.maxCostUsdPerExecution.toFixed(4)} por execução atingido.`);
    }
    if (this.session.costUsd >= this.limits.maxCostUsdPerSession) {
      return this.block(request.model, "SESSION_COST_LIMIT_EXCEEDED", `limite acumulado de US$ ${this.limits.maxCostUsdPerSession.toFixed(4)} da sessão de homologação atingido.`);
    }

    const startedAt = Date.now();
    const result = await this.inner.chat(request);
    const latencyMs = Date.now() - startedAt;

    this.callsThisExecution++;
    const inTok = result.usage.inputTokens ?? 0;
    const outTok = result.usage.outputTokens ?? 0;
    this.tokensThisExecution += inTok + outTok;
    const costUsd = estimateCostUsd(request.model, result.usage);
    this.costThisExecutionUsd += costUsd;
    this.session.costUsd += costUsd;
    this.session.callsTotal++;
    this.session.telemetry.push({ model: request.model, inputTokens: inTok, outputTokens: outTok, costUsd, latencyMs, blocked: false, blockedReason: null, timestamp: Date.now() });

    console.log(
      `[meta_brain_cost_guard] chamada ${this.callsThisExecution}/${this.limits.maxCallsPerExecution} — modelo=${request.model} tokens(in/out)=${inTok}/${outTok} custo=US$${costUsd.toFixed(6)} latencia=${latencyMs}ms acumuladoSessao=US$${this.session.costUsd.toFixed(6)}`
    );

    return result;
  }
}
