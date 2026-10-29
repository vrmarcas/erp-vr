/**
 * meta_types.ts — Fase 2 (2026-10-21): tipos canônicos da integração direta
 * com a WhatsApp Cloud API (Meta), independente do Chatvolt.
 *
 * Nenhum tipo aqui conhece Chatvolt, OpenAI ou Anthropic. O objetivo é que
 * `meta_event_parser.ts` traduza o payload nativo da Meta para estas formas
 * ANTES de qualquer outro módulo tocar nos dados — todo o resto do pipeline
 * (idempotência, persistência de homologação, futuro "cérebro") trabalha
 * só com estes tipos.
 */

export type MetaMessageType =
  | "text"
  | "image"
  | "audio"
  | "document"
  | "video"
  | "sticker"
  | "location"
  | "contacts"
  | "button"
  | "interactive"
  | "unsupported";

export interface MetaMediaRef {
  mediaId: string;
  mimeType: string | null;
  sha256: string | null;
  filename: string | null;
  /** Legenda associada à mídia (caption), quando presente. */
  caption: string | null;
}

/** Mensagem recebida de um cliente, já normalizada — nunca confundir com um status de envio. */
export interface MetaInboundMessage {
  kind: "inbound_message";
  provider: "meta_whatsapp";
  /** `phone_number_id` do número de negócio que recebeu (nosso número de teste nesta fase). */
  phoneNumberId: string;
  wabaId: string | null;
  /** `wamid` — id de mensagem da Meta, globalmente único por número. */
  externalMessageId: string;
  /** Telefone do remetente (cliente), formato E.164 sem "+", como a Meta envia. */
  from: string;
  /** Epoch ms (a Meta manda em segundos — já convertido aqui). */
  timestampMs: number;
  direction: "inbound";
  type: MetaMessageType;
  text: string | null;
  mediaRef: MetaMediaRef | null;
  /** Id da mensagem à qual esta é uma resposta (`context.id`), se houver. */
  contextMessageId: string | null;
  /**
   * Fase 3.6G.1 — nome de exibição do perfil do WhatsApp do remetente
   * (`contacts[].profile.name` do payload, casado por `wa_id`) — NUNCA o
   * mesmo que um nome confirmado pelo cliente na conversa (apelidos,
   * nomes de empresa, emojis são comuns aqui; tratado sempre como
   * confiança baixa/média, nunca alta — ver meta_name_identification.ts).
   * `null` quando a Meta não mandou ou não foi possível casar o contato.
   */
  profileName: string | null;
  /** Chave de deduplicação — sempre o `externalMessageId` quando presente. */
  dedupeKey: string;
  /** Payload bruto, só para diagnóstico — nunca usado para decisão de negócio. */
  raw: unknown;
}

export type MetaDeliveryStatus = "sent" | "delivered" | "read" | "failed";

/** Confirmação de entrega/leitura/falha — NUNCA é uma mensagem nova de cliente. */
export interface MetaStatusEvent {
  kind: "status";
  provider: "meta_whatsapp";
  phoneNumberId: string;
  wabaId: string | null;
  externalMessageId: string;
  status: MetaDeliveryStatus;
  timestampMs: number;
  /** Destinatário a quem a mensagem original foi enviada (cliente). */
  recipientId: string;
  errors: Array<{ code: number; title: string; message: string | null }> | null;
  dedupeKey: string;
  raw: unknown;
}

/** Evento que a Meta mandou mas que não reconhecemos ou não sabemos tratar — nunca descartado silenciosamente. */
export interface MetaUnsupportedEvent {
  kind: "unsupported";
  reason: string;
  raw: unknown;
}

/**
 * Coexistence — mensagem enviada pelo PRÓPRIO vendedor, direto pelo app
 * WhatsApp Business (ou dispositivo companion), nunca pelo backend. NUNCA
 * confundir com `MetaInboundMessage` (cliente) nem com `MetaStatusEvent`
 * (confirmação de uma mensagem que NÓS enviamos) — é um terceiro tipo de
 * evento, estruturalmente distinto no payload da Meta (`message_echoes`,
 * nunca `messages`/`statuses`).
 */
export interface MetaHumanEchoMessage {
  kind: "human_echo";
  provider: "meta_whatsapp";
  phoneNumberId: string;
  wabaId: string | null;
  /** `wamid` da mensagem enviada pelo vendedor. */
  externalMessageId: string;
  /** Número de negócio que enviou (o nosso, não o do cliente). */
  from: string;
  /** Cliente que recebeu — é com QUEM a conversa precisa ser associada. */
  to: string;
  timestampMs: number;
  type: MetaMessageType;
  text: string | null;
  dedupeKey: string;
  raw: unknown;
}

/**
 * Coexistence — sincronização de estado do app (contatos/app state), nunca
 * mensagem nova. Tratamento mínimo: reconhecer, registrar de forma
 * idempotente, nunca alimentar conversa/IA/comercial.
 */
export interface MetaAppStateSyncEvent {
  kind: "app_state_sync";
  phoneNumberId: string;
  wabaId: string | null;
  dedupeKey: string;
  raw: unknown;
}

/**
 * Coexistence — sincronização de histórico (one-time, até 6 meses de
 * conversa). Tratamento mínimo deliberado (nunca sincronização completa
 * mensagem-a-mensagem nesta fase): só metadados do chunk, nunca cria
 * conversa/orçamento/efeito comercial.
 */
export interface MetaHistorySyncEvent {
  kind: "history_sync";
  phoneNumberId: string;
  wabaId: string | null;
  dedupeKey: string;
  phase: number | null;
  chunkOrder: number | null;
  progress: number | null;
  threadCount: number;
  messageCount: number;
  hasErrors: boolean;
  raw: unknown;
}

export type MetaCanonicalEvent =
  | MetaInboundMessage
  | MetaStatusEvent
  | MetaHumanEchoMessage
  | MetaAppStateSyncEvent
  | MetaHistorySyncEvent
  | MetaUnsupportedEvent;

// ── Envio ──────────────────────────────────────────────────────────────────

export type MetaOutboundKind = "text" | "template" | "image" | "audio" | "document";

export interface MetaOutboundRequest {
  kind: MetaOutboundKind;
  phoneNumberId: string;
  to: string;
  /** Chave de negócio fornecida pelo chamador — garante que um retry nunca produz um segundo envio real. */
  idempotencyKey: string;
  text?: string;
  /** Id da mensagem do cliente à qual esta resposta se refere (usa `context.message_id` da Graph API). */
  replyToMessageId?: string;
  templateName?: string;
  templateLanguageCode?: string;
  templateComponents?: unknown[];
  mediaId?: string;
  mediaLink?: string;
}

/**
 * Três estados bem distintos — nunca conflatados (requisito da Fase 2,
 * seção 6): aceito pela API != enviado pela rede WhatsApp != entregue no
 * aparelho != lido pelo cliente. Este tipo cobre só o retorno imediato da
 * chamada HTTP — "entregue"/"lido" só chegam depois, via MetaStatusEvent.
 */
export interface MetaSendResult {
  ok: boolean;
  /** "accepted_by_api" é o único estado de sucesso possível aqui — nunca "delivered"/"read". */
  status: "accepted_by_api" | "rejected" | "rate_limited" | "timeout" | "network_error" | "channel_disabled" | "already_in_flight";
  externalMessageId: string | null;
  /** Código de erro normalizado — nunca stack trace/corpo cru da Meta. */
  erro: string | null;
}
