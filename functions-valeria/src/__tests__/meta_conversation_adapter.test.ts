/**
 * meta_conversation_adapter.test.ts — Fase 2. Cobre cenários 25 (modo
 * humano), 26 (atendimento resolvido reabrindo), 27 (preservação de
 * histórico) e 28 (isolamento de dados — nenhuma escrita em coleções
 * operacionais reais).
 */
type FakeDocStore = Record<string, Record<string, unknown>>;
const _cols: Record<string, FakeDocStore> = {};
const collectionCallLog: string[] = [];

function colStore(name: string): FakeDocStore {
  if (!_cols[name]) _cols[name] = {};
  return _cols[name];
}

function makeFakeSubcollection(parentCol: string, parentId: string, subName: string) {
  const key = `${parentCol}/${parentId}/${subName}`;
  return {
    doc: (id: string) => ({
      set: jest.fn(async (data: unknown) => {
        const store = colStore(key);
        store[id] = data as Record<string, unknown>;
      }),
      get: jest.fn(async () => {
        const store = colStore(key);
        return { exists: !!store[id], data: () => store[id] };
      }),
    }),
    // Suporte mínimo a query (orderBy + limit + get) — usado por
    // getRecentHomologMessages (Fase 3.2). Ordena em memória pelo campo
    // pedido, mesma semântica observável de uma query real do Firestore.
    orderBy: (field: string, direction: "asc" | "desc" = "asc") => ({
      limit: (n: number) => ({
        get: jest.fn(async () => {
          const store = colStore(key);
          const docs = Object.values(store)
            .slice()
            .sort((a, b) => {
              const av = (a as Record<string, number>)[field] ?? 0;
              const bv = (b as Record<string, number>)[field] ?? 0;
              return direction === "asc" ? av - bv : bv - av;
            })
            .slice(0, n)
            .map((data) => ({ data: () => data }));
          return { docs };
        }),
      }),
    }),
  };
}

jest.mock("firebase-admin", () => ({
  firestore: () => ({
    collection: (name: string) => {
      collectionCallLog.push(name);
      return {
        doc: (id: string) => ({
          get: jest.fn(async () => {
            const store = colStore(name);
            return { exists: !!store[id], data: () => store[id] };
          }),
          set: jest.fn(async (data: unknown, opts?: { merge?: boolean }) => {
            const store = colStore(name);
            store[id] = opts?.merge ? { ...(store[id] ?? {}), ...(data as object) } : (data as Record<string, unknown>);
          }),
          collection: (subName: string) => makeFakeSubcollection(name, id, subName),
        }),
        add: jest.fn(async (data: unknown) => {
          const store = colStore(name);
          const id = `auto_${Object.keys(store).length}`;
          store[id] = data as Record<string, unknown>;
          return { id };
        }),
      };
    },
  }),
}));

import {
  persistInboundHomolog,
  persistOutboundHomolog,
  persistStatusHomolog,
  persistRejectedUnauthorized,
  getHomologConversaState,
  setModoAtendimentoHomolog,
  HOMOLOG_CONVERSAS_COL,
  HOMOLOG_REJEITADOS_COL,
  getRecentHomologMessages,
} from "../meta_conversation_adapter";
import type { MetaInboundMessage, MetaStatusEvent } from "../meta_types";

function makeInbound(overrides: Partial<MetaInboundMessage> = {}): MetaInboundMessage {
  return {
    kind: "inbound_message",
    provider: "meta_whatsapp",
    phoneNumberId: "123",
    wabaId: "waba1",
    externalMessageId: `wamid.${Math.random()}`,
    from: "556299990000",
    timestampMs: Date.now(),
    direction: "inbound",
    type: "text",
    text: "oi",
    mediaRef: null,
    contextMessageId: null,
    profileName: null,
    dedupeKey: "k1",
    raw: {},
    ...overrides,
  };
}

const OPERATIONAL_COLLECTIONS = ["atendimentos", "clientes", "crm_leads", "orcamentos", "vitre_orcamentos", "erp_vr", "vitre_produtos"];

describe("isolamento de dados — cenário 28", () => {
  test("persistInboundHomolog nunca escreve em nenhuma coleção operacional real", async () => {
    collectionCallLog.length = 0;
    await persistInboundHomolog(makeInbound({ externalMessageId: "wamid.ISO1", dedupeKey: "wamid.ISO1" }));
    for (const forbidden of OPERATIONAL_COLLECTIONS) {
      expect(collectionCallLog).not.toContain(forbidden);
    }
    expect(collectionCallLog).toContain(HOMOLOG_CONVERSAS_COL);
  });

  test("persistRejectedUnauthorized grava só em coleção de diagnóstico isolada, nunca em atendimentos", async () => {
    collectionCallLog.length = 0;
    await persistRejectedUnauthorized("PHONE_NUMBER_ID_NOT_AUTHORIZED", { from: "123", text: "conteúdo sensível" });
    expect(collectionCallLog).toEqual([HOMOLOG_REJEITADOS_COL]);
  });

  test("persistRejectedUnauthorized nunca persiste o texto da mensagem (requisito de log sem conteúdo sensível)", async () => {
    const store = colStore(HOMOLOG_REJEITADOS_COL);
    const before = Object.keys(store).length;
    await persistRejectedUnauthorized("X", { text: "SEGREDO_DO_CLIENTE", button: "y" });
    const after = Object.values(store).slice(before);
    for (const doc of after) {
      expect(JSON.stringify(doc)).not.toContain("SEGREDO_DO_CLIENTE");
    }
  });
});

