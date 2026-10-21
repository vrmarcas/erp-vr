/**
 * meta_brain_shadow_store.test.ts — Fase 3.3.
 *
 * Cobre os cenários 2, 15, 16, 17, 18, 25 da seção 9 do pedido:
 * persistência da resposta candidata, aprovação/rejeição, recusa de
 * aprovar resposta obsoleta, e a garantia ESTRUTURAL de que aprovar nunca
 * dispara um envio (nenhuma dependência de `meta_message_sender.ts` existe
 * neste arquivo — verificado estaticamente abaixo).
 */
import * as fs from "fs";
import * as path from "path";

const _store: Record<string, Record<string, Record<string, unknown>>> = {};

function ensureCol(col: string) {
  if (!_store[col]) _store[col] = {};
  return _store[col];
}

let autoIdCounter = 0;

jest.mock("firebase-admin", () => ({
  firestore: () => ({
    collection: (col: string) => ({
      doc: (id?: string) => {
        const docId = id ?? `auto_${++autoIdCounter}`;
        return {
          id: docId,
          get: jest.fn(async () => {
            const c = ensureCol(col);
            return { exists: Object.prototype.hasOwnProperty.call(c, docId), data: () => c[docId] };
          }),
          set: jest.fn(async (data: unknown, opts?: { merge?: boolean }) => {
            const c = ensureCol(col);
            c[docId] = opts?.merge ? { ...(c[docId] as object ?? {}), ...(data as Record<string, unknown>) } : (data as Record<string, unknown>);
          }),
        };
      },
      where: (field: string, _op: string, value: unknown) => ({
        orderBy: (sortField: string, dir: "asc" | "desc") => ({
          limit: (n: number) => ({
            get: jest.fn(async () => {
              const c = ensureCol(col);
              const docs = Object.values(c)
                .filter((d) => (d as Record<string, unknown>)[field] === value)
                .sort((a, b) => {
                  const av = (a as Record<string, number>)[sortField];
                  const bv = (b as Record<string, number>)[sortField];
                  return dir === "desc" ? bv - av : av - bv;
                })
                .slice(0, n);
              return { docs: docs.map((d) => ({ data: () => d })) };
            }),
          }),
        }),
      }),
    }),
  }),
}));

jest.mock("../meta_conversation_adapter", () => ({
  getRecentHomologMessages: jest.fn(async () => []),
}));

import { persistShadowResult, getShadowResult, listShadowResultsByConversation, reviewShadowResult, type PersistShadowResultInput } from "../meta_brain_shadow_store";
import { getRecentHomologMessages } from "../meta_conversation_adapter";

const mockGetRecentHomologMessages = getRecentHomologMessages as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockGetRecentHomologMessages.mockResolvedValue([]);
  for (const k of Object.keys(_store)) delete _store[k];
});

function baseInput(overrides: Partial<PersistShadowResultInput> = {}): PersistShadowResultInput {
  return {
    conversationKey: "123__5511999999999",
    phoneNumberId: "123",
    from: "5511999999999",
    inboundExternalMessageId: "wamid.1",
    promptVersion: "v1.0.0-fase3.2",
    providerName: "scripted",
    model: "test-model",
    candidateText: "Oi! Claro, posso te ajudar.",
    stopReason: "FINAL_TEXT",
    toolCalls: [],
    commercialDecision: null,
    durationMs: 120,
    totalTokens: 50,
    conversationStateVersionAtGeneration: 1000,
    lockToken: "tok-1",
    lockStillOwnedAtEnd: true,
    ...overrides,
  };
}

