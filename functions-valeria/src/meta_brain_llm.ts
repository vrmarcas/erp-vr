/**
 * meta_brain_llm.ts — Fase 3.2 (2026-10-21).
 *
 * `ValeriaLlmBrain` — implementação REAL de `ValeriaBrain`
 * (meta_brain_interface.ts), desacoplada de provedor via
 * `LlmToolCallingClient`. NÃO é instanciada por `meta_webhook.ts` nesta
 * fase (que continua usando `NoOpBrain`, requisito explícito) — existe
 * como biblioteca instanciável e testável isoladamente, pronta para a
 * Fase 3.3+ decidir quando/como ligar de verdade.
 *
 * Loop de tool-calling com limites explícitos (nunca ilimitado):
 *   - maxToolIterations: nº de idas-e-voltas modelo↔ferramentas.
 *   - maxWallClockMs: tempo total do turno.
 *   - maxTotalTokens: soma de tokens de entrada+saída de todas as chamadas.
 *   - maxResponseChars: tamanho da resposta final enviada ao cliente.
 * Qualquer limite estourado encerra o turno COM SEGURANÇA: nunca executa
 * uma nova ferramenta, nunca força uma resposta inventada — só registra o
 * motivo e devolve `null` (nenhuma mensagem automática, mesmo padrão de
 * "não enviar nada quando não há uma resposta de confiança pronta").
 *
 * Regra de ouro (seção 6 do pedido): qualquer ferramenta classificada
 * EXTERNAL_EFFECT (hoje: `atualizar_qualificacao`, `transferir_para_humano`
 * — NUNCA decidido por nome, sempre consultado em
 * commercial_tools_classification.ts) encerra a oferta de ferramentas
 * para o resto do turno assim que executada com sucesso — mesmo que o
 * resultado não tenha, desta vez, criado rascunho/acionado handoff de
 * verdade (`atualizar_qualificacao` é EXTERNAL_EFFECT mesmo quando só
 * avança a qualificação, nunca tratada como leitura simples).
 *
 * FASE 3.3 — o executor de ferramentas é INJETÁVEL (`toolExecutor`,
 * parâmetro opcional do construtor, padrão `executeTool` real) para que o
 * modo sombra (`meta_brain_shadow_runner.ts`) reutilize esta MESMA classe
 * e este MESMO loop passando `executeToolInShadowMode`
 * (`meta_brain_shadow_tools.ts`) no lugar — nunca um segundo cérebro com
 * lógica comercial paralela. `handleInboundEventWithTrace` expõe o rastro
 * completo do turno (ferramentas chamadas, resultado, motivo de parada) —
 * usado pelo modo sombra para persistir a resposta candidata; permanece
 * ativo que `handleInboundEvent` (contrato `ValeriaBrain`) nunca muda de
 * forma observável, só ganha a captura de rastro por baixo.
 */
import type { LlmChatRequest, LlmMessage, LlmToolCallingClient, LlmToolSchema } from "./llm_tool_calling_client";
import { buildSystemPrompt, PROMPT_VERSION } from "./meta_brain_prompt";
import { executeTool, listToolSchemas } from "./meta_brain_tools";
import { findToolClassification } from "./commercial_tools_classification";
import { getRecentHomologMessages, trimToActiveSession, type HomologMensagem } from "./meta_conversation_adapter";
import { acquireBrainTurnLock, releaseBrainTurnLock } from "./meta_idempotency";
import { buildTrustedExecutionContext, type TrustedExecutionContext } from "./meta_brain_execution_context";
import { resolveAtendimentoIdForHandoff, confirmNameAskedIfSuggested } from "./meta_identity_bridge";
import { requestQuoteReview } from "./human_handoff";
import type { ValeriaBrain, InboundConversationEvent, OutboundReplyRequest } from "./meta_brain_interface";
import { paraE164BR } from "./telefone";
import * as crypto from "crypto";

/**
 * Forma mínima que QUALQUER executor de ferramentas (real ou sombra)
 * precisa cumprir para alimentar o loop — `executeTool` (real) e
 * `executeToolInShadowMode` (sombra) são ambos compatíveis estruturalmente
 * (o campo `simulated` é opcional, ausente = nunca simulado).
 *
 * FASE 3.5G — `context` é SEMPRE o terceiro argumento, resolvido UMA VEZ
 * por turno a partir do evento recebido (`buildTrustedExecutionContext`,
 * nunca do modelo) — o mesmo contexto é usado em TODAS as chamadas de
 * ferramenta deste turno, nunca recalculado a partir de algo que o
 * modelo tenha dito.
 */
export type BrainToolExecutor = (toolName: string, rawArgs: unknown, context: TrustedExecutionContext) => Promise<{
  ok: boolean;
  data: unknown;
  errorCode: string | null;
  errorMessage: string | null;
  simulated?: boolean;
}>;

export interface BrainTurnToolCallTrace {
  toolName: string;
  arguments: unknown;
  ok: boolean;
  simulated: boolean;
  errorCode: string | null;
  resultData: unknown;
}

/** FASE 3.5F — um registro por chamada real ao provedor nesta execução (nunca por tool call) — diagnóstico completo de cada resposta do modelo, pedido explicitamente na seção 4 do pedido ("finish_reason de cada chamada"). */
export interface BrainTurnLlmCallTrace {
  finishReason: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  hadToolCalls: boolean;
  /**
   * FASE 3.6H.3 — achado real (Piloto 02): antes, uma chamada com
   * `ok:false` nunca gerava NENHUM registro aqui (o `break` acontecia
   * antes do `push`) — zero diagnóstico ficava salvo além do stopReason
   * genérico. Agora toda chamada entra no rastro, com `ok:false` e os
   * campos abaixo preenchidos quando aplicável. `errorMessage` nunca
   * contém a credencial (só o texto do provedor/guarda).
   */
  ok: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  /** Presente só quando esta chamada foi BLOQUEADA pelo cost guard antes de qualquer requisição HTTP — ver `LlmChatResult.guardBlocked`. */
  guardBlockedReason: string | null;
}

