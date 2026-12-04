/**
 * meta_message_sender.ts — Fase 2 (2026-10-21): cliente de envio oficial da
 * WhatsApp Cloud API (`POST /{phone_number_id}/messages`).
 *
 * Garantias exigidas pela Fase 2 (seção 6):
 *  - nunca envia a mesma mensagem duas vezes por causa de retry —
 *    reserva atômica via `meta_idempotency.reserveOutboundSend` ANTES de
 *    qualquer chamada HTTP; um retry (de rede ou de worker duplicado) com a
 *    MESMA `idempotencyKey` nunca dispara uma segunda chamada real;
 *  - uma resposta HTTP 200 da Graph API só prova "aceito pela API" —
 *    nunca "entregue"/"lido" (ver `MetaSendResult.status`); entrega/leitura
 *    só chegam depois, via webhook (`MetaStatusEvent`);
 *  - retry automático só para falha de rede/timeout ANTES de qualquer
 *    resposta HTTP (nunca para um envio cujo resultado é ambíguo), e
 *    sempre sob a MESMA reserva de idempotência — nunca cria uma segunda
 *    reserva para a mesma chave de negócio.
 *
 * Isolado do `isMetaAutoSendEnabled()` — este módulo não lê feature flags;
 * é responsabilidade exclusiva do chamador (o futuro orquestrador) nunca
 * invocar `sendMetaTextMessage` enquanto o envio automático estiver
 * desligado. Nesta fase, nenhum caminho de produção chama este módulo
 * automaticamente (ver `meta_webhook.ts` + `meta_brain_interface.ts`).
 */
import { reserveOutboundSend, markOutboundSent, markOutboundFailed } from "./meta_idempotency";
import { META_GRAPH_BASE } from "./meta_media_client";
import { isStrictEmulatorEnvironment } from "./environment_guard";
import type { MetaOutboundRequest, MetaSendResult } from "./meta_types";

const MAX_NETWORK_RETRIES = 2;
const RETRY_BACKOFF_MS = [500, 1500];

/**
 * Rodada "validar o painel real no navegador, com Firebase Emulator"
 * (2026-12-04) — sem isto, `vendedorEnviarMensagemHumanaMeta` faria uma
 * chamada HTTP REAL a `graph.facebook.com` mesmo sob o Functions Emulator
 * (o Emulator Suite não intercepta chamadas de rede de saída). Redireciona
 * para um mock HTTP local SOMENTE quando as DUAS condições seguintes são
 * verdadeiras: (a) `isStrictEmulatorEnvironment()` — projectId demo-*
 * rodando sob o Firestore Emulator, nunca `erp-vrmarcas-homolog` real; (b)
 * `META_GRAPH_BASE_EMULATOR_OVERRIDE` foi explicitamente setado no
 * ambiente do processo (nunca um valor padrão nem uma string vazia).
 * Qualquer uma das duas ausente → usa sempre `META_GRAPH_BASE` real, fail-
 * closed. Nunca lido fora deste arquivo.
 */
function resolveMetaGraphBase(): string {
  const override = process.env.META_GRAPH_BASE_EMULATOR_OVERRIDE;
  if (override && isStrictEmulatorEnvironment()) return override;
  return META_GRAPH_BASE;
}

function buildGraphBody(req: MetaOutboundRequest): Record<string, unknown> {
  const base: Record<string, unknown> = {
    messaging_product: "whatsapp",
    to: req.to,
  };
  if (req.replyToMessageId) base.context = { message_id: req.replyToMessageId };

  switch (req.kind) {
    case "text":
      return { ...base, type: "text", text: { body: req.text ?? "" } };
    case "template":
      return {
        ...base,
        type: "template",
        template: {
          name: req.templateName,
          language: { code: req.templateLanguageCode ?? "pt_BR" },
          components: req.templateComponents ?? [],
        },
      };
    case "image":
      return { ...base, type: "image", image: req.mediaId ? { id: req.mediaId } : { link: req.mediaLink } };
    case "audio":
      return { ...base, type: "audio", audio: req.mediaId ? { id: req.mediaId } : { link: req.mediaLink } };
    case "document":
      return { ...base, type: "document", document: req.mediaId ? { id: req.mediaId } : { link: req.mediaLink } };
    default:
      return base;
  }
}