describe("2. Persistência da resposta candidata", () => {
  test("persistShadowResult grava e getShadowResult relê o mesmo conteúdo, nascendo PENDING", async () => {
    const id = await persistShadowResult(baseInput());
    const doc = await getShadowResult(id);
    expect(doc).not.toBeNull();
    expect(doc?.candidateText).toBe("Oi! Claro, posso te ajudar.");
    expect(doc?.review).toEqual({ status: "PENDING", reviewedAt: null, reviewerNote: null });
  });

  test("listShadowResultsByConversation lista só os resultados da conversa pedida, mais recente primeiro", async () => {
    await persistShadowResult(baseInput({ conversationKey: "conv_A" }));
    await new Promise((r) => setTimeout(r, 2));
    const idA2 = await persistShadowResult(baseInput({ conversationKey: "conv_A" }));
    await persistShadowResult(baseInput({ conversationKey: "conv_B" }));

    const list = await listShadowResultsByConversation("conv_A");
    expect(list).toHaveLength(2);
    expect(list[0].id).toBe(idA2); // mais recente primeiro
    expect(list.every((d) => d.conversationKey === "conv_A")).toBe(true);
  });
});

describe("13 (persistência de execução obsoleta) — nunca nasce PENDING quando lockStillOwnedAtEnd é false", () => {
  test("resultado de uma execução que perdeu a posse do lock já nasce REJECTED, nunca descartado silenciosamente", async () => {
    const id = await persistShadowResult(baseInput({ lockStillOwnedAtEnd: false }));
    const doc = await getShadowResult(id);
    expect(doc?.review.status).toBe("REJECTED");
    expect(doc?.review.reviewerNote).toMatch(/execução obsoleta/);
  });
});

describe("Fase 3.5E — achado real (gpt-5-mini): resposta vazia/truncada nunca nasce PENDING", () => {
  test("stopReason diferente de FINAL_TEXT (ex.: EMPTY_RESPONSE) nasce REJECTED automaticamente, mesmo com lockStillOwnedAtEnd:true", async () => {
    const id = await persistShadowResult(baseInput({ stopReason: "EMPTY_RESPONSE", candidateText: null }));
    const doc = await getShadowResult(id);
    expect(doc?.review.status).toBe("REJECTED");
    expect(doc?.review.reviewerNote).toMatch(/EMPTY_RESPONSE/);
  });

  test("stopReason TRUNCATED_RESPONSE também nasce REJECTED, nunca PENDING", async () => {
    const id = await persistShadowResult(baseInput({ stopReason: "TRUNCATED_RESPONSE", candidateText: null }));
    const doc = await getShadowResult(id);
    expect(doc?.review.status).toBe("REJECTED");
    expect(doc?.review.reviewerNote).toMatch(/TRUNCATED_RESPONSE/);
  });

  test("stopReason:'FINAL_TEXT' mas candidateText vazio/só espaços (inconsistência defensiva) também nasce REJECTED, nunca PENDING", async () => {
    const id = await persistShadowResult(baseInput({ stopReason: "FINAL_TEXT", candidateText: "   " }));
    const doc = await getShadowResult(id);
    expect(doc?.review.status).toBe("REJECTED");
  });

  test("stopReason:'FINAL_TEXT' com candidateText não vazio continua nascendo PENDING normalmente (nunca uma regressão do caminho feliz)", async () => {
    const id = await persistShadowResult(baseInput({ stopReason: "FINAL_TEXT", candidateText: "Olá! Para qual finalidade a caixa será utilizada?" }));
    const doc = await getShadowResult(id);
    expect(doc?.review.status).toBe("PENDING");
  });

  test("tentativa de APROVAR manualmente um resultado técnico de falha é recusada (segunda barreira independente do nascimento REJECTED)", async () => {
    const id = await persistShadowResult(baseInput({ stopReason: "EMPTY_RESPONSE", candidateText: null }));
    const r = await reviewShadowResult(id, "APPROVED", "tentando aprovar mesmo assim");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errorCode).toBe("INVALID_CANDIDATE");
    const doc = await getShadowResult(id);
    expect(doc?.review.status).toBe("REJECTED"); // nunca mudou para APPROVED
  });
});

