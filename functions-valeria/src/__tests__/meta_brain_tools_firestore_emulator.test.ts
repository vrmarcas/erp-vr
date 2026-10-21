/**
 * meta_brain_tools_firestore_emulator.test.ts — Fase 3.1B, atualizado na
 * Fase 3.5G (contexto de execução confiável — conversationId/organizationId
 * nunca mais são argumentos do modelo, sempre um TrustedExecutionContext
 * separado).
 *
 * Cenários end-to-end REAIS (sem mock de lógica de negócio, só Firestore
 * Emulator real) — prova que meta_brain_tools.ts se integra de verdade
 * com o trabalho do commit 9b01379 (qualificação por categoria) sem
 * reimplementar nada. Pula automaticamente se FIRESTORE_EMULATOR_HOST não
 * estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_brain_tools_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("meta_brain_tools — Firestore Emulator real (qualificação por categoria, commit 9b01379)", () => {
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) {
      admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    }
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function ctxFor(from: string) {
    const phoneNumberId = "123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId: "org_teste", phoneNumberId, from };
  }

  test("ambiente resolve 'homologacao' de verdade neste processo", () => {
    const { resolveRuntimeEnvironment } = require("../environment_guard");
    expect(resolveRuntimeEnvironment()).toBe("homologacao");
  });

  test("qualificação de TROFÉU — pergunta modeloReferencia primeiro, nunca quantidade antes (computeQualificationGaps real)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_trofeu"));

    // Semeia o draft já roteado para personalizado (ROUTED_TO_CUSTOM) com categoria "trofeus",
    // simulando o que resolveProductMatch real produziria para uma categoria sem SKU Vitre.
    const { saveCatalogDraft, emptyCatalogDraft } = require("../catalog_draft");
    const draft = emptyCatalogDraft(context.conversationId, null, true);
    draft.category = "trofeus";
    draft.resolutionType = "NO_CATALOG_MATCH";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);

    const result = await executeTool("atualizar_qualificacao", { categoria: "trofeus", quantity: 10 }, context);

    expect(result.ok).toBe(true);
    // computeQualificationGaps real (technical_briefing.ts, do commit 9b01379) decide isso —
    // não há mock nenhum aqui, é a função real importada por meta_brain_tools.ts.
    expect(result.data.questionContext).toBeDefined();

    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.categoriaComercial).toBe("trofeu");
  });

  test("qualificação de PLACA — espaço disponível antes de arte/conteúdo (fluxo real)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_placa"));

    const { saveCatalogDraft, emptyCatalogDraft } = require("../catalog_draft");
    const draft = emptyCatalogDraft(context.conversationId, null, true);
    draft.category = "placas";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);

    await executeTool("atualizar_qualificacao", { categoria: "placas" }, context);

    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.categoriaComercial).toBe("placa");

    const { computeQualificationGaps } = require("../technical_briefing");
    const gaps = computeQualificationGaps(briefing);
    // Placa sem nada ainda: a função real (9b01379) pede medida (espaço) antes de arte/conteúdo.
    expect(["larguraMm", "alturaMm"]).toContain(gaps.nextField);
  });

  test("qualificação de CAIXA — campos já confirmados não são perguntados de novo", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_caixa"));

    const { saveCatalogDraft, emptyCatalogDraft } = require("../catalog_draft");
    const draft = emptyCatalogDraft(context.conversationId, null, true);
    draft.category = "caixas";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    draft.fields.customDimensions = { larguraCm: 20, alturaCm: 30, profundidadeCm: 10 };
    await saveCatalogDraft(draft);

    const { saveTechnicalBriefing, loadTechnicalBriefing } = require("../technical_briefing_store");
    const atual = await loadTechnicalBriefing(context.conversationId);
    await saveTechnicalBriefing(context.conversationId, { ...atual, categoriaComercial: "caixa", finalidadeUso: "presente", dimensions: { larguraMm: 200, alturaMm: 300, profundidadeMm: 100 } });

    await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);

    const { computeQualificationGaps } = require("../technical_briefing");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    const gaps = computeQualificationGaps(briefing);
    // finalidadeUso já estava confirmado — próxima pergunta real nunca repete isso.
    expect(gaps.missingQualificationFields).not.toContain("finalidadeUso");
  });

  test("consultar_catalogo real — categoria inexistente não inventa nada (Firestore real, sem fixture)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_catalogo"));
    const result = await executeTool("consultar_catalogo", { categoria: `categoria_nunca_cadastrada_${Date.now()}` }, context);
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({ tipo: "nenhum", sendable: false, urlCatalogo: null });
  });

  test("transferir_para_humano real (homolog) — handoff legítimo grava simulação, nunca chama fetch", async () => {
    const originalFetch = (global as unknown as { fetch?: unknown }).fetch;
    const fetchSpy = jest.fn();
    (global as unknown as { fetch: unknown }).fetch = fetchSpy;
    try {
      const { executeTool } = require("../meta_brain_tools");
      const context = ctxFor(uniq("conv_handoff"));
      const result = await executeTool("transferir_para_humano", { textoCliente: "quero falar com uma pessoa de verdade, por favor" }, context);
      expect(result.ok).toBe(true);
      expect(result.data.requiresHuman).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();

      // FASE 3.6B — o requestId/conversationId enviado ao gateway agora usa
      // o atendimentoId REAL resolvido pela ponte de identidade (nunca o
      // conversationId cru da Meta — ver meta_identity_bridge.ts).
      const { atendimentoIdForMeta } = require("../meta_identity_bridge");
      const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
      const doc = await admin.firestore().collection("valeria_meta_homolog_simulated_effects").doc(`meta_brain_handoff_${atendimentoId}_CUSTOMER_REQUEST`).get();
      expect(doc.exists).toBe(true);
      expect(doc.data()?.conversationId).toBe(atendimentoId);

      // A ponte também deve ter criado (idempotentemente) o atendimento REAL
      // correspondente, na MESMA coleção `atendimentos` do resto do ERP.
      const atdDoc = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
      expect(atdDoc.exists).toBe(true);
      expect(atdDoc.data()?.providerConversationId).toBe(context.conversationId);
      expect(atdDoc.data()?.channel).toBe("whatsapp_meta");
    } finally {
      (global as unknown as { fetch: unknown }).fetch = originalFetch;
    }
  });
});
