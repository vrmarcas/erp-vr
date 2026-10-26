/**
 * commercial_quote_orchestrator.test.ts — ValerIA 2.0, Fase E.2.35 (2026-09-22).
 *
 * Prova o contrato de `executeReadyCatalogDraftSideEffects`: revalida
 * produto/preço mesmo com draft já em READY_CATALOG_DRAFT, nunca aceita
 * preço fora de `loadVitreProduct`, idempotência via
 * `createVitreDraftIfNotExists` (doc id determinístico — mockado aqui,
 * testado de verdade em vitre_draft_writer.test.ts), e a divergência
 * deliberada do fluxo real: só marca `promovido` quando o handoff
 * REALMENTE teve sucesso.
 */
jest.mock("../catalog_tools_helpers", () => ({
  loadVitreProduct: jest.fn(),
  findGroupOf: jest.fn(),
  resolveClienteNome: jest.fn(async () => "Cliente WhatsApp"),
}));
jest.mock("../vitre_draft_writer", () => ({
  createVitreDraftIfNotExists: jest.fn(),
}));
jest.mock("../human_handoff", () => ({
  requestQuoteReview: jest.fn(),
}));
jest.mock("../catalog_draft", () => ({
  ...jest.requireActual("../catalog_draft"),
  markCatalogDraftPromoted: jest.fn(async () => undefined),
}));

import { loadVitreProduct, findGroupOf } from "../catalog_tools_helpers";
import { createVitreDraftIfNotExists } from "../vitre_draft_writer";
import { requestQuoteReview } from "../human_handoff";
import { markCatalogDraftPromoted } from "../catalog_draft";
import { executeReadyCatalogDraftSideEffects } from "../commercial_quote_orchestrator";
import { emptyCatalogDraft, type CatalogDraft } from "../catalog_draft";

const mockLoadVitreProduct = loadVitreProduct as jest.Mock;
const mockFindGroupOf = findGroupOf as jest.Mock;
const mockCreateVitreDraft = createVitreDraftIfNotExists as jest.Mock;
const mockRequestQuoteReview = requestQuoteReview as jest.Mock;
const mockMarkPromoted = markCatalogDraftPromoted as jest.Mock;

const CONV = "cmt95yjqa0dksuvqt63to9tbm";
const ORG = "org1";

function readyDraft(overrides: Partial<CatalogDraft> = {}): CatalogDraft {
  const d = emptyCatalogDraft(CONV, null, true);
  return {
    ...d,
    catalogGroupId: "grupo_caixa_4mm",
    matchedProductId: "C4TC3M",
    matchedProductSku: "C4TC3M",
    fields: { ...d.fields, quantity: 20 },
    qualificationStatus: "READY_CATALOG_DRAFT",
    ...overrides,
  };
}

const VALID_PRODUTO = { id: "C4TC3M", sku: "C4TC3M", nome: "Caixa 4mm, tampa de correr 3mm", precoVenda: 165, status: "ativo", larguraCm: 40, alturaCm: 40 };
const VALID_GROUP = { catalogGroupId: "grupo_caixa_4mm", tamanhos: [{ vitreProductId: "C4TC3M" }] } as any;

beforeEach(() => {
  jest.clearAllMocks();
  mockFindGroupOf.mockReturnValue(VALID_GROUP);
  mockLoadVitreProduct.mockResolvedValue(VALID_PRODUTO);
  mockCreateVitreDraft.mockResolvedValue({ id: "valeria2_catalog_" + CONV, jaProcessado: false, total: 3300 });
  mockRequestQuoteReview.mockResolvedValue({ ok: true, jaSolicitado: false });
});