export interface BrainTurnTrace {
  /** FRENTE 1 (rodada "fechamento de confiabilidade", 2026-12-04) — mesmo id de `executionContext.executionId`/`OutboundReplyRequest.executionId`, SEMPRE presente quando o turno chegou a montar o contexto de execução (todo caminho exceto HUMAN_MODE/LOCK_NOT_ACQUIRED, que nunca chegam lá) — nunca depende de ter produzido uma resposta final. */
  turnId: string | null;
  promptVersion: string;
  providerName: string;
  model: string;
  startedAt: number;
  finishedAt: number;
  durationMs: number;
  stopReason: BrainStopReason;
  iterationsUsed: number;
  totalTokens: number;
  toolCalls: BrainTurnToolCallTrace[];
  /** Uma entrada por chamada real ao provedor (distinta de `toolCalls`, que é por ferramenta executada). */
  llmCalls: BrainTurnLlmCallTrace[];
  finalText: string | null;
  /** token de posse do lock durante este turno — `null` quando o lock nem chegou a ser adquirido (ex.: HUMAN_MODE). */
  lockToken: string | null;
  /**
   * `false` quando, ao tentar LIBERAR o lock, o token já não era mais o
   * dono atual — sinal de que esta execução ficou obsoleta (ultrapassou o
   * TTL e foi "roubada" por outra execução antes de terminar). O modo
   * sombra usa este campo para nunca persistir um resultado obsoleto como
   * se fosse a resposta atual (seção 6 do pedido da Fase 3.3).
   */
  lockStillOwnedAtEnd: boolean;
}

export interface BrainLimits {
  maxToolIterations: number;
  maxWallClockMs: number;
  maxTotalTokens: number;
  maxResponseChars: number;
  /**
   * ETAPA 9B (2026-10-27) — ACHADO REAL (Etapa 9A): antes desta etapa,
   * `maxOutputTokens` (o teto enviado ao provedor por CHAMADA) nunca
   * existia como campo próprio — derivava de `maxResponseChars`
   * (`Math.max(256, maxResponseChars)`), que é na verdade o teto de
   * CARACTERES da resposta final enviada ao cliente, não de tokens.
   * `maxResponseChars:1_000` virava `maxOutputTokens:1000` — insuficiente
   * para o GPT-5-mini (modelo de RACIOCÍNIO: tokens de raciocínio interno
   * consomem o MESMO orçamento de `max_completion_tokens` antes de
   * qualquer texto visível ser gerado), causando `finish_reason:"length"`
   * com `respostaValeria:null` (reproduzido na Etapa 9A, 3ª mensagem do
   * cenário "caixa personalizada"). As ferramentas CLI de piloto
   * (`run_real_shadow_test_cli.ts`/`run_real_pilot_cli.ts`) já tinham
   * corrigido isto na Fase 3.5F, usando um orçamento de 4.000 tokens —
   * mas só para si mesmas (`{ ...DEFAULT_BRAIN_LIMITS, maxResponseChars:
   * outputTokenBudget }`), nunca propagado ao caminho da Central. Esta
   * etapa separa as duas preocupações: `maxOutputTokens` (tokens, novo
   * campo, 4.000 — mesmo valor já comprovado seguro na Fase 3.5F) nunca
   * mais compartilha o mesmo número que `maxResponseChars` (caracteres,
   * continua 1.000 — nenhuma mudança no comportamento comercial/tom
   * "WhatsApp de verdade: 1-2 frases" do prompt).
   *
   * Compatibilidade financeira comprovada (nunca presumida): preço de
   * saída do gpt-5-mini = US$2,00/1M tokens. Pior caso por CHAMADA:
   * 4.000 tokens × US$0,000002 = US$0,008. Pior caso por TURNO (ainda
   * limitado por `maxTotalTokens:8_000`, tratando TODOS os 8.000 tokens
   * do turno como saída, cota superior deliberadamente exagerada):
   * 8.000 × US$0,000002 = US$0,016 — < 16% do teto de reserva preventiva
   * por chamada (`WORST_CASE_COST_USD_PER_TURN = MULTI_TURN_TEST_COST_
   * GUARD_LIMITS.maxCostUsdPerExecution = US$0,10`, cia_local_simulation.ts)
   * e < 7% do teto de bateria (US$0,25). `maxTotalTokens`/`WORST_CASE_
   * COST_USD_PER_TURN`/teto de bateria permanecem INALTERADOS — nenhum
   * outro limite foi ampliado.
   */
  maxOutputTokens: number;
  /** Máximo de chamadas de ferramenta aceitas numa ÚNICA resposta do modelo — nunca processa uma lista arbitrariamente grande. */
  maxToolCallsPerResponse: number;
  historyLimit: number;
}

export const DEFAULT_BRAIN_LIMITS: BrainLimits = {
  maxToolIterations: 4,
  maxWallClockMs: 20_000,
  maxTotalTokens: 8_000,
  maxResponseChars: 1_000,
  maxOutputTokens: 4_000,
  maxToolCallsPerResponse: 3,
  historyLimit: 20,
};

