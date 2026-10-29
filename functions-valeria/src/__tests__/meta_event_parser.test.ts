/**
 * meta_event_parser.test.ts — Fase 2. Cobre cenários 6-13 e 16 do checklist
 * (corpo malformado, texto/imagem/áudio/documento, status
 * entrega/leitura/falha, eventos fora de ordem na entrada — a ordenação em
 * si é responsabilidade de meta_idempotency.shouldApplyStatusTransition,
 * testada em meta_idempotency.test.ts).
 */
import { parseMetaWebhookPayload } from "../meta_event_parser";
import type { MetaInboundMessage, MetaStatusEvent, MetaUnsupportedEvent } from "../meta_types";

function wrap(value: Record<string, unknown>) {
  return { entry: [{ id: "waba_123", changes: [{ field: "messages", value }] }] };
}

const METADATA = { phone_number_id: "1234567890" };

describe("parseMetaWebhookPayload — corpos malformados", () => {
  test("corpo não é objeto → unsupported, nunca lança", () => {
    const events = parseMetaWebhookPayload("isso não é json de verdade" as unknown);
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("unsupported");
  });

  test("corpo sem entry[] → unsupported", () => {
    const events = parseMetaWebhookPayload({ foo: "bar" });
    expect(events[0].kind).toBe("unsupported");
  });

  test("entry sem changes[] → unsupported, não derruba o lote inteiro", () => {
    const events = parseMetaWebhookPayload({ entry: [{ id: "x" }] });
    expect(events[0].kind).toBe("unsupported");
  });

  test("value sem phone_number_id → unsupported", () => {
    const events = parseMetaWebhookPayload(wrap({ metadata: {}, messages: [{ id: "m1" }] }));
    expect(events[0].kind).toBe("unsupported");
  });

  test("smb_message_echoes sem metadata.phone_number_id → unsupported (mesma exigência de qualquer outro campo)", () => {
    const events = parseMetaWebhookPayload({
      entry: [{ id: "waba_123", changes: [{ field: "smb_message_echoes", value: { message_echoes: [{ id: "echo1" }] } }] }],
    });
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("unsupported");
    expect((events[0] as { reason: string }).reason).toBe("VALUE_SEM_PHONE_NUMBER_ID");
  });

  test("smb_app_state_sync sem metadata.phone_number_id → unsupported", () => {
    const events = parseMetaWebhookPayload({
      entry: [{ id: "waba_123", changes: [{ field: "smb_app_state_sync", value: {} }] }],
    });
    expect((events[0] as { reason: string }).reason).toBe("VALUE_SEM_PHONE_NUMBER_ID");
  });

  test("change com field != 'messages' → unsupported, não processado como mensagem", () => {
    const events = parseMetaWebhookPayload({
      entry: [{ id: "waba_123", changes: [{ field: "account_update", value: { foo: 1 } }] }],
    });
    expect(events[0].kind).toBe("unsupported");
  });

  test("null body → unsupported sem lançar", () => {
    expect(() => parseMetaWebhookPayload(null)).not.toThrow();
  });
});

