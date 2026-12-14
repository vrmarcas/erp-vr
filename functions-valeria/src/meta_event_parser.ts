/**
 * meta_event_parser.ts — Fase 2 (2026-10-21): normalização do payload nativo
 * da WhatsApp Cloud API para `MetaCanonicalEvent[]` (meta_types.ts).
 *
 * Formato real da Meta (resumo): `{ entry: [{ id: wabaId, changes: [{
 * field: "messages", value: { messaging_product, metadata: { phone_number_id },
 * contacts: [...], messages?: [...], statuses?: [...] } }] }] }`.
 *
 * Diferença estrutural importante em relação ao Chatvolt (documentada na
 * auditoria Fase 1): a Meta nunca devolve, no array `messages[]`, uma
 * mensagem que o PRÓPRIO backend enviou — mensagens enviadas por nós geram
 * só entradas em `statuses[]` (sent/delivered/read/failed), nunca em
 * `messages[]`. Por isso não existe aqui um problema de "eco" equivalente
 * ao do Chatvolt — a separação estrutural messages[] vs statuses[] já
 * garante que uma resposta nossa nunca vira um novo pedido de atendimento.
 * Ainda assim, nunca presumir isso silenciosamente: os testes cobrem
 * explicitamente que um `statuses[]` nunca produz um `MetaInboundMessage`.
 *
 * Esta função NUNCA lança exceção — payload inesperado vira
 * `MetaUnsupportedEvent`, nunca derruba o webhook inteiro.
 */
import * as crypto from "crypto";
import type {
  MetaAppStateSyncEvent,
  MetaCanonicalEvent,
  MetaDeliveryStatus,
  MetaHistorySyncEvent,
  MetaHumanEchoMessage,
  MetaInboundMessage,
  MetaMediaRef,
  MetaMessageType,
  MetaStatusEvent,
} from "./meta_types";

const KNOWN_MEDIA_TYPES: MetaMessageType[] = ["image", "audio", "document", "video", "sticker"];

function toEpochMs(sec: unknown): number {
  const n = typeof sec === "string" ? Number(sec) : typeof sec === "number" ? sec : NaN;
  if (!Number.isFinite(n) || n <= 0) return Date.now();
  // A Meta manda timestamp em segundos (string) — detecta e converte.
  return n < 1e12 ? n * 1000 : n;
}