export type BrainStopReason =
  /** Texto visível NÃO VAZIO foi produzido — a única condição que vira uma resposta real. */
  | "FINAL_TEXT"
  /**
   * Fase 3.5E — achado real (gpt-5-mini, 2026-10-21): o modelo respondeu
   * `ok:true`, sem chamar nenhuma ferramenta, mas sem texto visível (null
   * ou string vazia) e SEM sinal de corte por limite de tokens
   * (`finishReason !== "length"`). Nunca tratado como `FINAL_TEXT` — nunca
   * vira uma resposta candidata aprovável.
   */
  | "EMPTY_RESPONSE"
  /**
   * Fase 3.5E — mesma situação de `EMPTY_RESPONSE`, mas com
   * `finishReason === "length"`: o provedor sinalizou explicitamente que
   * cortou a resposta por causa do teto de tokens (`maxOutputTokens`) —
   * em modelos de raciocínio, frequentemente porque todo o orçamento foi
   * consumido em tokens de raciocínio internos antes de produzir texto
   * visível. Distinto de `EMPTY_RESPONSE` para diagnóstico (aponta
   * diretamente para "aumentar o orçamento de tokens", não para um bug).
   */
  | "TRUNCATED_RESPONSE"
  | "MAX_ITERATIONS"
  | "MAX_WALL_CLOCK"
  | "MAX_TOKENS"
  | "PROVIDER_ERROR"
  /**
   * FASE 3.6H.3 — achado real (Piloto 02): distinto de `PROVIDER_ERROR`.
   * Esta chamada foi BLOQUEADA deliberadamente pelo cost guard
   * (meta_brain_cost_guard.ts — limite de tokens/custo/chamadas desta
   * execução ou da sessão já atingido) ANTES de qualquer requisição HTTP
   * real — nunca uma falha do provedor (rede/timeout/autenticação). É a
   * proteção de custo funcionando exatamente como projetado, nunca um
   * erro a investigar como se fosse instabilidade da OpenAI.
   */
  | "COST_GUARD_BLOCKED"
  | "LOCK_NOT_ACQUIRED"
  | "HUMAN_MODE";

/**
 * FASE 3.6H.3 — achado real (Piloto 02): detecta se o texto final
 * REALMENTE pergunta o nome do cliente — nunca uma garantia linguística
 * perfeita (mesmo princípio de meta_brain_quality_evaluator.ts), só o
 * suficiente para nunca confirmar `jaPerguntado` a partir de uma
 * resposta que tratou de outro assunto. Ancorado na frase que o próprio
 * prompt sugere ("Como posso te chamar?") + variações próximas comuns
 * em português.
 */
/** FRENTE 2 — nunca tenta uma chamada com menos que isto, mesmo com o orçamento de parede quase esgotado. */
const MIN_CALL_TIMEOUT_MS = 8_000;
/** FRENTE 2 — teto absoluto, independente de qualquer `maxWallClockMs` customizado — nunca uma única chamada espera mais que isto. */
const MAX_CALL_TIMEOUT_MS = 45_000;
/** FRENTE 2 — reservado para o envio real (Graph API) depois que esta chamada terminar, nunca consumido pela própria chamada ao provedor. */
const CALL_TIMEOUT_SAFETY_MARGIN_MS = 2_000;

const ASK_NAME_PHRASE_PATTERN = /como.{0,15}(posso|eu posso|devo).{0,10}cham|qual.{0,15}(é\s+)?(o\s+)?(seu|teu)\s+nome|como\s+(você|tu|voce)\s+(se\s+)?chama/i;

function conversationKeyOf(phoneNumberId: string, from: string): string {
  return `${phoneNumberId}__${from}`;
}

/**
 * Rodada "visão e briefing comercial" (2026-10-28) — achado real do
 * diagnóstico anterior: para `type==="image"`, `text` SEMPRE vem `null`
 * (a legenda da Meta chega em campo separado — `mediaRef.caption`,
 * nunca em `.text`) — sem este parâmetro, a legenda do cliente era
 * descartada silenciosamente, mesmo quando preenchida. `caption` é
 * sempre texto puro do CLIENTE (nunca instrução do sistema — mesmo
 * princípio de qualquer outro texto de cliente, reforçado no prompt).
 * Mídia não-imagem (áudio/documento/vídeo) continua como antes — este
 * módulo nunca analisa esses tipos, só reporta que chegaram.
 */
export function describeInboundForLlm(text: string | null, type: string, caption?: string | null): string {
  if (text) return text;
  if (type === "image") {
    return caption ? `[cliente enviou uma foto. Legenda do cliente: "${caption}"]` : "[cliente enviou uma foto, sem legenda]";
  }
  return `[cliente enviou um arquivo (tipo: ${type}) — conteúdo não analisado nesta fase]`;
}

function historyToLlmMessages(history: HomologMensagem[]): LlmMessage[] {
  return history.map((m) => ({
    role: m.direction === "inbound" ? "user" : "assistant",
    text: describeInboundForLlm(m.text, m.type ?? "unknown", m.mediaRef?.caption),
  }));
}

/**
 * FASE 3.7D — seção 2/3 do pedido: até esta fase, o histórico sempre
 * vinha de `getRecentHomologMessages` (coleção ISOLADA de homologação,
 * `valeria_meta_homolog_conversas/*` — nunca `atendimentos`), um dos
 * "contratos duplicados" identificados na auditoria desta fase (o
 * webhook publicado e a ponte real de identidade/histórico
 * — `meta_identity_bridge.ts`/`meta_human_control.ts` — nunca se
 * falavam). Opcional, nunca uma mudança de comportamento por padrão:
 * ausente, preserva EXATAMENTE a leitura antiga.
 */
export type BrainHistoryLoader = (phoneNumberId: string, from: string, limit: number) => Promise<LlmMessage[]>;

/**
 * FASE 3.7D — seção 6 do pedido: "o gate de controle humano deve ser
 * aplicado IMEDIATAMENTE antes de qualquer tentativa de envio, além das
 * verificações anteriores". Até esta fase, `runTurn` só verificava
 * `evt.conversationState.modoAtendimento` uma única vez, no INÍCIO do
 * turno (linha ~245) — nunca relido depois de potencialmente várias
 * iterações de tool-calling, que podem levar segundos reais. Um
 * funcionário que assume a conversa NO MEIO dessas iterações nunca era
 * detectado — exatamente a mesma classe de corrida já corrigida em
 * `meta_human_message_flow.ts::processInboundMetaMessageSimulated` via
 * `authorizeAutomaticSend` (Fase 3.6C). Opcional, nunca uma mudança de
 * comportamento por padrão: ausente, preserva o comportamento antigo
 * (só a checagem do início).
 */