describe("parseMetaWebhookPayload — mensagens inbound por tipo", () => {
  test("mensagem de texto", () => {
    const events = parseMetaWebhookPayload(
      wrap({
        metadata: METADATA,
        messages: [{ id: "wamid.TEXT1", from: "556299990000", timestamp: "1700000000", type: "text", text: { body: "Olá, quero um orçamento" } }],
      })
    );
    expect(events).toHaveLength(1);
    const msg = events[0] as MetaInboundMessage;
    expect(msg.kind).toBe("inbound_message");
    expect(msg.type).toBe("text");
    expect(msg.text).toBe("Olá, quero um orçamento");
    expect(msg.externalMessageId).toBe("wamid.TEXT1");
    expect(msg.dedupeKey).toBe("wamid.TEXT1");
    expect(msg.from).toBe("556299990000");
    expect(msg.direction).toBe("inbound");
  });

  test("mensagem com imagem — mediaRef populado, texto null", () => {
    const events = parseMetaWebhookPayload(
      wrap({
        metadata: METADATA,
        messages: [
          {
            id: "wamid.IMG1",
            from: "556299990000",
            timestamp: "1700000001",
            type: "image",
            image: { id: "media_abc", mime_type: "image/jpeg", sha256: "deadbeef", caption: "foto do produto" },
          },
        ],
      })
    );
    const msg = events[0] as MetaInboundMessage;
    expect(msg.type).toBe("image");
    expect(msg.text).toBeNull();
    expect(msg.mediaRef).toEqual({ mediaId: "media_abc", mimeType: "image/jpeg", sha256: "deadbeef", filename: null, caption: "foto do produto" });
  });

  test("mensagem com áudio — mediaRef populado", () => {
    const events = parseMetaWebhookPayload(
      wrap({
        metadata: METADATA,
        messages: [{ id: "wamid.AUD1", from: "556299990000", timestamp: "1700000002", type: "audio", audio: { id: "media_audio1", mime_type: "audio/ogg" } }],
      })
    );
    const msg = events[0] as MetaInboundMessage;
    expect(msg.type).toBe("audio");
    expect(msg.mediaRef?.mediaId).toBe("media_audio1");
  });

  test("mensagem com documento — mediaRef com filename", () => {
    const events = parseMetaWebhookPayload(
      wrap({
        metadata: METADATA,
        messages: [
          {
            id: "wamid.DOC1",
            from: "556299990000",
            timestamp: "1700000003",
            type: "document",
            document: { id: "media_doc1", mime_type: "application/pdf", filename: "especificacao.pdf" },
          },
        ],
      })
    );
    const msg = events[0] as MetaInboundMessage;
    expect(msg.type).toBe("document");
    expect(msg.mediaRef?.filename).toBe("especificacao.pdf");
  });

  test("tipo não reconhecido (ex.: 'system') vira type:'unsupported', mas o evento continua sendo um inbound_message válido (nunca descartado)", () => {
    const events = parseMetaWebhookPayload(
      wrap({ metadata: METADATA, messages: [{ id: "wamid.SYS1", from: "556299990000", timestamp: "1700000004", type: "system", system: {} }] })
    );
    const msg = events[0] as MetaInboundMessage;
    expect(msg.kind).toBe("inbound_message");
    expect(msg.type).toBe("unsupported");
  });

  test("mensagem sem 'from' → unsupported (nunca cria inbound_message sem remetente identificável)", () => {
    const events = parseMetaWebhookPayload(wrap({ metadata: METADATA, messages: [{ id: "wamid.X", timestamp: "1700000005", type: "text", text: { body: "oi" } }] }));
    expect(events[0].kind).toBe("unsupported");
  });

  test("mensagem com context.id → contextMessageId preenchido (resposta a mensagem anterior)", () => {
    const events = parseMetaWebhookPayload(
      wrap({
        metadata: METADATA,
        messages: [{ id: "wamid.REPLY1", from: "556299990000", timestamp: "1700000006", type: "text", text: { body: "sim" }, context: { id: "wamid.ORIGINAL" } }],
      })
    );
    const msg = events[0] as MetaInboundMessage;
    expect(msg.contextMessageId).toBe("wamid.ORIGINAL");
  });
});