function fallbackDedupeKey(phoneNumberId: string, from: string, timestampMs: number, type: string): string {
  const raw = `${phoneNumberId}:${from}:${timestampMs}:${type}`;
  return "fallback_" + crypto.createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

function extractMediaRef(msg: Record<string, unknown>, type: MetaMessageType): MetaMediaRef | null {
  if (!KNOWN_MEDIA_TYPES.includes(type)) return null;
  const body = msg[type] as Record<string, unknown> | undefined;
  if (!body || typeof body.id !== "string") return null;
  return {
    mediaId: body.id,
    mimeType: typeof body.mime_type === "string" ? body.mime_type : null,
    sha256: typeof body.sha256 === "string" ? body.sha256 : null,
    filename: typeof body.filename === "string" ? body.filename : null,
    caption: typeof body.caption === "string" ? body.caption : null,
  };
}

/** Fase 3.6G.1 — `contacts[].profile.name`, casado por `wa_id` (nunca por posição no array — a Meta não garante ordem correspondente a `messages[]`). */
function findProfileName(contacts: Array<Record<string, unknown>>, from: string): string | null {
  for (const c of contacts) {
    if (typeof c.wa_id === "string" && c.wa_id === from) {
      const profile = c.profile as Record<string, unknown> | undefined;
      return typeof profile?.name === "string" && profile.name.trim() ? profile.name.trim() : null;
    }
  }
  return null;
}

function parseOneMessage(
  msg: Record<string, unknown>,
  phoneNumberId: string,
  wabaId: string | null,
  contacts: Array<Record<string, unknown>> = []
): MetaInboundMessage | MetaUnsupportedWrapped {
  const externalMessageId = typeof msg.id === "string" ? msg.id : null;
  const from = typeof msg.from === "string" ? msg.from : null;
  const timestampMs = toEpochMs(msg.timestamp);
  const typeRaw = typeof msg.type === "string" ? msg.type : "unsupported";

  if (!from) {
    return { unsupported: true, reason: "MENSAGEM_SEM_REMETENTE", raw: msg };
  }

  const type: MetaMessageType = (
    ["text", "image", "audio", "document", "video", "sticker", "location", "contacts", "button", "interactive"] as const
  ).includes(typeRaw as never)
    ? (typeRaw as MetaMessageType)
    : "unsupported";

  const dedupeKey = externalMessageId ?? fallbackDedupeKey(phoneNumberId, from, timestampMs, type);

  let text: string | null = null;
  if (type === "text" && msg.text && typeof (msg.text as Record<string, unknown>).body === "string") {
    text = (msg.text as Record<string, unknown>).body as string;
  } else if (type === "button" && msg.button && typeof (msg.button as Record<string, unknown>).text === "string") {
    text = (msg.button as Record<string, unknown>).text as string;
  } else if (type === "interactive") {
    const interactive = msg.interactive as Record<string, unknown> | undefined;
    const btnReply = interactive?.button_reply as Record<string, unknown> | undefined;
    const listReply = interactive?.list_reply as Record<string, unknown> | undefined;
    text = (typeof btnReply?.title === "string" && btnReply.title) || (typeof listReply?.title === "string" && listReply.title) || null;
  }

  const context = msg.context as Record<string, unknown> | undefined;
  const contextMessageId = typeof context?.id === "string" ? context.id : null;

  return {
    kind: "inbound_message",
    provider: "meta_whatsapp",
    phoneNumberId,
    wabaId,
    externalMessageId: externalMessageId ?? dedupeKey,
    from,
    timestampMs,
    direction: "inbound",
    type,
    text,
    mediaRef: extractMediaRef(msg, type),
    contextMessageId,
    profileName: findProfileName(contacts, from),
    dedupeKey,
    raw: msg,
  };
}

interface MetaUnsupportedWrapped {
  unsupported: true;
  reason: string;
  raw: unknown;
}

function isUnsupportedWrapped(x: unknown): x is MetaUnsupportedWrapped {
  return !!x && typeof x === "object" && (x as Record<string, unknown>).unsupported === true;
}

const STATUS_VALUES: MetaDeliveryStatus[] = ["sent", "delivered", "read", "failed"];

function parseOneStatus(
  st: Record<string, unknown>,
  phoneNumberId: string,
  wabaId: string | null
): MetaStatusEvent | MetaUnsupportedWrapped {
  const externalMessageId = typeof st.id === "string" ? st.id : null;
  const statusRaw = typeof st.status === "string" ? st.status : "";
  const recipientId = typeof st.recipient_id === "string" ? st.recipient_id : null;

  if (!externalMessageId || !recipientId) {
    return { unsupported: true, reason: "STATUS_SEM_ID_OU_DESTINATARIO", raw: st };
  }
  if (!STATUS_VALUES.includes(statusRaw as MetaDeliveryStatus)) {
    return { unsupported: true, reason: `STATUS_DESCONHECIDO:${statusRaw}`, raw: st };
  }

  const timestampMs = toEpochMs(st.timestamp);
  const errorsRaw = Array.isArray(st.errors) ? (st.errors as Array<Record<string, unknown>>) : null;

  return {
    kind: "status",
    provider: "meta_whatsapp",
    phoneNumberId,
    wabaId,
    externalMessageId,
    status: statusRaw as MetaDeliveryStatus,
    timestampMs,
    recipientId,
    errors: errorsRaw
      ? errorsRaw.map((e) => ({
          code: typeof e.code === "number" ? e.code : -1,
          title: typeof e.title === "string" ? e.title : "ERRO_SEM_TITULO",
          message: typeof e.message === "string" ? e.message : null,
        }))
      : null,
    // Status não precisa de fallback hash — id+status já é único o bastante para dedupe.
    dedupeKey: `status:${externalMessageId}:${statusRaw}`,
    raw: st,
  };
}

/**
 * `message_echoes[]` — formato verbatim confirmado na documentação oficial
 * (2026-10-29): `{from: BUSINESS_NUMBER, to: CUSTOMER_NUMBER, id, timestamp,
 * type, <type>: {...}}`. Estrutura DIFERENTE de `messages[]` — nunca o
 * mesmo parser (nenhum `context`/`contacts` aqui; `to`, não `from`, é quem
 * identifica a conversa).
 */
function parseOneHumanEcho(
  echo: Record<string, unknown>,
  phoneNumberId: string,
  wabaId: string | null
): MetaHumanEchoMessage | MetaUnsupportedWrapped {
  const externalMessageId = typeof echo.id === "string" ? echo.id : null;
  const from = typeof echo.from === "string" ? echo.from : null;
  const to = typeof echo.to === "string" ? echo.to : null;

  if (!externalMessageId || !from || !to) {
    return { unsupported: true, reason: "ECHO_SEM_ID_OU_DESTINATARIOS", raw: echo };
  }

  const timestampMs = toEpochMs(echo.timestamp);
  const typeRaw = typeof echo.type === "string" ? echo.type : "unsupported";
  const type: MetaMessageType = (
    ["text", "image", "audio", "document", "video", "sticker", "location", "contacts", "button", "interactive"] as const
  ).includes(typeRaw as never)
    ? (typeRaw as MetaMessageType)
    : "unsupported";

  let text: string | null = null;
  if (type === "text" && echo.text && typeof (echo.text as Record<string, unknown>).body === "string") {
    text = (echo.text as Record<string, unknown>).body as string;
  }

  return {
    kind: "human_echo",
    provider: "meta_whatsapp",
    phoneNumberId,
    wabaId,
    externalMessageId,
    from,
    to,
    timestampMs,
    type,
    text,
    dedupeKey: `human_echo:${externalMessageId}`,
    raw: echo,
  };
}

/**
 * `smb_app_state_sync` — sincronização de contatos/estado do app. Payload
 * nunca totalmente especificado publicamente (achado desta rodada); por
 * isso o tratamento é deliberadamente mínimo — só uma chave de dedupe
 * estável, nunca interpretação de conteúdo.
 */
function parseAppStateSync(change: Record<string, unknown>, phoneNumberId: string, wabaId: string | null): MetaAppStateSyncEvent {
  const raw = JSON.stringify(change);
  const hash = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 32);
  return {
    kind: "app_state_sync",
    phoneNumberId,
    wabaId,
    dedupeKey: `app_state_sync:${phoneNumberId}:${hash}`,
    raw: change,
  };
}