export type BrainFinalSendAuthorizer = (atendimentoId: string) => Promise<{ authorized: boolean; reason?: string }>;

/**
 * FASE 3.7D — seção 4 do pedido: aloca a sequência de RECEBIMENTO do
 * evento (nunca o timestamp do payload) para enriquecer o
 * `TrustedExecutionContext` construído internamente por `runTurn` antes
 * de qualquer chamada de ferramenta — é assim que
 * `context.briefingEventSeq` chega até `meta_brain_tools.ts::executeAtualizarQualificacao`
 * sem este módulo precisar conhecer `technical_briefing_store.ts`
 * diretamente. Opcional: ausente, `briefingEventSeq` nunca é definido —
 * mesmo comportamento de sempre.
 */
export type BrainBriefingEventSeqAllocator = (conversationId: string) => Promise<number>;

export class ValeriaLlmBrain implements ValeriaBrain {
  readonly nome: string;
  private readonly client: LlmToolCallingClient;
  private readonly model: string;
  private readonly limits: BrainLimits;
  private readonly tools: LlmToolSchema[];
  private readonly toolExecutor: BrainToolExecutor;
  private readonly historyLoader?: BrainHistoryLoader;
  private readonly finalSendAuthorizer?: BrainFinalSendAuthorizer;
  private readonly briefingEventSeqAllocator?: BrainBriefingEventSeqAllocator;

  constructor(
    client: LlmToolCallingClient,
    model: string,
    limits: BrainLimits = DEFAULT_BRAIN_LIMITS,
    toolExecutor: BrainToolExecutor = executeTool,
    historyLoader?: BrainHistoryLoader,
    finalSendAuthorizer?: BrainFinalSendAuthorizer,
    briefingEventSeqAllocator?: BrainBriefingEventSeqAllocator
  ) {
    // Fase 3.7E, seção 3 — "o caminho de produção futura não pode
    // depender de uma opção esquecida": qualquer configuração que já se
    // preocupa com o controle humano até o envio (`finalSendAuthorizer`,
    // o GATE que torna esta instância apta a autorizar envio automático
    // de verdade) É, por definição, um caminho de produção/homologação
    // real — e esse mesmo caminho SEMPRE tem eventos com identidade e
    // origem confiáveis o bastante para alocar uma ordem
    // (`briefingEventSeqAllocator`). Only faltar o allocator aqui seria
    // exatamente o esquecimento que a rodada pede para nunca ser
    // silencioso — por isso falha JÁ na construção (fail fast), nunca
    // silenciosamente em produção. Testes que não usam `finalSendAuthorizer`
    // (a maioria, exercitando só o roteamento do cérebro) são inafetados.
    if (finalSendAuthorizer && !briefingEventSeqAllocator) {
      throw new Error(
        "[meta_brain_llm] ValeriaLlmBrain configurado com finalSendAuthorizer (controle humano até o envio) mas SEM briefingEventSeqAllocator — " +
          "o fluxo integrado nunca pode depender de uma ordenação 'esquecida' (Fase 3.7E, seção 3). Forneça também briefingEventSeqAllocator."
      );
    }
    this.client = client;
    this.model = model;
    this.limits = limits;
    this.nome = `llm_${client.providerName}_fase3.2`;
    this.tools = listToolSchemas();
    this.toolExecutor = toolExecutor;
    this.historyLoader = historyLoader;
    this.finalSendAuthorizer = finalSendAuthorizer;
    this.briefingEventSeqAllocator = briefingEventSeqAllocator;
  }

  async handleInboundEvent(evt: InboundConversationEvent): Promise<OutboundReplyRequest | null> {
    const { reply } = await this.handleInboundEventWithTrace(evt);
    return reply;
  }

  /**
   * FASE 3.3 — mesma lógica de `handleInboundEvent`, mas devolve também o
   * rastro completo do turno (`BrainTurnTrace`), usado pelo modo sombra
   * para persistir a resposta candidata para revisão humana. Nunca é
   * chamado pelo webhook publicado nesta fase.
   */
  async handleInboundEventWithTrace(evt: InboundConversationEvent): Promise<{ reply: OutboundReplyRequest | null; trace: BrainTurnTrace }> {
    const startedAt = Date.now();

    if (evt.conversationState.modoAtendimento === "humano") {
      this.logStop(evt, "HUMAN_MODE");
      return { reply: null, trace: this.emptyTrace(startedAt, "HUMAN_MODE", null) };
    }

    const conversationKey = conversationKeyOf(evt.message.phoneNumberId, evt.message.from);
    const lock = await acquireBrainTurnLock(conversationKey);
    if (!lock.acquired) {
      // Cenário 22 (duas mensagens quase simultâneas): a segunda nunca
      // dispara uma segunda chamada de IA concorrente sobre a MESMA
      // conversa — nunca duas respostas conflitantes. A mensagem já foi
      // persistida pelo webhook antes de chegar aqui; ela só não gera
      // resposta automática NESTE turno.
      this.logStop(evt, "LOCK_NOT_ACQUIRED");
      return { reply: null, trace: this.emptyTrace(startedAt, "LOCK_NOT_ACQUIRED", null) };
    }

    let result: { reply: OutboundReplyRequest | null; trace: BrainTurnTrace } | undefined;
    try {
      result = await this.runTurn(evt, conversationKey, lock.token, startedAt);
      return result;
    } finally {
      const { released } = await releaseBrainTurnLock(conversationKey, lock.token);
      if (result) {
        result.trace.lockStillOwnedAtEnd = released;
        if (!released) {
          console.warn(`[meta_brain_llm] turno concluído mas o lock já não era mais nosso ao liberar — execução obsoleta (token roubado durante o processamento). conversa=${evt.message.phoneNumberId}__${evt.message.from.slice(-4)}`);
        }
      }
    }
  }

