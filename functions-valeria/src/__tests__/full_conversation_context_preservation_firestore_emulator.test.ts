/**
 * full_conversation_context_preservation_firestore_emulator.test.ts —
 * Fase 3.6I (2026-10-22).
 *
 * Valida a CONVERSA COMPLETA pedida pelo usuário (seção 2 do pedido),
 * via `executeTool` real (camada determinística, nunca OpenAI — a
 * correção da Fase 3.6H.4 é testada aqui, não a capacidade do LLM de
 * extrair sinais). Imprime o briefing antes/depois da mudança de
 * espessura (pedido explícito do item 4 da entrega).
 *
 * Mensagem 1: "Quero 3 caixas personalizadas de 40×30×15 cm, acrílico
 * 3 mm, sem tampa, para presente."
 * Mensagem 2: "Pode ser de 5 mm em vez de 3 mm."
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST7 = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL7 = !!EMULATOR_HOST7;
const d = RUN_REAL7 ? describe : describe.skip;

if (!RUN_REAL7) {
  // eslint-disable-next-line no-console
  console.warn("[full_conversation_context_preservation_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("conversa completa — preservação do contexto comercial (Fase 3.6I, item 2 do pedido)", () => {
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

  test('"Quero 3 caixas personalizadas de 40×30×15 cm, acrílico 3 mm, sem tampa, para presente." + "Pode ser de 5 mm em vez de 3 mm." — briefing final preserva tudo, só a espessura muda', async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const { emptyCatalogDraft, saveCatalogDraft } = require("../catalog_draft");
    const { fsWrite } = require("../kv_store");

    await fsWrite("erp_config", { financeiro: { overhead: 41.16, vrml: 20, impostos: 0 }, materiais: [{ nome: "Acrílico Cristal 3mm", rsm2: 150, comp: 200, larg: 300, custo: 9000 }] });

    const context = ctxFor(uniq("conv_full_item2"));
    const draft = emptyCatalogDraft(context.conversationId, null, true);
    draft.category = "caixa";
    draft.resolutionType = "NO_CATALOG_MATCH";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);

    // Mensagem 1 — tudo extraído numa chamada só (como o LLM real faria
    // com os sinais já extraídos, nunca uma segunda decisão de negócio
    // deste teste).
    const r1 = await executeTool(
      "atualizar_qualificacao",
      {
        categoria: "caixa",
        customerExplicitlyRequestsCustom: true,
        quantity: 3,
        customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 },
        categoryQualificationSignals: { espessura: "3mm", temTampa: false, finalidadeUso: "presente" },
      },
      context
    );
    expect(r1.ok).toBe(true);
    const briefingAntes = await loadTechnicalBriefing(context.conversationId);
    // eslint-disable-next-line no-console
    console.log("[item 2] briefing ANTES da mudança de espessura:", JSON.stringify({ quantity: briefingAntes.quantity, dimensions: briefingAntes.dimensions, thicknessMm: briefingAntes.thicknessMm, temTampa: briefingAntes.temTampa, finalidadeUso: briefingAntes.finalidadeUso }, null, 2));
    expect(briefingAntes.quantity).toBe(3);
    expect(briefingAntes.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 });
    expect(briefingAntes.thicknessMm).toBe(3);
    expect(briefingAntes.temTampa).toBe(false);
    expect(briefingAntes.finalidadeUso).toBe("presente");

    // Mensagem 2 — correção explícita, NUNCA repete os outros sinais
    // (é assim que o LLM real mandaria: só o campo que mudou). Fase 3.7F
    // — currentMessageText carrega o texto REAL da mensagem 2, que é a
    // evidência exigida por confirmed_field_guard.ts para aceitar a
    // sobrescrita de um campo já confirmado.
    const r2 = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixa", categoryQualificationSignals: { espessura: "5mm" } },
      { ...context, currentMessageText: "Pode ser de 5 mm em vez de 3 mm." }
    );
    expect(r2.ok).toBe(true);
    expect(r2.data.qualificationStatus).not.toBe("QUALIFYING_CATALOG"); // nunca caiu do fluxo personalizado

    const briefingDepois = await loadTechnicalBriefing(context.conversationId);
    // eslint-disable-next-line no-console
    console.log("[item 2] briefing DEPOIS da mudança de espessura:", JSON.stringify({ quantity: briefingDepois.quantity, dimensions: briefingDepois.dimensions, thicknessMm: briefingDepois.thicknessMm, temTampa: briefingDepois.temTampa, finalidadeUso: briefingDepois.finalidadeUso }, null, 2));

    // Espessura mudou — único campo alterado.
    expect(briefingDepois.thicknessMm).toBe(5);
    expect(briefingDepois.thicknessMm).not.toBe(3);
    // Tudo o mais permanece — quantidade, dimensões, finalidade, ausência de tampa.
    expect(briefingDepois.quantity).toBe(3);
    expect(briefingDepois.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 });
    expect(briefingDepois.temTampa).toBe(false);
    expect(briefingDepois.finalidadeUso).toBe("presente");

    // Nenhuma pergunta repetida — o briefing nunca volta a pedir
    // quantidade/dimensão/finalidade/tampa (já confirmados).
    const { computeQualificationGaps } = require("../technical_briefing");
    const gaps = computeQualificationGaps(briefingDepois);
    expect(gaps.nextField).not.toBe("quantity");
    expect(gaps.nextField).not.toBe("larguraMm");
    expect(gaps.nextField).not.toBe("temTampa");
  });

  test("mudança explícita para produto de catálogo, no meio da mesma conversa personalizada — reabre o fluxo (nunca irreversível)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { emptyCatalogDraft, saveCatalogDraft } = require("../catalog_draft");
    const context = ctxFor(uniq("conv_full_item2_catalogo"));
    const draft = emptyCatalogDraft(context.conversationId, null, true);
    draft.category = "caixa";
    draft.resolutionType = "NO_CATALOG_MATCH";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);

    await executeTool("atualizar_qualificacao", { categoria: "caixa", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "3mm" } }, context);
    // "Na verdade, prefiro escolher uma caixa pronta do catálogo."
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixa", customerExplicitlyRequestsCatalogInstead: true }, context);
    expect(r2.ok).toBe(true);
    expect(r2.data.qualificationStatus).not.toBe("ROUTED_TO_CUSTOM");
  });
});