/**
 * `history` — formato verbatim confirmado (2026-10-29):
 * `value.history[].{metadata:{phase,chunk_order,progress}, threads[].messages[]}`,
 * ou, quando o compartilhamento foi recusado pelo vendedor, um payload SEM
 * `entry` com `history[].errors[]` (código 2593109). Tratamento
 * deliberadamente mínimo (nunca sincroniza mensagem a mensagem nesta fase —
 * só metadados do chunk, nunca cria/atualiza conversa real).
 */
function parseHistorySync(value: Record<string, unknown>, phoneNumberId: string, wabaId: string | null): MetaHistorySyncEvent {
  const historyArr = Array.isArray(value.history) ? (value.history as Array<Record<string, unknown>>) : [];
  const first = historyArr[0] ?? {};
  const metadata = (first.metadata as Record<string, unknown> | undefined) ?? {};
  const threads = Array.isArray(first.threads) ? (first.threads as Array<Record<string, unknown>>) : [];
  const messageCount = threads.reduce((sum, t) => sum + (Array.isArray(t.messages) ? (t.messages as unknown[]).length : 0), 0);
  const hasErrors = historyArr.some((h) => Array.isArray(h.errors) && (h.errors as unknown[]).length > 0);

  const phase = typeof metadata.phase === "number" ? metadata.phase : null;
  const chunkOrder = typeof metadata.chunk_order === "number" ? metadata.chunk_order : null;
  const progress = typeof metadata.progress === "number" ? metadata.progress : null;

  return {
    kind: "history_sync",
    phoneNumberId,
    wabaId,
    dedupeKey: `history_sync:${phoneNumberId}:${phase ?? "x"}:${chunkOrder ?? "x"}`,
    phase,
    chunkOrder,
    progress,
    threadCount: threads.length,
    messageCount,
    hasErrors,
    raw: { phase, chunkOrder, progress, threadCount: threads.length, messageCount, hasErrors }, // NUNCA o conteúdo das mensagens — só metadados, mesmo em diagnóstico.
  };
}

/**
 * Nunca lança. Payload totalmente alheio ao formato esperado vira um único
 * MetaUnsupportedEvent — o chamador decide se loga/ignora, mas o processo
 * nunca derruba o restante do lote por causa de uma `change` malformada.
 */