describe("reabertura de atendimento resolvido — cenário 26 (escopo homologação, nunca atendimentos real)", () => {
  test("conversa marcada resolvido:true reabre (resolvido:false) ao chegar nova mensagem", async () => {
    const msg1 = makeInbound({ phoneNumberId: "r1", from: "556200000001", externalMessageId: "wamid.R1", dedupeKey: "wamid.R1" });
    const r1 = await persistInboundHomolog(msg1);
    expect(r1.reaberta).toBe(false); // primeira mensagem, não havia nada resolvido antes

    // marca como resolvida manualmente (simula o que um operador faria)
    const ref = colStore(HOMOLOG_CONVERSAS_COL);
    const convId = "r1__556200000001";
    ref[convId] = { ...ref[convId], resolvido: true };

    const msg2 = makeInbound({ phoneNumberId: "r1", from: "556200000001", externalMessageId: "wamid.R2", dedupeKey: "wamid.R2" });
    const r2 = await persistInboundHomolog(msg2);
    expect(r2.reaberta).toBe(true);

    const state = await getHomologConversaState("r1", "556200000001");
    expect(state?.resolvido).toBe(false);
  });
});

describe("preservação de histórico — cenário 27", () => {
  test("múltiplas mensagens inbound na mesma conversa nunca se sobrescrevem", async () => {
    await persistInboundHomolog(makeInbound({ phoneNumberId: "h1", from: "556200000002", externalMessageId: "wamid.H1", dedupeKey: "wamid.H1", text: "primeira" }));
    await persistInboundHomolog(makeInbound({ phoneNumberId: "h1", from: "556200000002", externalMessageId: "wamid.H2", dedupeKey: "wamid.H2", text: "segunda" }));

    const msgsStore = colStore(`${HOMOLOG_CONVERSAS_COL}/h1__556200000002/mensagens`);
    expect(Object.keys(msgsStore)).toEqual(expect.arrayContaining(["wamid.H1", "wamid.H2"]));
    expect((msgsStore["wamid.H1"] as Record<string, unknown>).text).toBe("primeira");
    expect((msgsStore["wamid.H2"] as Record<string, unknown>).text).toBe("segunda");
  });

  test("persistOutboundHomolog registra mensagem de saída sem apagar as mensagens inbound anteriores", async () => {
    await persistInboundHomolog(makeInbound({ phoneNumberId: "h2", from: "556200000003", externalMessageId: "wamid.H3", dedupeKey: "wamid.H3" }));
    await persistOutboundHomolog({ phoneNumberId: "h2", to: "556200000003", externalMessageId: "wamid.OUT1", idempotencyKey: "k1", text: "resposta", origem: "backend" });

    const msgsStore = colStore(`${HOMOLOG_CONVERSAS_COL}/h2__556200000003/mensagens`);
    expect(msgsStore["wamid.H3"]).toBeDefined();
    expect(msgsStore["wamid.OUT1"]).toBeDefined();
    expect((msgsStore["wamid.OUT1"] as Record<string, unknown>).direction).toBe("outbound");
  });
});

describe("modo de atendimento humano — cenário 25", () => {
  test("setModoAtendimentoHomolog grava 'humano' e getHomologConversaState reflete", async () => {
    await persistInboundHomolog(makeInbound({ phoneNumberId: "hm1", from: "556200000004", externalMessageId: "wamid.HM1", dedupeKey: "wamid.HM1" }));
    await setModoAtendimentoHomolog("hm1", "556200000004", "humano");
    const state = await getHomologConversaState("hm1", "556200000004");
    expect(state?.modoAtendimento).toBe("humano");
  });
});

describe("status fora de ordem — nunca regride (reusa shouldApplyStatusTransition)", () => {
  function makeStatus(overrides: Partial<MetaStatusEvent> = {}): MetaStatusEvent {
    return {
      kind: "status",
      provider: "meta_whatsapp",
      phoneNumberId: "123",
      wabaId: "waba1",
      externalMessageId: "wamid.STX",
      status: "sent",
      timestampMs: Date.now(),
      recipientId: "556299990000",
      errors: null,
      dedupeKey: "status:wamid.STX:sent",
      raw: {},
      ...overrides,
    };
  }

  test("'read' seguido de 'sent' fora de ordem → status final continua 'read'", async () => {
    await persistStatusHomolog(makeStatus({ status: "read" }));
    await persistStatusHomolog(makeStatus({ status: "sent" }));
    const store = colStore("valeria_meta_homolog_status");
    expect((store["wamid.STX"] as Record<string, unknown>).status).toBe("read");
  });
});

describe("getRecentHomologMessages — Fase 3.2 (leitura de histórico para o cérebro)", () => {
  test("devolve mensagens em ordem cronológica (mais antiga primeiro), respeitando o limite", async () => {
    const phoneNumberId = "hist1";
    const from = "556200009999";
    for (let i = 0; i < 5; i++) {
      await persistInboundHomolog(
        makeInbound({ phoneNumberId, from, externalMessageId: `wamid.H${i}`, dedupeKey: `d${i}`, text: `mensagem ${i}`, timestampMs: 1000 + i })
      );
    }
    const recent = await getRecentHomologMessages(phoneNumberId, from, 3);
    expect(recent).toHaveLength(3);
    // as 3 mais recentes (índices 2,3,4), em ordem cronológica
    expect(recent.map((m) => m.text)).toEqual(["mensagem 2", "mensagem 3", "mensagem 4"]);
  });

  test("conversa sem mensagens devolve array vazio, nunca inventa histórico", async () => {
    const recent = await getRecentHomologMessages("hist_vazio", "556200001111", 10);
    expect(recent).toEqual([]);
  });
});