interface RawAttemptResult {
  httpAttempted: boolean; // false = falhou ANTES de qualquer resposta HTTP (seguro para retry)
  status: MetaSendResult["status"];
  externalMessageId: string | null;
  erro: string | null;
}

async function attemptGraphSend(req: MetaOutboundRequest, accessToken: string, timeoutMs: number): Promise<RawAttemptResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${resolveMetaGraphBase()}/${encodeURIComponent(req.phoneNumberId)}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(buildGraphBody(req)),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.status === 429) {
      return { httpAttempted: true, status: "rate_limited", externalMessageId: null, erro: "META_RATE_LIMITED" };
    }
    if (res.status >= 500) {
      // Falha do lado da Meta, mas JÁ HOUVE resposta HTTP — tratado como
      // "attempted" (não damos retry automático aqui, porque não sabemos
      // com certeza se a mensagem foi ou não aceita antes do erro).
      return { httpAttempted: true, status: "network_error", externalMessageId: null, erro: `META_SERVER_ERROR:${res.status}` };
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { httpAttempted: true, status: "rejected", externalMessageId: null, erro: `META_REJECTED:${res.status}:${body.slice(0, 200)}` };
    }

    const data = (await res.json()) as { messages?: Array<{ id?: string }> };
    const externalMessageId = data.messages?.[0]?.id ?? null;
    if (!externalMessageId) {
      return { httpAttempted: true, status: "rejected", externalMessageId: null, erro: "META_RESPOSTA_SEM_MESSAGE_ID" };
    }
    return { httpAttempted: true, status: "accepted_by_api", externalMessageId, erro: null };
  } catch (e) {
    clearTimeout(timer);
    const isAbort = (e as Error)?.name === "AbortError";
    // httpAttempted=false → seguro para retry, nenhuma resposta chegou a ser recebida.
    return { httpAttempted: false, status: isAbort ? "timeout" : "network_error", externalMessageId: null, erro: isAbort ? "META_TIMEOUT" : "META_NETWORK_ERROR" };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Ponto único de envio real. Idempotente por `req.idempotencyKey` — chamar
 * duas vezes com a mesma chave NUNCA produz um segundo envio.
 */
export async function sendMetaMessage(req: MetaOutboundRequest, accessToken: string, timeoutMs = 15_000): Promise<MetaSendResult> {
  const reservation = await reserveOutboundSend(req.idempotencyKey);

  if (reservation.status === "already_sent") {
    return { ok: true, status: "accepted_by_api", externalMessageId: reservation.externalMessageId, erro: null };
  }
  if (reservation.status === "already_in_flight") {
    return { ok: false, status: "already_in_flight", externalMessageId: null, erro: "SEND_JA_EM_ANDAMENTO_OU_FALHOU_ANTES" };
  }

  let attempt: RawAttemptResult = { httpAttempted: false, status: "network_error", externalMessageId: null, erro: null };
  for (let i = 0; i <= MAX_NETWORK_RETRIES; i++) {
    attempt = await attemptGraphSend(req, accessToken, timeoutMs);
    if (attempt.httpAttempted) break; // só repete falha PRÉ-HTTP (rede/timeout puros)
    if (i < MAX_NETWORK_RETRIES) await sleep(RETRY_BACKOFF_MS[i] ?? 1500);
  }

  if (attempt.status === "accepted_by_api" && attempt.externalMessageId) {
    await markOutboundSent(req.idempotencyKey, attempt.externalMessageId);
    return { ok: true, status: "accepted_by_api", externalMessageId: attempt.externalMessageId, erro: null };
  }

  await markOutboundFailed(req.idempotencyKey, attempt.erro ?? "ERRO_DESCONHECIDO");
  return { ok: false, status: attempt.status, externalMessageId: null, erro: attempt.erro };
}
