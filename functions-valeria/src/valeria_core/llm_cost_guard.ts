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
  /** Entrada servida do cache de prompt (quando o modelo cobra diferente). */
  cachedInputPerMTokUsd?: number;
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
  // gpt-5-mini: DESATIVADO pela OpenAI em 2026-12-11 (deprecations). Mantido só para custear registros antigos.
  "gpt-5-mini": { inputPerMTokUsd: 0.25, outputPerMTokUsd: 2.0 },
  "gpt-5-mini-2025-08-07": { inputPerMTokUsd: 0.25, outputPerMTokUsd: 2.0 },
  // Preços Standard oficiais (developers.openai.com/api/docs/pricing, conferidos em 2026-12-10).
  "gpt-6-luna": { inputPerMTokUsd: 0.1, outputPerMTokUsd: 0.5, cachedInputPerMTokUsd: 0.01 },
  "gpt-6.1-terra": { inputPerMTokUsd: 1.0, outputPerMTokUsd: 5.0, cachedInputPerMTokUsd: 0.05 },
};

/** Preço do modelo pela família (o provedor pode devolver um snapshot com sufixo de data). */
export function pricingFor(model: string): ModelPricing | null {
  if (KNOWN_MODEL_PRICING[model]) return KNOWN_MODEL_PRICING[model];
  const base = Object.keys(KNOWN_MODEL_PRICING).filter((k) => model.startsWith(k + "-")).sort((a, b) => b.length - a.length)[0];
  return base ? KNOWN_MODEL_PRICING[base] : null;
}

export function estimateCostUsd(model: string, usage: { inputTokens: number | null; outputTokens: number | null; cachedInputTokens?: number | null }): number {
  const pricing = pricingFor(model);
  if (!pricing) return 0;
  const inTok = usage.inputTokens ?? 0;
  const outTok = usage.outputTokens ?? 0;
  const cached = Math.min(inTok, Math.max(0, usage.cachedInputTokens ?? 0));
  const cachedRate = pricing.cachedInputPerMTokUsd ?? pricing.inputPerMTokUsd;
  return ((inTok - cached) / 1_000_000) * pricing.inputPerMTokUsd + (cached / 1_000_000) * cachedRate + (outTok / 1_000_000) * pricing.outputPerMTokUsd;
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

/**
 * FASE 3.6I — achado real (Piloto 02): `DEFAULT_COST_GUARD_LIMITS` conta
 * tokens/custo por EXECUÇÃO (toda a conversa, não por turno — ver
 * `CostGuardedLlmClient.tokensThisExecution`). Um teste de MÚLTIPLOS
 * turnos esgota esse teto rapidamente mesmo sem nenhum problema (o
 * próprio Piloto 02 chegou a 8.997 tokens já no 1º turno, por causa de
 * uma chamada de validação rejeitada + retry — ver auditoria da Fase
 * 3.6H.3). Esta constante é um teto MAIOR, só para quando o chamador
 * PRECISA de uma conversa de vários turnos — NUNCA o padrão
 * (`DEFAULT_COST_GUARD_LIMITS` continua inalterada; nenhum caminho de
 * produção ou teste existente passa a usar isto automaticamente — só
 * quem passar esta constante explicitamente para `CostGuardedLlmClient`).
 *
 * Cálculo do orçamento (nunca um número arbitrário — baseado nos dados
 * reais já observados):
 *  - Piloto 01, turno único (1 chamada): 4.570 tokens, US$0.002483.
 *  - Piloto 02, turno 1 (2 chamadas — 1 VALIDATION_ERROR + retry):
 *    8.997 tokens, US$0.00574225.
 *  - Pior caso adotado por turno: ~9.000 tokens (cobre um turno com
 *    retry de validação, igual ao observado), ~US$0.0058.
 *  - 4 turnos planejados (ver conversation_viewer — cenário completo da
 *    seção 2 do pedido tem 2, mas o teto cobre até o dobro, com folga
 *    para repetição): 4 × 9.000 = 36.000 tokens → arredondado para
 *    40.000; custo: 4 × US$0.0058 ≈ US$0.0232 → arredondado para
 *    US$0.10 (folga de ~4x, nunca apertado no limite).
 *  - `maxCallsPerExecution`: até 2 chamadas por turno (1 retry) × 4
 *    turnos + 2 de margem = 10.
 *  - `maxCostUsdPerSession` PRESERVADO em US$1.00 — o teto de sessão
 *    nunca muda aqui, só o teto por execução/conversa.
 *
 * NUNCA um teto de cobrança real — é uma estimativa de BLOQUEIO
 * preventivo (ver `estimateCostUsd`/cabeçalho do arquivo); a cobrança de
 * verdade só é confirmada no painel de uso da OpenAI.
 */
export const MULTI_TURN_TEST_COST_GUARD_LIMITS: CostGuardLimits = {
  allowedModels: DEFAULT_COST_GUARD_LIMITS.allowedModels,
  maxCallsPerExecution: 10,
  maxTotalTokensPerExecution: 40_000,
  maxCostUsdPerExecution: 0.1,
  maxCostUsdPerSession: DEFAULT_COST_GUARD_LIMITS.maxCostUsdPerSession,
};

/**
 * FASE 3.6J — "revise MULTI_TURN_TEST_COST_GUARD_LIMITS... confirme que
 * o executor REALMENTE utiliza a configuração multi-turno" (seção 6 do
 * pedido: "não basta que essas funcionalidades existam isoladamente").
 * Vive aqui (nunca em run_real_pilot_cli.ts, que executa `main()` como
 * efeito colateral do próprio import — importar essa função de lá
 * dispararia o CLI inteiro) para que `run_real_pilot_cli.ts` e os testes
 * usem exatamente a MESMA regra, nunca duas implementações. Regra
 * genérica, nunca amarrada a um id de cenário específico: 3+ mensagens
 * roteirizadas = teste de múltiplos turnos de verdade (os Pilotos 01/02
 * originais, 1 e 2 mensagens, continuam usando o teto padrão — nunca
 * alterado por esta fase).
 */
export function costGuardLimitsFor(scenarioMessageCount: number): CostGuardLimits {
  return scenarioMessageCount >= 3 ? MULTI_TURN_TEST_COST_GUARD_LIMITS : DEFAULT_COST_GUARD_LIMITS;
}

export type CostGuardBlockReason =
  | "MODEL_NOT_ALLOWED"
  | "MODEL_NOT_PRICED"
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
    // Modelo sem preço cadastrado NUNCA é chamado: custo 0 anularia o limite de orçamento (fail-closed).
    if (!pricingFor(request.model)) {
      return this.block(request.model, "MODEL_NOT_PRICED", `modelo "${request.model}" sem preço cadastrado — bloqueado para não furar o orçamento.`);
    }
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
