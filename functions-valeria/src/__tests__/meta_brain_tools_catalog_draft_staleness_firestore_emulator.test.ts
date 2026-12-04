/**
 * meta_brain_tools_catalog_draft_staleness_firestore_emulator.test.ts —
 * "Operação Valéria", correção pontual pós-primeiro-teste-real
 * (2026-12-03).
 *
 * ACHADO REAL (primeiro teste do Piloto 4): filtrar o HISTÓRICO de
 * mensagens não bastava — um `CatalogDraft` (valeria_catalog_drafts/
 * {conversationId}) de uma sessão de semanas atrás continuava sendo
 * carregado e mesclado como se fosse do atendimento ATUAL. Mesma janela
 * de 24h (SESSION_INACTIVITY_MS) aplicada aqui, em `executeAtualizarQualificacao`
 * (meta_brain_tools.ts) — ver correção.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_brain_tools_catalog_draft_staleness_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const DAY = 24 * 60 * 60 * 1000;

d("executeAtualizarQualificacao — qualificação persistida respeita a mesma política de sessão do histórico", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
  function ctxFor(from: string) {
    const phoneNumberId = "123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId: "org_teste_staleness", phoneNumberId, from };
  }

  async function seedOldDraft(conversationId: string, updatedAtMs: number) {
    await admin.firestore().collection("valeria_catalog_drafts").doc(conversationId).set({
      conversationId,
      atendimentoId: null,
      isTest: true,
      category: "placas",
      catalogGroupId: null,
      resolutionType: null,
      matchedProductId: null,
      matchedProductSku: null,
      baseCatalogGroupId: null,
      baseProductId: null,
      baseProductSku: null,
      clientConfirmed: false,
      customizationRequired: true,
      customizationReason: "personalizada",
      fields: {
        quantity: 3,
        quantityConfirmedForCategory: "placas",
        quantityConfirmedForProductId: null,
        customDimensions: { larguraCm: 40, alturaCm: 30 },
        personalization: ["gravacao_logo"],
        desiredDeadline: null,
        deliveryData: null,
      },
      fieldSources: {},
      qualificationStatus: "QUALIFYING_CATALOG",
      missingFields: [],
      promovido: false,
      promovidoParaTipo: null,
      promovidoParaId: null,
      identityEverChanged: false,
      createdAt: updatedAtMs,
      updatedAt: updatedAtMs,
    });
  }

  test("5. qualificação antiga persistida (>24h) — NUNCA reutilizada; um pedido novo começa do zero, mesmo com draft antigo no Firestore", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadCatalogDraft } = require("../catalog_draft");
    const context = ctxFor(uniq("conv_draft_antigo"));

    await seedOldDraft(context.conversationId, Date.now() - 10 * DAY);

    const result = await executeTool("atualizar_qualificacao", {}, context);
    expect(result.ok).toBe(true);

    const draft = await loadCatalogDraft(context.conversationId);
    expect(draft).not.toBeNull();
    // O draft antigo tinha quantity:3, dimensões 40x30, gravação de logo — nada disso pode sobreviver.
    expect(draft!.fields.quantity).toBeNull();
    expect(draft!.fields.customDimensions).toBeNull();
    expect(draft!.fields.personalization).toEqual([]);
  });

  test("qualificação recente (<24h) — continuidade preservada normalmente, nunca descartada à toa", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadCatalogDraft } = require("../catalog_draft");
    const context = ctxFor(uniq("conv_draft_recente"));

    await seedOldDraft(context.conversationId, Date.now() - 60 * 60 * 1000); // 1h atrás — mesma sessão.

    const result = await executeTool("atualizar_qualificacao", {}, context);
    expect(result.ok).toBe(true);

    const draft = await loadCatalogDraft(context.conversationId);
    expect(draft).not.toBeNull();
    // Continuidade real: o draft recente continua valendo.
    expect(draft!.fields.quantity).toBe(3);
    expect(draft!.fields.customDimensions).toEqual({ larguraCm: 40, alturaCm: 30 });
  });

  test("draft antigo promovido (promovido:true) também nunca é reutilizado como base de um pedido novo após 24h", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadCatalogDraft } = require("../catalog_draft");
    const context = ctxFor(uniq("conv_draft_promovido_antigo"));

    await seedOldDraft(context.conversationId, Date.now() - 30 * DAY);
    await admin.firestore().collection("valeria_catalog_drafts").doc(context.conversationId).set({ promovido: true, promovidoParaTipo: "vitre_rascunho" }, { merge: true });

    const result = await executeTool("atualizar_qualificacao", {}, context);
    expect(result.ok).toBe(true);

    const draft = await loadCatalogDraft(context.conversationId);
    expect(draft!.fields.quantity).toBeNull(); // nunca herdado do pedido antigo já promovido.
    expect(draft!.promovido).toBe(false); // novo draft da sessão atual, nunca marcado como já promovido.
  });
});