describe("executeReadyCatalogDraftSideEffects — caminho feliz", () => {
  test("produto válido + quantity válida + gates ok → executed=true, draftCreated=true, handoffRequested=true, promovido marcado", async () => {
    const r = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: "+5562999396135", catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(r).toEqual({ executed: true, draftCreated: true, alreadyExisted: false, quoteId: "valeria2_catalog_" + CONV, handoffRequested: true, errorCode: null });
    expect(mockMarkPromoted).toHaveBeenCalledWith(CONV, "vitre_rascunho", "valeria2_catalog_" + CONV);
  });

  test("nunca aceita preço do draft/texto — sempre usa o precoVenda retornado por loadVitreProduct nesta chamada", async () => {
    mockLoadVitreProduct.mockResolvedValue({ ...VALID_PRODUTO, precoVenda: 999 });
    await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(mockCreateVitreDraft).toHaveBeenCalledWith(expect.objectContaining({ produto: expect.objectContaining({ precoVenda: 999 }) }));
  });
});

describe("executeReadyCatalogDraftSideEffects — produto/preço inválidos", () => {
  test("sem matchedProductId → PRODUCT_NOT_FOUND, nenhuma escrita", async () => {
    const r = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [], draft: readyDraft({ matchedProductId: null }) });
    expect(r.executed).toBe(false);
    expect(r.errorCode).toBe("PRODUCT_NOT_FOUND");
    expect(mockCreateVitreDraft).not.toHaveBeenCalled();
  });

  test("quantity ausente/zero/negativa → INVALID_QUANTITY, nenhuma escrita", async () => {
    for (const q of [null, 0, -5]) {
      const r = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [], draft: readyDraft({ fields: { ...readyDraft().fields, quantity: q } }) });
      expect(r.errorCode).toBe("INVALID_QUANTITY");
    }
    expect(mockCreateVitreDraft).not.toHaveBeenCalled();
  });

  test("produto não encontrado na revalidação (loadVitreProduct retorna null) → INVALID_PRODUCT:PRODUCT_NOT_FOUND, nenhuma escrita", async () => {
    mockLoadVitreProduct.mockResolvedValue(null);
    const r = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(r.executed).toBe(false);
    expect(r.errorCode).toBe("INVALID_PRODUCT:PRODUCT_NOT_FOUND");
    expect(mockCreateVitreDraft).not.toHaveBeenCalled();
  });

  test("produto não pertence mais ao grupo homologado → INVALID_PRODUCT:NOT_IN_GROUP, nenhuma escrita", async () => {
    mockFindGroupOf.mockReturnValue({ catalogGroupId: "grupo_caixa_4mm", tamanhos: [{ vitreProductId: "OUTRO_SKU" }] });
    const r = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(r.errorCode).toBe("INVALID_PRODUCT:NOT_IN_GROUP");
    expect(mockCreateVitreDraft).not.toHaveBeenCalled();
  });

  test("produto sem precoVenda → rejeitado antes de qualquer escrita (validateMatchedProduct já exige precoVenda>0 para elegibilidade; a checagem PRICE_UNAVAILABLE é uma segunda trava, nunca alcançada quando a primeira já barrou)", async () => {
    mockLoadVitreProduct.mockResolvedValue({ ...VALID_PRODUTO, precoVenda: 0 });
    const r = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(r.executed).toBe(false);
    expect(["INVALID_PRODUCT:NOT_ELIGIBLE", "PRICE_UNAVAILABLE"]).toContain(r.errorCode);
    expect(mockCreateVitreDraft).not.toHaveBeenCalled();
  });
});