describe("parseMetaWebhookPayload — status (nunca viram inbound_message)", () => {
  test("status 'delivered'", () => {
    const events = parseMetaWebhookPayload(
      wrap({ metadata: METADATA, statuses: [{ id: "wamid.SENT1", status: "delivered", timestamp: "1700000010", recipient_id: "556299990000" }] })
    );
    expect(events).toHaveLength(1);
    const st = events[0] as MetaStatusEvent;
    expect(st.kind).toBe("status");
    expect(st.status).toBe("delivered");
  });

  test("status 'read'", () => {
    const events = parseMetaWebhookPayload(
      wrap({ metadata: METADATA, statuses: [{ id: "wamid.SENT1", status: "read", timestamp: "1700000011", recipient_id: "556299990000" }] })
    );
    expect((events[0] as MetaStatusEvent).status).toBe("read");
  });

  test("status 'failed' com errors[]", () => {
    const events = parseMetaWebhookPayload(
      wrap({
        metadata: METADATA,
        statuses: [
          {
            id: "wamid.SENT2",
            status: "failed",
            timestamp: "1700000012",
            recipient_id: "556299990000",
            errors: [{ code: 131026, title: "Message undeliverable", message: "Recipient opted out" }],
          },
        ],
      })
    );
    const st = events[0] as MetaStatusEvent;
    expect(st.status).toBe("failed");
    expect(st.errors?.[0].code).toBe(131026);
  });

  test("status nunca produz um MetaInboundMessage — diferença estrutural vs. eco do Chatvolt", () => {
    const events = parseMetaWebhookPayload(
      wrap({ metadata: METADATA, statuses: [{ id: "wamid.SENT3", status: "sent", timestamp: "1700000013", recipient_id: "556299990000" }] })
    );
    expect(events.every((e) => e.kind !== "inbound_message")).toBe(true);
  });

  test("status com valor desconhecido → unsupported, nunca propagado como status válido", () => {
    const events = parseMetaWebhookPayload(
      wrap({ metadata: METADATA, statuses: [{ id: "wamid.SENT4", status: "deferred_unknown_value", timestamp: "1700000014", recipient_id: "556299990000" }] })
    );
    expect(events[0].kind).toBe("unsupported");
  });

  test("lote misto: uma mensagem + um status no mesmo evento → dois eventos canônicos distintos", () => {
    const events = parseMetaWebhookPayload(
      wrap({
        metadata: METADATA,
        messages: [{ id: "wamid.MIX1", from: "556299990000", timestamp: "1700000020", type: "text", text: { body: "oi" } }],
        statuses: [{ id: "wamid.MIX2", status: "sent", timestamp: "1700000021", recipient_id: "556299990000" }],
      })
    );
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.kind).sort()).toEqual(["inbound_message", "status"]);
  });
});

describe("parseMetaWebhookPayload — timestamp", () => {
  test("timestamp em segundos (string, como a Meta manda) é convertido para epoch ms", () => {
    const events = parseMetaWebhookPayload(
      wrap({ metadata: METADATA, messages: [{ id: "wamid.T1", from: "556299990000", timestamp: "1700000000", type: "text", text: { body: "x" } }] })
    );
    const msg = events[0] as MetaInboundMessage;
    expect(msg.timestampMs).toBe(1700000000000);
  });
});

