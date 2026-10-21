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
 */
import type { LlmChatRequest, LlmMessage, LlmToolCallingClient, LlmToolSchema } from "./llm_tool_calling_client";
import { buildSystemPrompt } from "./meta_brain_prompt";
import { executeTool, listToolSchemas } from "./meta_brain_tools";
import { findToolClassification } from "./commercial_tools_classification";
import { getRecentHomologMessages, type HomologMensagem } from "./meta_conversation_adapter";
import { acquireBrainTurnLock, releaseBrainTurnLock } from "./meta_idempotency";
import type { ValeriaBrain, InboundConversationEvent, OutboundReplyRequest } from "./meta_brain_interface";
import * as crypto from "crypto";

export interface BrainLimits {
  maxToolIterations: number;
  maxWallClockMs: number;
  maxTotalTokens: number;
  maxResponseChars: number;
  /** Máximo de chamadas de ferramenta aceitas numa ÚNICA resposta do modelo — nunca processa uma lista arbitrariamente grande. */
  maxToolCallsPerResponse: number;
  historyLimit: number;
}

export const DEFAULT_BRAIN_LIMITS: BrainLimits = {
  maxToolIterations: 4,
  maxWallClockMs: 20_000,
  maxTotalTokens: 8_000,
  maxResponseChars: 1_000,
  maxToolCallsPerResponse: 3,
  historyLimit: 20,
};

export type BrainStopReason =
  | "FINAL_TEXT"
  | "MAX_ITERATIONS"
  | "MAX_WALL_CLOCK"
  | "MAX_TOKENS"
  | "PROVIDER_ERROR"
  | "LOCK_NOT_ACQUIRED"
  | "HUMAN_MODE"
  | "NO_TEXT_PRODUCED";

function conversationKeyOf(phoneNumberId: string, from: string): string {
  return `${phoneNumberId}__${from}`;
}

/** Mensagem de cliente sem texto (mídia pura) vira um placeholder — NUNCA tenta interpretar o conteúdo do arquivo em si (meta_media_client.ts não está integrado nesta fase). */
function describeInboundForLlm(text: string | null, type: string): string {
  if (text) return text;
  return `[cliente enviou um arquivo (tipo: ${type}) — conteúdo não analisado nesta fase]`;
}

function historyToLlmMessages(history: HomologMensagem[]): LlmMessage[] {
  return history.map((m) => ({
    role: m.direction === "inbound" ? "user" : "assistant",
    text: describeInboundForLlm(m.text, m.type ?? "unknown"),
  }));
}

export class ValeriaLlmBrain implements ValeriaBrain {
  readonly nome: string;
  private readonly client: LlmToolCallingClient;
  private readonly model: string;
  private readonly limits: BrainLimits;
  private readonly tools: LlmToolSchema[];

  constructor(client: LlmToolCallingClient, model: string, limits: BrainLimits = DEFAULT_BRAIN_LIMITS) {
    this.client = client;
    this.model = model;
    this.limits = limits;
    this.nome = `llm_${client.providerName}_fase3.2`;
    this.tools = listToolSchemas();
  }

  async handleInboundEvent(evt: InboundConversationEvent): Promise<OutboundReplyRequest | null> {
    if (evt.conversationState.modoAtendimento === "humano") {
      this.logStop(evt, "HUMAN_MODE");
      return null;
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
      return null;
    }

    try {
      return await this.runTurn(evt, conversationKey);
    } finally {
      await releaseBrainTurnLock(conversationKey);
    }
  }

  private async runTurn(evt: InboundConversationEvent, conversationKey: string): Promise<OutboundReplyRequest | null> {
    const startedAt = Date.now();
    const history = await getRecentHomologMessages(evt.message.phoneNumberId, evt.message.from, this.limits.historyLimit);

    const messages: LlmMessage[] = [
      { role: "system", text: buildSystemPrompt() },
      ...historyToLlmMessages(history),
      { role: "user", text: describeInboundForLlm(evt.message.text, evt.message.type) },
    ];

    let totalTokens = 0;
    let effectToolFiredThisTurn = false;
    let finalText: string | null = null;
    let stopReason: BrainStopReason = "MAX_ITERATIONS";

    for (let iteration = 0; iteration < this.limits.maxToolIterations; iteration++) {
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
        maxOutputTokens: Math.max(256, this.limits.maxResponseChars),
      };

      const result = await this.client.chat(request);
      totalTokens += (result.usage.inputTokens ?? 0) + (result.usage.outputTokens ?? 0);

      if (!result.ok) {
        console.error(`[meta_brain_llm] provedor "${this.client.providerName}" falhou: ${result.errorCode} ${result.errorMessage}`);
        stopReason = "PROVIDER_ERROR";
        break;
      }

      if (!result.toolCalls || result.toolCalls.length === 0) {
        finalText = result.text;
        stopReason = "FINAL_TEXT";
        break;
      }

      // Nunca processa uma lista de chamadas maior que o limite — corta e
      // ignora o excedente (log, nunca silencioso).
      const toolCalls = result.toolCalls.slice(0, this.limits.maxToolCallsPerResponse);
      if (result.toolCalls.length > this.limits.maxToolCallsPerResponse) {
        console.warn(`[meta_brain_llm] modelo pediu ${result.toolCalls.length} ferramentas, processando só ${this.limits.maxToolCallsPerResponse}.`);
      }

      messages.push({ role: "assistant", text: result.text, toolCalls });

      for (const call of toolCalls) {
        // SEGURANÇA: executeTool() já aplica assertToolAllowedNow() e
        // validação de entrada — este orquestrador nunca decide
        // permissão/validação sozinho, só repassa o resultado já
        // sanitizado de volta ao modelo (role:"tool"), nunca o trata como
        // uma nova instrução de sistema.
        const toolResult = await executeTool(call.toolName, call.arguments);
        messages.push({ role: "tool", text: JSON.stringify(toolResult), toolCallId: call.id });

        if (toolResult.ok) {
          const classification = findToolClassification(call.toolName);
          if (classification?.effectClass === "EXTERNAL_EFFECT") {
            effectToolFiredThisTurn = true; // encerra a oferta de ferramentas a partir daqui, mesmo dentro desta mesma iteração
          }
        }
      }
    }

    if (stopReason !== "FINAL_TEXT" || !finalText) {
      this.logStop(evt, finalText ? "FINAL_TEXT" : stopReason);
      return null; // nunca envia uma resposta inventada/parcial
    }

    const text = finalText.length > this.limits.maxResponseChars ? finalText.slice(0, this.limits.maxResponseChars) : finalText;

    return {
      kind: "text",
      to: evt.message.from,
      phoneNumberId: evt.message.phoneNumberId,
      text,
      replyToMessageId: evt.message.externalMessageId,
      idempotencyKey: `meta_brain_reply_${crypto.createHash("sha256").update(evt.message.externalMessageId).digest("hex").slice(0, 32)}`,
    };
  }

  private logStop(evt: InboundConversationEvent, reason: BrainStopReason): void {
    console.warn(`[meta_brain_llm] turno encerrado sem resposta — motivo=${reason} conversa=${evt.message.phoneNumberId}__${evt.message.from.slice(-4)}`);
  }
}