describe("executeReadyCatalogDraftSideEffects — idempotência do rascunho", () => {
  test("rascunho já existia (createVitreDraftIfNotExists retorna jaProcessado=true) → alreadyExisted=true, draftCreated=false, ainda executa handoff", async () => {
    mockCreateVitreDraft.mockResolvedValue({ id: "valeria2_catalog_" + CONV, jaProcessado: true, total: 3300 });
    const r = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(r.executed).toBe(true);
    expect(r.draftCreated).toBe(false);
    expect(r.alreadyExisted).toBe(true);
  });

  test("chamar duas vezes com o mesmo conversationId nunca cria dois docs — createVitreDraftIfNotExists é chamado com o mesmo doc-id-source (conversationId) nas duas vezes", async () => {
    await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    mockCreateVitreDraft.mockResolvedValue({ id: "valeria2_catalog_" + CONV, jaProcessado: true, total: 3300 });
    await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(mockCreateVitreDraft).toHaveBeenNthCalledWith(1, expect.objectContaining({ conversationId: CONV }));
    expect(mockCreateVitreDraft).toHaveBeenNthCalledWith(2, expect.objectContaining({ conversationId: CONV }));
  });

  test("falha ao escrever o rascunho (createVitreDraftIfNotExists lança) → DRAFT_WRITE_FAILED, handoff nunca chamado", async () => {
    mockCreateVitreDraft.mockRejectedValue(new Error("Firestore indisponível (simulado)"));
    const r = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(r.executed).toBe(false);
    expect(r.errorCode).toBe("DRAFT_WRITE_FAILED");
    expect(mockRequestQuoteReview).not.toHaveBeenCalled();
  });
});

describe("executeReadyCatalogDraftSideEffects — handoff falha depois do draft criado", () => {
  test("draft criado, handoff falha (ok=false, jaSolicitado=false) → executed=false, HANDOFF_FAILED, draftCreated=true preservado no resultado, promovido NÃO marcado", async () => {
    mockRequestQuoteReview.mockResolvedValue({ ok: false, jaSolicitado: false, error: "TIMEOUT" });
    const r = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(r.executed).toBe(false);
    expect(r.errorCode).toBe("HANDOFF_FAILED");
    expect(r.draftCreated).toBe(true);
    expect(r.quoteId).toBe("valeria2_catalog_" + CONV);
    expect(mockMarkPromoted).not.toHaveBeenCalled();
  });

  test("handoff já solicitado antes (jaSolicitado=true) conta como sucesso — executed=true mesmo sem ok=true", async () => {
    mockRequestQuoteReview.mockResolvedValue({ ok: false, jaSolicitado: true });
    const r = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(r.executed).toBe(true);
    expect(r.handoffRequested).toBe(true);
    expect(mockMarkPromoted).toHaveBeenCalled();
  });

  test("retry após handoff falhar não duplica o rascunho — 2ª tentativa reconhece jaProcessado=true e só repete o handoff", async () => {
    mockRequestQuoteReview.mockResolvedValueOnce({ ok: false, jaSolicitado: false });
    const first = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(first.errorCode).toBe("HANDOFF_FAILED");

    mockCreateVitreDraft.mockResolvedValue({ id: "valeria2_catalog_" + CONV, jaProcessado: true, total: 3300 });
    mockRequestQuoteReview.mockResolvedValueOnce({ ok: true, jaSolicitado: false });
    const second = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(second.executed).toBe(true);
    expect(second.alreadyExisted).toBe(true);
    expect(second.draftCreated).toBe(false);
    expect(mockCreateVitreDraft).toHaveBeenCalledTimes(2); // sempre chamado (idempotente no writer), nunca duplica doc
  });
});

describe("executeReadyCatalogDraftSideEffects — requestId determinístico (compatível com o fluxo real)", () => {
  test("requestId enviado ao handoff é determinístico por conversationId, no MESMO formato do fluxo real (catalog_tools.ts)", async () => {
    await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft() });
    expect(mockRequestQuoteReview).toHaveBeenCalledWith(expect.objectContaining({ requestId: `valeria2_quote_review_${CONV}`, motivo: "QUOTE_REVIEW" }));
  });
});

/**
 * Etapa 7H (2026-10-26) — GARANTIA ESTRUTURAL no ponto de consumo,
 * exigida depois da auditoria crítica da Etapa 7G: mesmo que a limpeza
 * do rascunho na ORIGEM (meta_brain_tools.ts, troca explícita de
 * produto) falhe, `quantity` sozinho (positivo, presente) NUNCA é
 * suficiente para criar um orçamento real — precisa estar carimbado
 * (`fields.quantityConfirmedForCategory`) para a categoria ATUAL do
 * draft. Estes testes provam a garantia diretamente na função de
 * consumo, sem depender de nenhum comportamento de escrita da origem
 * funcionar corretamente — é exatamente o requisito "funciona mesmo que
 * a limpeza falhe de novo no futuro".
 */