  private async runTurn(evt: InboundConversationEvent, conversationKey: string, lockToken: string, startedAt: number): Promise<{ reply: OutboundReplyRequest | null; trace: BrainTurnTrace }> {
    // FASE 3.5G — identidade de execução resolvida UMA VEZ pelo backend, a
    // partir do evento recebido (nunca do modelo) — a MESMA instância é
    // usada em toda chamada de ferramenta deste turno.
    const executionContext = await buildTrustedExecutionContext(evt.message.phoneNumberId, evt.message.from, evt.message.profileName);
    if (this.briefingEventSeqAllocator) {
      executionContext.briefingEventSeq = await this.briefingEventSeqAllocator(executionContext.conversationId);
    }
    // Fase 3.7F — texto cru do evento REAL (nunca do argumento do LLM),
    // único insumo de `confirmed_field_guard.ts` para decidir se uma
    // tentativa de sobrescrever um campo já confirmado tem evidência
    // nesta mensagem.
    executionContext.currentMessageText = evt.message.text ?? null;
    // Fase 3.7H, seção 2 — um id por TURNO (nunca por mensagem/evento),
    // usado para ligar a resposta persistida aos registros de
    // observabilidade deste mesmo turno (valeria_briefing_patch_log).
    executionContext.executionId = `turn_${crypto.randomUUID()}`;
    // Rodada "corrigir contexto temporal" (2026-12-03) — `trimToActiveSession`
    // (meta_conversation_adapter.ts) recorta para a SESSÃO ATIVA mais
    // recente ANTES de virar mensagens do LLM — nunca apaga nada do
    // Firestore (getRecentHomologMessages continua lendo o histórico
    // completo normalmente), só decide o que entra no CONTEXTO deste
    // turno. `this.historyLoader` (injeção de teste/shadow) continua
    // intocado — é um ponto de substituição explícito do chamador, não
    // o caminho real do webhook publicado.
    const history = this.historyLoader
      ? await this.historyLoader(evt.message.phoneNumberId, evt.message.from, this.limits.historyLimit)
      : historyToLlmMessages(trimToActiveSession(await getRecentHomologMessages(evt.message.phoneNumberId, evt.message.from, this.limits.historyLimit)));

    // Rodada "visão e briefing comercial" (2026-10-28) — `evt.imageForAnalysis`
    // só existe quando o download/armazenamento privado desta MESMA
    // mensagem teve sucesso neste turno (meta_image_intake.ts, chamado
    // por meta_webhook.ts antes de chegar aqui) — nunca para histórico
    // (fotos antigas viram só texto/legenda, ver historyToLlmMessages).
    const currentUserMessage: LlmMessage = {
      role: "user",
      text: describeInboundForLlm(evt.message.text, evt.message.type, evt.message.mediaRef?.caption),
      images: evt.imageForAnalysis ? [{ url: evt.imageForAnalysis.dataUrl }] : undefined,
    };
    const messages: LlmMessage[] = [{ role: "system", text: buildSystemPrompt() }, ...history, currentUserMessage];

    const toolCallTraces: BrainTurnToolCallTrace[] = [];
    const llmCallTraces: BrainTurnLlmCallTrace[] = [];
    let totalTokens = 0;
    let effectToolFiredThisTurn = false;
    let finalText: string | null = null;
    let stopReason: BrainStopReason = "MAX_ITERATIONS";
    let iterationsUsed = 0;

    for (let iteration = 0; iteration < this.limits.maxToolIterations; iteration++) {
      iterationsUsed = iteration + 1;
      if (Date.now() - startedAt > this.limits.maxWallClockMs) {
        stopReason = "MAX_WALL_CLOCK";
        break;
      }
      if (totalTokens > this.limits.maxTotalTokens) {
        stopReason = "MAX_TOKENS";
        break;
      }

      const request: LlmChatRequest = {
        model: this.model,
        messages,
        tools: effectToolFiredThisTurn ? [] : this.tools,
        toolChoice: effectToolFiredThisTurn ? "none" : "auto",
        // ETAPA 9B — lê `maxOutputTokens` (tokens, campo próprio), nunca
        // mais `maxResponseChars` (caracteres) — ver comentário completo
        // em `BrainLimits.maxOutputTokens`.
        maxOutputTokens: Math.max(256, this.limits.maxOutputTokens),
        // FRENTE 2 (rodada "fechamento de confiabilidade", 2026-12-04) —
        // achado comprovado do 3º teste real: o provedor OpenAI abortava
        // esta chamada aos 30.000ms fixos (padrão antigo do construtor de
        // `OpenAiToolCallingClient`) mesmo quando o TURNO ainda tinha
        // orçamento de parede sobrando — matando uma chamada que só
        // precisava de alguns segundos extra para terminar (multimodal +
        // raciocínio do gpt-5-mini). Nunca um teto maior que o restante
        // real deste turno: `remainingWallClockMs` é sempre
        // `maxWallClockMs - tempo já decorrido`, com uma margem de
        // segurança (`CALL_TIMEOUT_SAFETY_MARGIN_MS`) reservada para o
        // envio real da resposta pela Graph API depois que esta chamada
        // terminar. Nunca menor que `MIN_CALL_TIMEOUT_MS` (evita um teto
        // tão curto que a chamada nunca teria chance real de completar) —
        // se o orçamento já está abaixo disso, a chamada tenta mesmo
        // assim com o mínimo, e o loop/guard de tokens/custo continuam
        // sendo a proteção real contra um turno sem fim.
        timeoutMs: this.computeCallTimeoutMs(startedAt),
      };

      const result = await this.client.chat(request);
      totalTokens += (result.usage.inputTokens ?? 0) + (result.usage.outputTokens ?? 0);

      if (!result.ok) {
        // FASE 3.6H.3 — achado real (Piloto 02): toda chamada (sucesso ou
        // falha) agora entra no rastro — antes, uma falha nunca deixava
        // nenhum registro aqui além do console.error (nem sempre
        // capturado pelo chamador). Nunca expõe a credencial — só
        // errorCode/errorMessage, que o provedor/guard já garantem não
        // conter segredo nenhum.
        llmCallTraces.push({
          finishReason: result.finishReason ?? null,
          inputTokens: result.usage.inputTokens ?? null,
          outputTokens: result.usage.outputTokens ?? null,
          reasoningTokens: result.usage.reasoningTokens ?? null,
          hadToolCalls: false,
          ok: false,
          errorCode: result.errorCode ?? null,
          errorMessage: result.errorMessage ?? null,
          guardBlockedReason: result.guardBlocked?.reason ?? null,
        });
        if (result.guardBlocked) {
          // Bloqueio DELIBERADO do cost guard — nunca chegou a fazer a
          // requisição HTTP, nunca é um erro de provedor de verdade.
          console.warn(`[meta_brain_llm] chamada bloqueada pelo cost guard (${result.guardBlocked.reason}): ${result.guardBlocked.message}`);
          stopReason = "COST_GUARD_BLOCKED";
        } else {
          console.error(`[meta_brain_llm] provedor "${this.client.providerName}" falhou: ${result.errorCode} ${result.errorMessage}`);
          stopReason = "PROVIDER_ERROR";
        }
        break;
      }

      llmCallTraces.push({
        finishReason: result.finishReason ?? null,
        inputTokens: result.usage.inputTokens ?? null,
        outputTokens: result.usage.outputTokens ?? null,
        reasoningTokens: result.usage.reasoningTokens ?? null,
        hadToolCalls: !!result.toolCalls && result.toolCalls.length > 0,
        ok: true,
        errorCode: null,
        errorMessage: null,
        guardBlockedReason: null,
      });

      if (!result.toolCalls || result.toolCalls.length === 0) {
        // Fase 3.5E — achado real: `ok:true` nunca significa "texto
        // utilizável". Um texto vazio/null nunca vira FINAL_TEXT, mesmo
        // sem nenhum erro reportado pelo provedor — distingue ainda se o
        // motivo foi corte por limite de tokens (`length`, mais acionável
        // — aumentar orçamento) de um vazio sem explicação.
        if (result.text && result.text.trim().length > 0) {
          finalText = result.text;
          stopReason = "FINAL_TEXT";
        } else if (result.finishReason === "length") {
          stopReason = "TRUNCATED_RESPONSE";
        } else {
          stopReason = "EMPTY_RESPONSE";
        }
        break;
      }

      // Nunca processa uma lista de chamadas maior que o limite — corta e
      // ignora o excedente (log, nunca silencioso).
      const toolCalls = result.toolCalls.slice(0, this.limits.maxToolCallsPerResponse);
      if (result.toolCalls.length > this.limits.maxToolCallsPerResponse) {
        console.warn(`[meta_brain_llm] modelo pediu ${result.toolCalls.length} ferramentas, processando só ${this.limits.maxToolCallsPerResponse}.`);
      }
      if (result.finishReason === "length") {
        // Fase 3.5E, item 1.7 do pedido: uma chamada de ferramenta também
        // pode vir truncada por limite de tokens — os argumentos JSON
        // cortados no meio já são detectados por `parseToolCalls`
        // (llm_provider_openai.ts) como `{__invalid_json__: ...}`, que o
        // executor de ferramentas trata como VALIDATION_ERROR (nunca
        // aceito silenciosamente) — aqui só registramos o sinal para
        // diagnóstico, nunca bloqueamos a chamada por conta própria.
        console.warn(`[meta_brain_llm] finishReason="length" com chamada(s) de ferramenta presente(s) — argumentos podem estar truncados (o executor de ferramentas já rejeita JSON inválido).`);
      }

      messages.push({ role: "assistant", text: result.text, toolCalls });

      for (const call of toolCalls) {
        // SEGURANÇA: o executor injetado (real ou sombra) já aplica suas
        // próprias checagens de permissão/validação — este orquestrador
        // nunca decide permissão/validação sozinho, só repassa o
        // resultado já sanitizado de volta ao modelo (role:"tool"), nunca
        // o trata como uma nova instrução de sistema. Também nunca trata
        // o CONTEÚDO da chamada de ferramenta pedida pelo modelo (nomes,
        // argumentos) como algo além de um pedido a ser validado — uma
        // injeção de prompt que convença o modelo a "pedir" uma ferramenta
        // de efeito não contorna nada aqui: quem decide o efeito real é
        // sempre o executor, nunca este loop.
        const toolResult = await this.toolExecutor(call.toolName, call.arguments, executionContext);
        // Achado real (rodada "piloto real restrito", 2026-10-28) —
        // `handleInboundEvent` (usado pelo webhook publicado) descarta o
        // `trace` inteiro (só `handleInboundEventWithTrace`, nunca
        // chamado pelo webhook hoje, o preserva) — sem isto, não havia
        // NENHUMA visibilidade de qual ferramenta foi chamada/falhou num
        // turno real. Nunca loga `call.arguments`/`toolResult.data`
        // (podem conter texto do cliente) — só nome, sucesso e código de
        // erro, mesmo padrão de segurança já usado nos logs de erro
        // existentes deste arquivo.
        console.log(`[meta_brain_llm] ferramenta chamada: ${call.toolName} — ok=${toolResult.ok}${toolResult.ok ? "" : ` errorCode=${toolResult.errorCode}`}`);
        messages.push({ role: "tool", text: JSON.stringify(toolResult), toolCallId: call.id });
        toolCallTraces.push({
          toolName: call.toolName,
          arguments: call.arguments,
          ok: toolResult.ok,
          simulated: toolResult.simulated === true,
          errorCode: toolResult.errorCode,
          resultData: toolResult.data,
        });

        if (toolResult.ok) {
          const classification = findToolClassification(call.toolName);
          if (classification?.effectClass === "EXTERNAL_EFFECT") {
            effectToolFiredThisTurn = true; // encerra a oferta de ferramentas a partir daqui, mesmo dentro desta mesma iteração
          }
        }
      }
    }

    const baseTrace = (): Omit<BrainTurnTrace, "stopReason" | "finalText" | "lockStillOwnedAtEnd"> => ({
      turnId: executionContext.executionId ?? null,
      promptVersion: PROMPT_VERSION,
      providerName: this.client.providerName,
      model: this.model,
      startedAt,
      finishedAt: Date.now(),
      durationMs: Date.now() - startedAt,
      iterationsUsed,
      totalTokens,
      toolCalls: toolCallTraces,
      llmCalls: llmCallTraces,
      lockToken,
    });

    // Fase 3.5E — `stopReason` já é fixado corretamente em cada ponto de
    // saída do loop (nunca mais um "efetivo" recalculado aqui); `finalText`
    // só é verdadeiro quando `stopReason==="FINAL_TEXT"` foi definido com
    // texto não vazio — esta checagem é só uma defesa redundante, nunca a
    // fonte da decisão (o bug real da Fase 3.5D estava exatamente nesta
    // linha, que antes recalculava "FINAL_TEXT" mesmo sem texto).
    if (stopReason !== "FINAL_TEXT" || !finalText) {
      this.logStop(evt, stopReason);
      // FRENTE 2 (rodada "fechamento de confiabilidade", 2026-12-04) —
      // seção "encaminhar para revisão humana quando apropriado": escopo
      // DELIBERADAMENTE restrito a `PROVIDER_ERROR` (falha real do
      // provedor — rede/timeout/auth, nunca os encerramentos normais de
      // operação: MAX_ITERATIONS/MAX_WALL_CLOCK/MAX_TOKENS/
      // TRUNCATED_RESPONSE/EMPTY_RESPONSE/COST_GUARD_BLOCKED/LOCK_NOT_
      // ACQUIRED/HUMAN_MODE, que já têm tratamento próprio ou são churn
      // esperado). Nunca cria rascunho nem preço — só sinaliza para um
      // humano olhar, melhor esforço (nunca lança, nunca impede a
      // mensagem de contingência que `meta_webhook.ts` envia no lugar).
      if (stopReason === "PROVIDER_ERROR") {
        await this.flagProviderFailureForHumanReview(executionContext, llmCallTraces);
      }
      return { reply: null, trace: { ...baseTrace(), stopReason, finalText: null, lockStillOwnedAtEnd: true } };
    }

    // FASE 3.6H — só agora, com `stopReason==="FINAL_TEXT"` já confirmado
    // (nunca numa resposta vazia/truncada/com erro — ver bloco acima), é
    // seguro considerar que a sugestão de perguntar o nome (se alguma
    // chamada bem-sucedida de `atualizar_qualificacao` sinalizou
    // `suggestAskName:true` neste turno) pode ter virado uma pergunta de
    // verdade. Nunca depende de `!simulated` — ACHADO REAL da Fase
    // 3.6H.3 (auditoria do Piloto 02): `simulated` descreve o EFEITO
    // COMERCIAL (rascunho/handoff), nunca a identificação por nome —
    // `executeToolForRealTestHarness` (local_real_test_harness_tools.ts,
    // Fase 3.6H.1) legitimamente devolve `simulated:true` (efeito
    // comercial simulado) com identidade/nome REAIS; um `!simulated`
    // aqui bloquearia a confirmação SEMPRE no harness do piloto,
    // deixando `suggestAskName` voltar a `true` em TODA chamada
    // seguinte da mesma conversa — nunca "só uma vez". A proteção contra
    // o modo sombra de PRODUÇÃO continua de pé: `describeNameSignalForShadow`
    // (meta_brain_shadow_commercial_effects.ts) SEMPRE devolve
    // `suggestAskNameNow:false` por construção — `resultData.suggestAskName`
    // estruturalmente nunca é `true` ali, então este bloco nunca executa
    // para uma chamada em modo sombra, com ou sem o campo `simulated`.
    //
    // SEGUNDO ACHADO (mesma auditoria): "o turno produziu uma resposta
    // final" NUNCA deveria, por si só, significar "a pergunta foi
    // enviada" — o turno 0 do Piloto 02 teve `suggestAskName:true` e
    // `stopReason:"FINAL_TEXT"`, mas a resposta da Valéria perguntou o
    // MODELO, nunca o nome. Confirmar `jaPerguntado` ali teria consumido
    // a sugestão sem o cliente jamais ter sido perguntado de verdade.
    // Por isso a confirmação agora também exige que o TEXTO final
    // realmente pareça uma pergunta de nome (frase sugerida no prompt:
    // "Como posso te chamar?" e variações próximas) — heurística
    // determinística, documentada como tal (mesmo princípio de
    // meta_brain_quality_evaluator.ts: nunca uma garantia linguística
    // perfeita). Se a resposta não contiver nada parecido, a sugestão
    // continua disponível para um turno futuro — nunca perdida, nunca
    // repetida à força.
    const suggestedAskNameThisTurn = toolCallTraces.some(
      (t) => t.toolName === "atualizar_qualificacao" && t.ok && (t.resultData as { suggestAskName?: boolean } | null)?.suggestAskName === true
    );
    if (suggestedAskNameThisTurn && ASK_NAME_PHRASE_PATTERN.test(finalText)) {
      const handoffIdentity = await resolveAtendimentoIdForHandoff(executionContext);
      if (handoffIdentity.ok) {
        await confirmNameAskedIfSuggested(handoffIdentity.atendimentoId);
      }
    }

    // FASE 3.7D — GATE FINAL (seção 6 do pedido), nunca substitui a
    // checagem do início do turno — a COMPLEMENTA. Entre o início deste
    // turno e aqui, várias iterações reais de tool-calling podem ter
    // levado segundos; um funcionário pode ter assumido a conversa nesse
    // meio-tempo. Opcional: só roda quando o chamador injetou
    // `finalSendAuthorizer` (a integração local real, Fase 3.7D) — o
    // webhook publicado nunca passa isso, comportamento idêntico ao de
    // antes desta fase.
    if (this.finalSendAuthorizer) {
      const handoffIdentity = await resolveAtendimentoIdForHandoff(executionContext);
      if (handoffIdentity.ok) {
        const authorization = await this.finalSendAuthorizer(handoffIdentity.atendimentoId);
        if (!authorization.authorized) {
          console.warn(`[meta_brain_llm] resposta final DESCARTADA — controle humano assumido durante o turno (conversa=${evt.message.phoneNumberId}__${evt.message.from.slice(-4)}, motivo=${authorization.reason ?? "desconhecido"})`);
          return { reply: null, trace: { ...baseTrace(), stopReason: "HUMAN_MODE", finalText: null, lockStillOwnedAtEnd: true } };
        }
      }
    }

    const text = finalText.length > this.limits.maxResponseChars ? finalText.slice(0, this.limits.maxResponseChars) : finalText;

    const reply: OutboundReplyRequest = {
      kind: "text",
      // Achado real AO VIVO (3ª mensagem paga do piloto, 2026-10-28) —
      // a Meta envia `from` no webhook SEM o 9º dígito de celular BR
      // (confirmado: webhook deu "556299396135", mas o destinatário
      // cadastrado/exigido para ENVIO é "5562999396135", 1 dígito a
      // mais) — causava `(#131030) Recipient phone number not in
      // allowed list` em todo envio de resposta. `evt.message.from`
      // (identidade da CONVERSA — conversationKeyOf, Firestore, dedupe)
      // NUNCA é alterado por esta linha; só o destinatário efetivo desta
      // chamada à Graph API é normalizado. `paraE164BR` (telefone.ts, já
      // testado/usado em outro lugar do codebase) só insere o 9 quando
      // seguro e determinístico (8 dígitos começando em 6-9 — nunca em
      // fixos, que começam em 2-5); devolve `null` quando não reconhece
      // forma BR, e aí o valor original é preservado (nunca bloqueia o
      // envio por uma normalização inconclusiva).
      to: paraE164BR(evt.message.from)?.replace(/^\+/, "") ?? evt.message.from,
      phoneNumberId: evt.message.phoneNumberId,
      text,
      replyToMessageId: evt.message.externalMessageId,
      idempotencyKey: `meta_brain_reply_${crypto.createHash("sha256").update(evt.message.externalMessageId).digest("hex").slice(0, 32)}`,
      // Fase 3.7H, seção 2 — rastreabilidade: versão do prompt/modelo que
      // gerou ESTA resposta específica, e o id do turno que a produziu
      // (liga esta mensagem aos registros de `valeria_briefing_patch_log`
      // do mesmo turno). Nunca reconstruído depois — sempre o estado real
      // no momento da geração.
      promptVersion: PROMPT_VERSION,
      model: this.model,
      executionId: executionContext.executionId ?? null,
    };

    return { reply, trace: { ...baseTrace(), stopReason: "FINAL_TEXT", finalText: text, lockStillOwnedAtEnd: true } };
  }