export function parseMetaWebhookPayload(body: unknown): MetaCanonicalEvent[] {
  const events: MetaCanonicalEvent[] = [];

  if (!body || typeof body !== "object") {
    return [{ kind: "unsupported", reason: "CORPO_NAO_E_OBJETO", raw: body }];
  }

  // `history` com compartilhamento RECUSADO pelo vendedor no app — formato
  // verbatim confirmado (2026-10-29): SEM `entry` nenhum, só
  // `{messaging_product, metadata, history:[{errors:[...]}]}`. Única
  // exceção ao formato padrão `entry[]` — detectada antes da checagem
  // genérica de `entry`, senão cairia em "SEM_ENTRY_ARRAY" sem rastro do
  // motivo real (histórico recusado é um evento observável, não um erro de
  // formato).
  const bodyObj = body as Record<string, unknown>;
  if (!("entry" in bodyObj) && Array.isArray(bodyObj.history)) {
    const phoneNumberId =
      typeof (bodyObj.metadata as Record<string, unknown> | undefined)?.phone_number_id === "string"
        ? ((bodyObj.metadata as Record<string, unknown>).phone_number_id as string)
        : "desconhecido";
    return [parseHistorySync(bodyObj, phoneNumberId, null)];
  }

  const entries = bodyObj.entry;
  if (!Array.isArray(entries) || entries.length === 0) {
    return [{ kind: "unsupported", reason: "SEM_ENTRY_ARRAY", raw: body }];
  }

  for (const entry of entries) {
    if (!entry || typeof entry !== "object") {
      events.push({ kind: "unsupported", reason: "ENTRY_INVALIDA", raw: entry });
      continue;
    }
    const wabaId = typeof (entry as Record<string, unknown>).id === "string" ? ((entry as Record<string, unknown>).id as string) : null;
    const changes = (entry as Record<string, unknown>).changes;
    if (!Array.isArray(changes) || changes.length === 0) {
      events.push({ kind: "unsupported", reason: "ENTRY_SEM_CHANGES", raw: entry });
      continue;
    }

    for (const change of changes) {
      if (!change || typeof change !== "object") {
        events.push({ kind: "unsupported", reason: "CHANGE_INVALIDA", raw: change });
        continue;
      }
      const field = (change as Record<string, unknown>).field;
      const value = (change as Record<string, unknown>).value as Record<string, unknown> | undefined;

      if (!value || typeof value !== "object") {
        events.push({ kind: "unsupported", reason: `CHANGE_SEM_VALUE:${String(field)}`, raw: change });
        continue;
      }

      const phoneNumberId =
        typeof (value.metadata as Record<string, unknown> | undefined)?.phone_number_id === "string"
          ? ((value.metadata as Record<string, unknown>).phone_number_id as string)
          : null;

      if (!phoneNumberId) {
        events.push({ kind: "unsupported", reason: "VALUE_SEM_PHONE_NUMBER_ID", raw: value });
        continue;
      }

      // Coexistence — mensagem enviada pelo próprio vendedor direto no app
      // WhatsApp Business (`message_echoes[]`, formato verbatim confirmado
      // em 2026-10-29). Implementado de verdade (achado da Fase 2B
      // fechado nesta rodada) — ver meta_conversation_adapter.ts para a
      // persistência e meta_webhook.ts para o bloqueio de resposta
      // automática concorrente.
      if (field === "smb_message_echoes") {
        const echoes = Array.isArray(value.message_echoes) ? (value.message_echoes as Array<Record<string, unknown>>) : [];
        if (echoes.length === 0) {
          events.push({ kind: "unsupported", reason: "ECHO_SEM_MESSAGE_ECHOES", raw: value });
          continue;
        }
        for (const echo of echoes) {
          const parsed = parseOneHumanEcho(echo, phoneNumberId, wabaId);
          events.push(isUnsupportedWrapped(parsed) ? { kind: "unsupported", reason: parsed.reason, raw: parsed.raw } : parsed);
        }
        continue;
      }

      // Coexistence — sincronização de contatos/estado do app. Payload
      // nunca totalmente especificado publicamente — tratamento mínimo
      // deliberado (só reconhece e registra, nunca interpreta conteúdo).
      if (field === "smb_app_state_sync") {
        events.push(parseAppStateSync(change as Record<string, unknown>, phoneNumberId, wabaId));
        continue;
      }

      // Coexistence — sincronização de histórico (one-time, formato
      // verbatim confirmado em 2026-10-29). Tratamento mínimo deliberado —
      // ver parseHistorySync (nunca persiste mensagem a mensagem).
      if (field === "history") {
        events.push(parseHistorySync(value, phoneNumberId, wabaId));
        continue;
      }

      if (field !== "messages") {
        events.push({ kind: "unsupported", reason: `CHANGE_FIELD_NAO_SUPORTADO:${String(field)}`, raw: change });
        continue;
      }

      const messages = Array.isArray(value.messages) ? (value.messages as Array<Record<string, unknown>>) : [];
      const statuses = Array.isArray(value.statuses) ? (value.statuses as Array<Record<string, unknown>>) : [];
      const contacts = Array.isArray(value.contacts) ? (value.contacts as Array<Record<string, unknown>>) : [];

      if (messages.length === 0 && statuses.length === 0) {
        events.push({ kind: "unsupported", reason: "VALUE_SEM_MESSAGES_NEM_STATUSES", raw: value });
        continue;
      }

      for (const msg of messages) {
        const parsed = parseOneMessage(msg, phoneNumberId, wabaId, contacts);
        events.push(isUnsupportedWrapped(parsed) ? { kind: "unsupported", reason: parsed.reason, raw: parsed.raw } : parsed);
      }
      for (const st of statuses) {
        const parsed = parseOneStatus(st, phoneNumberId, wabaId);
        events.push(isUnsupportedWrapped(parsed) ? { kind: "unsupported", reason: parsed.reason, raw: parsed.raw } : parsed);
      }
    }
  }

  return events;
}