describe("executeReadyCatalogDraftSideEffects — Etapa 7H: carimbo de categoria da quantidade (garantia estrutural)", () => {
  // 5. Produto novo sem quantidade informada.
  test("5. Quantidade ausente (produto novo, nunca informada) → INVALID_QUANTITY, nenhum orçamento criado", async () => {
    const r = await executeReadyCatalogDraftSideEffects({
      conversationId: CONV,
      organizationId: ORG,
      channelPhone: null,
      catalogGroups: [VALID_GROUP],
      draft: readyDraft({ category: "caixa", fields: { ...readyDraft().fields, quantity: null, quantityConfirmedForCategory: null } }),
    });
    expect(r.errorCode).toBe("INVALID_QUANTITY");
    expect(mockCreateVitreDraft).not.toHaveBeenCalled();
  });

  // 6. Produto novo com quantidade explícita (carimbada para a MESMA categoria do draft).
  test("6. Quantidade explícita, carimbada para a categoria ATUAL → aceita, orçamento criado", async () => {
    const r = await executeReadyCatalogDraftSideEffects({
      conversationId: CONV,
      organizationId: ORG,
      channelPhone: null,
      catalogGroups: [VALID_GROUP],
      draft: readyDraft({ category: "caixa", fields: { ...readyDraft().fields, quantity: 20, quantityConfirmedForCategory: "caixa" } }),
    });
    expect(r.executed).toBe(true);
    expect(mockCreateVitreDraft).toHaveBeenCalled();
  });

  // 7. Quantidade antiga positiva, mas tecnicamente incompatível com o produto novo — SEMPRE bloqueada.
  test("7. Quantidade positiva, mas carimbada para OUTRA categoria (ex.: 'placa', draft agora é 'caixa') → SEMPRE recusada, nenhum orçamento criado, mesmo com produto/preço válidos", async () => {
    const r = await executeReadyCatalogDraftSideEffects({
      conversationId: CONV,
      organizationId: ORG,
      channelPhone: null,
      catalogGroups: [VALID_GROUP],
      draft: readyDraft({ category: "caixa", fields: { ...readyDraft().fields, quantity: 20, quantityConfirmedForCategory: "placa" } }),
    });
    expect(r.executed).toBe(false);
    expect(r.errorCode).toBe("QUANTITY_NOT_CONFIRMED_FOR_CURRENT_PRODUCT");
    expect(mockCreateVitreDraft).not.toHaveBeenCalled();
    expect(mockRequestQuoteReview).not.toHaveBeenCalled();
    expect(mockMarkPromoted).not.toHaveBeenCalled();
  });

  // 8. Produto e quantidade válidos e genuinamente do pedido atual — caso feliz.
  test("8. Produto e quantidade genuinamente do pedido atual (carimbo bate) → orçamento criado normalmente, preço real usado", async () => {
    const r = await executeReadyCatalogDraftSideEffects({
      conversationId: CONV,
      organizationId: ORG,
      channelPhone: "+5562999396135",
      catalogGroups: [VALID_GROUP],
      draft: readyDraft({ category: "caixa", fields: { ...readyDraft().fields, quantity: 20, quantityConfirmedForCategory: "caixa" } }),
    });
    expect(r.executed).toBe(true);
    expect(r.draftCreated).toBe(true);
    expect(mockCreateVitreDraft).toHaveBeenCalledWith(expect.objectContaining({ quantity: 20, produto: expect.objectContaining({ precoVenda: VALID_PRODUTO.precoVenda }) }));
  });

  // 11. PROVA NEGATIVA CENTRAL — nenhuma quantidade do produto anterior gera orçamento do produto novo, em nenhuma circunstância.
  test("11. PROVA CENTRAL: carimbo nulo (draft anterior a esta correção/sem categoria conhecida no momento) nunca é tratado como divergência — mas carimbo preenchido e DIVERGENTE bloqueia sempre, independentemente de quantity>0 e produto válido", async () => {
    // 11a. Carimbo ausente (null) — comportamento de compatibilidade: nunca
    // há categoria anterior para divergir, então é confiado (não é o caso
    // perigoso — o caso perigoso SEMPRE produz um carimbo não-nulo, porque
    // mergeSignalsIntoDraft grava o carimbo toda vez que aceita quantity).
    const semCarimbo = await executeReadyCatalogDraftSideEffects({
      conversationId: CONV,
      organizationId: ORG,
      channelPhone: null,
      catalogGroups: [VALID_GROUP],
      draft: readyDraft({ category: "caixa", fields: { ...readyDraft().fields, quantity: 20, quantityConfirmedForCategory: null } }),
    });
    expect(semCarimbo.executed).toBe(true);

    // 11b. O CASO PERIGOSO: quantity>0, produto válido, grupo válido, preço
    // disponível — TUDO que um "fallback para quantity>0 como prova
    // suficiente" aceitaria — mas o carimbo prova que essa quantidade
    // pertence a uma categoria ABANDONADA. Nenhum orçamento é criado.
    jest.clearAllMocks();
    mockFindGroupOf.mockReturnValue(VALID_GROUP);
    mockLoadVitreProduct.mockResolvedValue(VALID_PRODUTO);
    mockCreateVitreDraft.mockResolvedValue({ id: "valeria2_catalog_" + CONV, jaProcessado: false, total: 3300 });
    mockRequestQuoteReview.mockResolvedValue({ ok: true, jaSolicitado: false });
    const comCarimboDivergente = await executeReadyCatalogDraftSideEffects({
      conversationId: CONV,
      organizationId: ORG,
      channelPhone: null,
      catalogGroups: [VALID_GROUP],
      draft: readyDraft({ category: "caixa", fields: { ...readyDraft().fields, quantity: 20, quantityConfirmedForCategory: "placa" } }),
    });
    expect(comCarimboDivergente.executed).toBe(false);
    expect(comCarimboDivergente.errorCode).toBe("QUANTITY_NOT_CONFIRMED_FOR_CURRENT_PRODUCT");
    // A prova mais forte: NENHUMA das funções que produzem efeito comercial
    // real foi sequer chamada — nunca um orçamento, nunca um handoff,
    // nunca uma promoção do draft.
    expect(mockCreateVitreDraft).not.toHaveBeenCalled();
    expect(mockRequestQuoteReview).not.toHaveBeenCalled();
    expect(mockMarkPromoted).not.toHaveBeenCalled();
  });
});