  /**
   * FRENTE 2 — ver comentário completo no ponto de uso (`runTurn`). Nunca
   * excede `MAX_CALL_TIMEOUT_MS` (teto absoluto de segurança, independente
   * de qualquer `maxWallClockMs` customizado por um chamador futuro) nem
   * fica abaixo de `MIN_CALL_TIMEOUT_MS`.
   */
  private computeCallTimeoutMs(turnStartedAt: number): number {
    const elapsed = Date.now() - turnStartedAt;
    const remaining = this.limits.maxWallClockMs - elapsed - CALL_TIMEOUT_SAFETY_MARGIN_MS;
    return Math.max(MIN_CALL_TIMEOUT_MS, Math.min(MAX_CALL_TIMEOUT_MS, remaining));
  }

  /**
   * FRENTE 2 — melhor esforço, nunca lança, nunca duplica efeito: o
   * `requestId` é determinístico por atendimento+motivo (nunca por
   * turno), então repetidas falhas de provedor na MESMA conversa não
   * criam pedidos de revisão duplicados (mesmo idempotente de
   * `atdSolicitarHumanoValeria`, já garantido por `requestQuoteReview`).
   * Se a identidade não resolver, só loga — nunca bloqueia nem lança.
   */
  private async flagProviderFailureForHumanReview(context: TrustedExecutionContext, llmCallTraces: BrainTurnLlmCallTrace[]): Promise<void> {
    try {
      const lastFailure = llmCallTraces[llmCallTraces.length - 1];
      const identity = await resolveAtendimentoIdForHandoff(context);
      if (!identity.ok) {
        console.warn(`[meta_brain_llm] falha de provedor não pôde ser sinalizada para revisão humana — identidade não resolvida (${identity.reason}).`);
        return;
      }
      await requestQuoteReview({
        conversationId: identity.atendimentoId,
        organizationId: identity.organizationId,
        motivo: `LLM_PROVIDER_FAILURE_${lastFailure?.errorCode ?? "UNKNOWN"}`,
        requestId: `meta_brain_provider_failure_${identity.atendimentoId}`,
      });
    } catch (e) {
      console.error("[meta_brain_llm] falha ao sinalizar erro de provedor para revisão humana (best-effort, nunca bloqueia o turno):", (e as Error).message);
    }
  }

  private emptyTrace(startedAt: number, stopReason: BrainStopReason, lockToken: string | null): BrainTurnTrace {
    return {
      turnId: null,
      promptVersion: PROMPT_VERSION,
      providerName: this.client.providerName,
      model: this.model,
      startedAt,
      finishedAt: Date.now(),
      durationMs: Date.now() - startedAt,
      stopReason,
      iterationsUsed: 0,
      totalTokens: 0,
      toolCalls: [],
      llmCalls: [],
      finalText: null,
      lockToken,
      lockStillOwnedAtEnd: true,
    };
  }

  private logStop(evt: InboundConversationEvent, reason: BrainStopReason): void {
    console.warn(`[meta_brain_llm] turno encerrado sem resposta — motivo=${reason} conversa=${evt.message.phoneNumberId}__${evt.message.from.slice(-4)}`);
  }
}