describe("parseMetaWebhookPayload — Coexistence (implementado de verdade nesta rodada)", () => {
  test("smb_message_echoes — formato verbatim (message_echoes[], from=negócio, to=cliente) vira MetaHumanEchoMessage", () => {
    const events = parseMetaWebhookPayload({
      entry: [
        {
          id: "waba_123",
          changes: [
            {
              field: "smb_message_echoes",
              value: {
                messaging_product: "whatsapp",
                metadata: METADATA,
                message_echoes: [
                  { from: "1234567890", to: "556299990000", id: "wamid.ECHO1", timestamp: "1700000030", type: "text", text: { body: "Já te atendo!" } },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("human_echo");
    const echo = events[0] as { kind: "human_echo"; phoneNumberId: string; from: string; to: string; externalMessageId: string; text: string | null; dedupeKey: string };
    expect(echo.phoneNumberId).toBe("1234567890");
    expect(echo.from).toBe("1234567890");
    expect(echo.to).toBe("556299990000"); // é o CLIENTE — quem identifica a conversa
    expect(echo.externalMessageId).toBe("wamid.ECHO1");
    expect(echo.text).toBe("Já te atendo!");
    expect(echo.dedupeKey).toBe("human_echo:wamid.ECHO1");
  });

  test("smb_message_echoes — nunca confundido com inbound_message (vendedor não é 'cliente')", () => {
    const events = parseMetaWebhookPayload({
      entry: [
        {
          id: "waba_123",
          changes: [
            {
              field: "smb_message_echoes",
              value: { metadata: METADATA, message_echoes: [{ from: "1234567890", to: "556299990000", id: "wamid.ECHO2", timestamp: "1700000031", type: "text", text: { body: "oi" } }] },
            },
          ],
        },
      ],
    });
    expect(events.every((e) => e.kind !== "inbound_message")).toBe(true);
  });

  test("smb_message_echoes — echo sem id/from/to → unsupported, nunca processado às cegas", () => {
    const events = parseMetaWebhookPayload({
      entry: [{ id: "waba_123", changes: [{ field: "smb_message_echoes", value: { metadata: METADATA, message_echoes: [{ timestamp: "1700000032" }] } }] }],
    });
    expect(events[0].kind).toBe("unsupported");
  });

  test("smb_message_echoes — message_echoes[] vazio → unsupported, nunca um evento fantasma", () => {
    const events = parseMetaWebhookPayload({
      entry: [{ id: "waba_123", changes: [{ field: "smb_message_echoes", value: { metadata: METADATA, message_echoes: [] } }] }],
    });
    expect(events[0].kind).toBe("unsupported");
  });

  test("smb_app_state_sync — reconhecido e vira app_state_sync, dedupeKey estável para o MESMO payload", () => {
    const payload = { field: "smb_app_state_sync", value: { metadata: METADATA, contacts: [{ wa_id: "556299990000" }] } };
    const e1 = parseMetaWebhookPayload({ entry: [{ id: "waba_123", changes: [payload] }] })[0];
    const e2 = parseMetaWebhookPayload({ entry: [{ id: "waba_123", changes: [payload] }] })[0];
    expect(e1.kind).toBe("app_state_sync");
    expect((e1 as { dedupeKey: string }).dedupeKey).toBe((e2 as { dedupeKey: string }).dedupeKey);
  });

  test("history — formato verbatim (phase/chunk_order/progress/threads[].messages[]) vira history_sync só com metadados, nunca o conteúdo", () => {
    const events = parseMetaWebhookPayload({
      entry: [
        {
          id: "waba_123",
          changes: [
            {
              field: "history",
              value: {
                metadata: METADATA,
                history: [
                  {
                    metadata: { phase: 0, chunk_order: 1, progress: 50 },
                    threads: [{ id: "556299990000", messages: [{ from: "556299990000", id: "wamid.H1", timestamp: "1700000040", type: "text", text: { body: "segredo do cliente" } }] }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("history_sync");
    const h = events[0] as { phase: number | null; chunkOrder: number | null; progress: number | null; threadCount: number; messageCount: number; hasErrors: boolean; raw: unknown };
    expect(h.phase).toBe(0);
    expect(h.chunkOrder).toBe(1);
    expect(h.progress).toBe(50);
    expect(h.threadCount).toBe(1);
    expect(h.messageCount).toBe(1);
    expect(h.hasErrors).toBe(false);
    expect(JSON.stringify(h.raw)).not.toContain("segredo do cliente"); // nunca o conteúdo, só metadados
  });

  test("history — compartilhamento RECUSADO pelo vendedor (sem entry, history[].errors[]) é reconhecido com hasErrors:true", () => {
    const events = parseMetaWebhookPayload({
      messaging_product: "whatsapp",
      metadata: METADATA,
      history: [{ errors: [{ code: 2593109, title: "History sync is turned off by the business from the WhatsApp Business App" }] }],
    });
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("history_sync");
    expect((events[0] as { hasErrors: boolean }).hasErrors).toBe(true);
  });
});