/**
 * Etapa 7I (2026-10-26) — auditoria mais fina pedida pelo usuário depois
 * da 7H: (1) carimbo AUSENTE era sempre confiado, mesmo num draft cuja
 * identidade (categoria OU produto específico) JÁ mudou em algum
 * momento sem nunca ter sido regravado — buraco real para drafts que
 * atravessam uma troca sem nunca mais tocar `quantity`; (2) o carimbo da
 * 7H só cobria CATEGORIA — uma troca de PRODUTO ESPECÍFICO dentro da
 * MESMA categoria (ex.: "quero outra placa, de outro modelo") nunca
 * divergia. `quantityConfirmedForProductId` (chaveado em
 * `matchedProductId`, o identificador MAIS GRANULAR já existente no
 * modelo — nunca um conceito novo) + `identityEverChanged` (flag mínima,
 * `catalog_draft.ts`) fecham os dois buracos juntos.
 */
describe("executeReadyCatalogDraftSideEffects — Etapa 7I: carimbo de PRODUTO + política para draft legado", () => {
  // 1. Carimbo correto e pedido inalterado (caso feliz).
  test("1. Carimbo de categoria E de produto batendo com o estado atual → aceito normalmente", async () => {
    const r = await executeReadyCatalogDraftSideEffects({
      conversationId: CONV,
      organizationId: ORG,
      channelPhone: null,
      catalogGroups: [VALID_GROUP],
      draft: readyDraft({ category: "caixa", fields: { ...readyDraft().fields, quantity: 20, quantityConfirmedForCategory: "caixa", quantityConfirmedForProductId: "C4TC3M" } }),
    });
    expect(r.executed).toBe(true);
    expect(mockCreateVitreDraft).toHaveBeenCalled();
  });

  // 3. Carimbo AUSENTE (nulo) — legado, mas identidade nunca mudou.
  test("3. Carimbo de categoria e de produto AUSENTES (null), identityEverChanged=false → confiado (legado legítimo)", async () => {
    const r = await executeReadyCatalogDraftSideEffects({
      conversationId: CONV,
      organizationId: ORG,
      channelPhone: null,
      catalogGroups: [VALID_GROUP],
      draft: readyDraft({ category: "caixa", identityEverChanged: false, fields: { ...readyDraft().fields, quantity: 20, quantityConfirmedForCategory: null, quantityConfirmedForProductId: null } }),
    });
    expect(r.executed).toBe(true);
    expect(mockCreateVitreDraft).toHaveBeenCalled();
  });

  // 4. Carimbo INVÁLIDO (valor inesperado/corrompido) — tratado como qualquer divergência: nunca confiado.
  test("4. Carimbo com valor corrompido/inesperado (nem bate com a categoria atual nem é um valor nulo) → tratado como divergência, recusado", async () => {
    const r = await executeReadyCatalogDraftSideEffects({
      conversationId: CONV,
      organizationId: ORG,
      channelPhone: null,
      catalogGroups: [VALID_GROUP],
      draft: readyDraft({ category: "caixa", fields: { ...readyDraft().fields, quantity: 20, quantityConfirmedForCategory: "???corrompido???", quantityConfirmedForProductId: "C4TC3M" } }),
    });
    expect(r.executed).toBe(false);
    expect(r.errorCode).toBe("QUANTITY_NOT_CONFIRMED_FOR_CURRENT_PRODUCT");
    expect(mockCreateVitreDraft).not.toHaveBeenCalled();
  });

  // 6/8. Troca de PRODUTO dentro da MESMA categoria — o cenário central desta etapa.
  test("6/8. Mesma categoria ('caixa' nos dois lados), mas carimbo de PRODUTO pertence a um modelo ABANDONADO → SEMPRE recusado, mesmo com quantity>0 e produto/preço válidos", async () => {
    const r = await executeReadyCatalogDraftSideEffects({
      conversationId: CONV,
      organizationId: ORG,
      channelPhone: null,
      catalogGroups: [VALID_GROUP],
      draft: readyDraft({
        category: "caixa",
        matchedProductId: "C4TC3M", // produto ATUAL (o novo modelo escolhido).
        identityEverChanged: true,
        fields: { ...readyDraft().fields, quantity: 20, quantityConfirmedForCategory: "caixa", quantityConfirmedForProductId: "OUTRO_SKU_ABANDONADO" }, // carimbado para o modelo ANTERIOR.
      }),
    });
    expect(r.executed).toBe(false);
    expect(r.errorCode).toBe("QUANTITY_NOT_CONFIRMED_FOR_CURRENT_PRODUCT");
    expect(mockCreateVitreDraft).not.toHaveBeenCalled();
    expect(mockRequestQuoteReview).not.toHaveBeenCalled();
    expect(mockMarkPromoted).not.toHaveBeenCalled();
  });

  // 7. Quantidade EXPLICITAMENTE confirmada no novo pedido (mesmo após uma troca real) → aceita.
  test("7. Após uma troca de produto real (identityEverChanged=true), quantidade REAFIRMADA e carimbada para o produto ATUAL → aceita normalmente", async () => {
    const r = await executeReadyCatalogDraftSideEffects({
      conversationId: CONV,
      organizationId: ORG,
      channelPhone: null,
      catalogGroups: [VALID_GROUP],
      draft: readyDraft({
        category: "caixa",
        matchedProductId: "C4TC3M",
        identityEverChanged: true,
        fields: { ...readyDraft().fields, quantity: 15, quantityConfirmedForCategory: "caixa", quantityConfirmedForProductId: "C4TC3M" }, // carimbo ATUALIZADO depois da troca.
      }),
    });
    expect(r.executed).toBe(true);
    expect(mockCreateVitreDraft).toHaveBeenCalledWith(expect.objectContaining({ quantity: 15 }));
  });

  // 11. Atendimento LEGADO legítimo — nunca trocou de produto, carimbo ausente por nunca ter passado pela feature.
  test("11. Draft sem NENHUM dos dois carimbos (campo nunca existiu no documento — legado anterior à Etapa 7H/7I) e identityEverChanged nunca setado (undefined, documento pré-7I) → ainda assim confiado, nunca bloqueado indiscriminadamente", async () => {
    const base = readyDraft({ category: "caixa", fields: { ...readyDraft().fields, quantity: 20 } }) as any;
    // Simula um documento Firestore REAL anterior a esta correção: os
    // campos novos simplesmente não existem no objeto (nunca foram
    // gravados) — nunca `null` explícito, `undefined` de verdade.
    delete base.fields.quantityConfirmedForCategory;
    delete base.fields.quantityConfirmedForProductId;
    delete base.identityEverChanged;
    const r = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: base });
    expect(r.executed).toBe(true);
    expect(mockCreateVitreDraft).toHaveBeenCalled();
  });

  // 12. Prova negativa geral — nenhum efeito comercial com quantidade não comprovada, em NENHUM dos cenários perigosos.
  test("12. PROVA NEGATIVA GERAL: em todo cenário onde a proveniência da quantidade não pôde ser comprovada, NENHUMA função de efeito comercial real é chamada", async () => {
    const cenariosPerigosos: Array<Partial<CatalogDraft>> = [
      // Categoria divergente (7H).
      { category: "caixa", fields: { ...readyDraft().fields, quantity: 20, quantityConfirmedForCategory: "placa", quantityConfirmedForProductId: null } },
      // Produto divergente dentro da mesma categoria (7I, cenário central).
      { category: "caixa", matchedProductId: "C4TC3M", identityEverChanged: true, fields: { ...readyDraft().fields, quantity: 20, quantityConfirmedForCategory: "caixa", quantityConfirmedForProductId: "SKU_ANTIGO" } },
      // Carimbo ausente DEPOIS de uma troca real conhecida (identityEverChanged=true) — o buraco central da 7I, item 1.
      { category: "caixa", matchedProductId: "C4TC3M", identityEverChanged: true, fields: { ...readyDraft().fields, quantity: 20, quantityConfirmedForCategory: null, quantityConfirmedForProductId: null } },
    ];
    for (const overrides of cenariosPerigosos) {
      jest.clearAllMocks();
      mockFindGroupOf.mockReturnValue(VALID_GROUP);
      mockLoadVitreProduct.mockResolvedValue(VALID_PRODUTO);
      mockCreateVitreDraft.mockResolvedValue({ id: "valeria2_catalog_" + CONV, jaProcessado: false, total: 3300 });
      mockRequestQuoteReview.mockResolvedValue({ ok: true, jaSolicitado: false });
      const r = await executeReadyCatalogDraftSideEffects({ conversationId: CONV, organizationId: ORG, channelPhone: null, catalogGroups: [VALID_GROUP], draft: readyDraft(overrides) });
      expect(r.executed).toBe(false);
      expect(r.errorCode).toBe("QUANTITY_NOT_CONFIRMED_FOR_CURRENT_PRODUCT");
      expect(mockCreateVitreDraft).not.toHaveBeenCalled();
      expect(mockRequestQuoteReview).not.toHaveBeenCalled();
      expect(mockMarkPromoted).not.toHaveBeenCalled();
    }
  });
});