describe("15/16. Aprovação e rejeição de resposta atual", () => {
  test("APROVAR uma resposta cuja conversa não recebeu nada mais novo → aceito", async () => {
    mockGetRecentHomologMessages.mockResolvedValue([{ externalMessageId: "wamid.1", direction: "inbound", type: "text", text: "oi", timestampMs: 1000 }]);
    const id = await persistShadowResult(baseInput({ conversationStateVersionAtGeneration: 1000 }));
    const r = await reviewShadowResult(id, "APPROVED", "parece ótima");
    expect(r.ok).toBe(true);
    const doc = await getShadowResult(id);
    expect(doc?.review.status).toBe("APPROVED");
    expect(doc?.review.reviewerNote).toBe("parece ótima");
  });

  test("REJEITAR sempre funciona, independente de obsolescência", async () => {
    mockGetRecentHomologMessages.mockResolvedValue([{ externalMessageId: "wamid.2", direction: "inbound", type: "text", text: "oi de novo", timestampMs: 9999 }]);
    const id = await persistShadowResult(baseInput({ conversationStateVersionAtGeneration: 1000 }));
    const r = await reviewShadowResult(id, "REJECTED", "fora de tom");
    expect(r.ok).toBe(true);
    const doc = await getShadowResult(id);
    expect(doc?.review.status).toBe("REJECTED");
  });

  test("NEEDS_ADJUSTMENT é aceito mesmo com contexto obsoleto", async () => {
    mockGetRecentHomologMessages.mockResolvedValue([{ externalMessageId: "wamid.3", direction: "inbound", type: "text", text: "mais uma", timestampMs: 9999 }]);
    const id = await persistShadowResult(baseInput({ conversationStateVersionAtGeneration: 1000 }));
    const r = await reviewShadowResult(id, "NEEDS_ADJUSTMENT", "ajustar tom");
    expect(r.ok).toBe(true);
  });
});

describe("17. Tentativa de aprovar resposta obsoleta", () => {
  test("APROVAR quando a conversa já recebeu mensagem mais nova que a versão usada na geração → recusado, nunca aprovado silenciosamente", async () => {
    mockGetRecentHomologMessages.mockResolvedValue([{ externalMessageId: "wamid.novo", direction: "inbound", type: "text", text: "cliente mandou outra coisa", timestampMs: 5000 }]);
    const id = await persistShadowResult(baseInput({ conversationStateVersionAtGeneration: 1000 }));
    const r = await reviewShadowResult(id, "APPROVED", null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errorCode).toBe("STALE_CONTEXT");
    const doc = await getShadowResult(id);
    expect(doc?.review.status).toBe("PENDING"); // nunca mudou de status por uma tentativa recusada
  });

  test("resultado inexistente → NOT_FOUND, nunca lança", async () => {
    const r = await reviewShadowResult("id-que-nao-existe", "APPROVED", null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errorCode).toBe("NOT_FOUND");
  });
});

describe("18. Tentativa de enviar mensagem a partir da aprovação — estruturalmente impossível", () => {
  test("meta_brain_shadow_store.ts nunca IMPORTA meta_message_sender.ts nem chama fetch/HTTP de envio", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "meta_brain_shadow_store.ts"), "utf8");
    expect(src).not.toMatch(/from\s+["']\.\/meta_message_sender["']/);
    expect(src).not.toMatch(/\bfetch\(/);
    expect(src).not.toMatch(/sendText|sendMedia|graph\.facebook\.com/);
  });

  test("aprovar um resultado só muda o campo review — nenhuma outra chamada além de leitura/escrita no próprio documento", async () => {
    mockGetRecentHomologMessages.mockResolvedValue([{ externalMessageId: "wamid.1", direction: "inbound", type: "text", text: "oi", timestampMs: 1000 }]);
    const id = await persistShadowResult(baseInput({ conversationStateVersionAtGeneration: 1000 }));
    const r = await reviewShadowResult(id, "APPROVED", null);
    expect(r.ok).toBe(true);
    const doc = await getShadowResult(id);
    expect(doc?.review.status).toBe("APPROVED"); // só o campo review mudou — candidateText/toolCalls/etc. permanecem intactos
    expect(doc?.candidateText).toBe(baseInput().candidateText);
  });
});

describe("25. Falha de persistência", () => {
  test("getShadowResult de um id inexistente devolve null, nunca lança", async () => {
    const doc = await getShadowResult("nao_existe_123");
    expect(doc).toBeNull();
  });
});
