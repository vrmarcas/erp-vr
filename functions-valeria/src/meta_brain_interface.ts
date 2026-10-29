/**
 * meta_brain_interface.ts — Fase 2 (2026-10-21).
 *
 * Interface NEUTRA entre o transporte WhatsApp (meta_webhook.ts) e o
 * futuro "cérebro" conversacional (OpenAI ou Anthropic, Fase 3). Mesmo
 * espírito de `ai_provider.ts` (functions/src) — que já isola Atendimentos
 * do Chatvolt — mas para o lado Meta: o webhook NUNCA deve conhecer um SDK
 * de modelo diretamente, só esta interface.
 *
 * Nesta fase (Fase 2) não existe nenhum cérebro real: `NoOpBrain` é a
 * única implementação, e ela NUNCA produz uma resposta (sempre retorna
 * `null`). Isso é deliberado e é uma camada de segurança adicional: mesmo
 * que `autoSendEnabled` fosse acidentalmente ligado em homologação, nada
 * seria enviado de verdade nesta fase, porque não há cérebro nenhum
 * pedindo um envio.
 *
 * A Fase 3 troca `NoOpBrain` por um `OpenAiBrain`/`AnthropicBrain` que
 * implementa a MESMA interface — webhook, idempotência, persistência de
 * homologação e envio continuam inalterados.
 */
import type { MetaInboundMessage } from "./meta_types";

export interface BrainConversationState {
  modoAtendimento: "ia" | "humano";
  resolvido: boolean;
}

export interface InboundConversationEvent {
  message: MetaInboundMessage;
  conversationState: BrainConversationState;
  /**
   * Rodada "visão e briefing comercial" (2026-10-28) — presente SÓ
   * quando `message.type==="image"` E o download/armazenamento privado
   * (meta_image_intake.ts) teve sucesso NESTE turno. `dataUrl` é base64
   * inline — NUNCA um link (assinado ou não), por isso nunca sai desta
   * memória de processo além da própria chamada à OpenAI. Transitório de
   * propósito: nunca persistido em `MetaInboundMessage`/Firestore (que
   * guarda só a referência estável — `mediaRef`/`storagePath` — nunca os
   * bytes). `null`/ausente = cérebro processa só texto, mesmo
   * comportamento de sempre.
   */
  imageForAnalysis?: { dataUrl: string; mimeType: string } | null;
}

export interface OutboundReplyRequest {
  kind: "text";
  to: string;
  phoneNumberId: string;
  text: string;
  replyToMessageId: string | null;
  idempotencyKey: string;
  /**
   * Fase 3.7H, seção 2 — metadados de rastreabilidade, SEMPRE resolvidos
   * pelo backend no momento em que a resposta foi gerada (nunca
   * reconstruídos depois, nunca inventados para mensagens antigas que
   * não os carregavam). `null`/ausente quando o cérebro que gerou esta
   * resposta não os define (ex.: `NoOpBrain`, que nunca chega a montar
   * um `reply`) — tratado sempre como "versão desconhecida", nunca um
   * valor presumido.
   */
  promptVersion?: string | null;
  model?: string | null;
  /** Identificador único deste TURNO (não da mensagem) — correlaciona a resposta com seus registros de `valeria_briefing_patch_log` (mesmas chamadas de ferramenta que geraram esta resposta). */
  executionId?: string | null;
}

export interface ValeriaBrain {
  readonly nome: string;
  /**
   * Retorna `null` quando o cérebro decide não responder automaticamente
   * (inclui: atendimento humano ativo, cérebro não implementado/pronto, ou
   * qualquer outra razão de negócio) — o chamador NUNCA deve inferir
   * "sem resposta" como erro.
   */
  handleInboundEvent(evt: InboundConversationEvent): Promise<OutboundReplyRequest | null>;
}

/**
 * Implementação de referência desta fase — nunca chama nenhuma API de IA,
 * nunca produz uma solicitação de envio. Existe só para provar que o
 * encadeamento webhook → idempotência → persistência → "cérebro" → envio
 * é testável ponta a ponta sem nenhuma credencial de LLM.
 */
export class NoOpBrain implements ValeriaBrain {
  readonly nome = "noop_fase2";

  async handleInboundEvent(_evt: InboundConversationEvent): Promise<OutboundReplyRequest | null> {
    void _evt;
    return null;
  }
}
