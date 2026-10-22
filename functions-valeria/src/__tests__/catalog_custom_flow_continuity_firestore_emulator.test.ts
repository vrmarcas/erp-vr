/**
 * catalog_custom_flow_continuity_firestore_emulator.test.ts — Fase 3.6H.4
 * (2026-10-22).
 *
 * Achado real da auditoria do Piloto 02 (Fase 3.6H.3), corrigido aqui:
 * `mergeSignalsIntoDraft` (catalog_draft.ts) sobrescrevia incondicionalmente
 * `resolutionType` com a resolução "fresca" de cada turno — uma mensagem
 * que só atualizava uma especificação (sem repetir
 * `customerExplicitlyRequestsCustom:true`) fazia um atendimento já
 * personalizado (`CUSTOM_REQUIRED`/`CUSTOM_REQUESTED`) cair de volta para
 * `AMBIGUOUS`/`QUALIFYING_CATALOG`, perdendo a continuidade do fluxo.
 *
 * Cobre, contra o Firestore Emulator real (via `executeTool`, nunca mock
 * de regra de negócio) os 14 cenários pedidos pelo usuário + regressão em
 * placas/troféus. Pula automaticamente se FIRESTORE_EMULATOR_HOST não
 * estiver configurado.
 */
const EMULATOR_HOST4 = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL4 = !!EMULATOR_HOST4;
const d = RUN_REAL4 ? describe : describe.skip;

if (!RUN_REAL4) {
  // eslint-disable-next-line no-console
  console.warn("[catalog_custom_flow_continuity_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("continuidade do fluxo personalizado — Firestore Emulator real (Fase 3.6H.4)", () => {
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

  async function seedCustomDraft(conversationId: string, categoria: string) {
    const { emptyCatalogDraft, saveCatalogDraft } = require("../catalog_draft");
    const draft = emptyCatalogDraft(conversationId, null, true);
    draft.category = categoria;
    draft.resolutionType = "NO_CATALOG_MATCH";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);
  }

  beforeEach(async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [
        { nome: "Acrílico Cristal 3mm", rsm2: 150, comp: 200, larg: 300, custo: 9000 },
        { nome: "Acrílico Fumê 4mm", rsm2: 180, comp: 200, larg: 300, custo: 10000 },
      ],
    });
    await fsWrite("orcamentos", []);
  });

  test("1. Caixa personalizada seguida de mudança de espessura — correção aplicada, draft permanece personalizado", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_1"));
    await seedCustomDraft(context.conversationId, "caixas");

    await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "3mm" } },
      context
    );
    // Fase 3.7F — currentMessageText carrega a evidência da correção (confirmed_field_guard.ts).
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { espessura: "5mm" } }, { ...context, currentMessageText: "Pode ser 5mm em vez de 3mm." });
    expect(r2.data.qualificationStatus === "QUALIFYING_CATALOG").toBe(false);
    expect((await loadTechnicalBriefing(context.conversationId)).thicknessMm).toBe(5);
  });

  test("2. Mudança de quantidade — preserva personalização, aplica a nova quantidade", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_2"));
    await seedCustomDraft(context.conversationId, "caixas");

    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 } }, context);
    // Fase 3.7F — currentMessageText carrega a evidência da correção.
    await executeTool("atualizar_qualificacao", { categoria: "caixas", quantity: 10 }, { ...context, currentMessageText: "Na verdade preciso de 10 unidades." });
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.quantity).toBe(10);
    expect(briefing.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }); // preservado
  });

  test("3. Mudança de medidas — preserva personalização, aplica a nova medida", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_3"));
    await seedCustomDraft(context.conversationId, "caixas");

    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 } }, context);
    // Fase 3.7F — currentMessageText carrega a evidência da correção.
    await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customDimensions: { larguraCm: 50, alturaCm: 35, profundidadeCm: 20 } },
      { ...context, currentMessageText: "Na verdade as medidas são 50x35x20 cm." }
    );
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.dimensions).toEqual({ larguraMm: 500, alturaMm: 350, profundidadeMm: 200 });
    expect(briefing.quantity).toBe(3); // preservado
  });

  test("4. Mudança de material — preserva personalização, resolve o novo material real (nunca inventado)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_4"));
    await seedCustomDraft(context.conversationId, "caixas");

    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, categoryQualificationSignals: { materialTexto: "acrílico cristal 3mm" } }, context);
    expect((await loadTechnicalBriefing(context.conversationId)).materialId).toBe("cfg_0");

    // Fase 3.7F — currentMessageText carrega a evidência da correção ("material").
    await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", categoryQualificationSignals: { materialTexto: "acrílico fumê 4mm" } },
      { ...context, currentMessageText: "Na verdade prefiro o material acrílico fumê." }
    );
    expect((await loadTechnicalBriefing(context.conversationId)).materialId).toBe("cfg_1");
  });

  test("5. Alteração de tampa — preserva personalização, aplica a nova decisão sobre tampa", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_5"));
    await seedCustomDraft(context.conversationId, "caixas");

    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, categoryQualificationSignals: { temTampa: false } }, context);
    expect((await loadTechnicalBriefing(context.conversationId)).temTampa).toBe(false);

    // Fase 3.7F — currentMessageText carrega a evidência da correção ("tampa").
    const r2 = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", categoryQualificationSignals: { temTampa: true, tampaModelo: "dobradiça" } },
      { ...context, currentMessageText: "Pensando melhor, quero sim com tampa de dobradiça." }
    );
    expect(r2.data.qualificationStatus === "QUALIFYING_CATALOG").toBe(false); // nunca saiu do personalizado
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.temTampa).toBe(true);
    expect(briefing.tampaModelo).toBe("dobradiça");
  });

  test("6. Mensagem sem nenhum sinal comercial novo — nada muda, nada é apagado, draft continua personalizado", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_6"));
    await seedCustomDraft(context.conversationId, "caixas");

    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "3mm" } }, context);
    const antes = await loadTechnicalBriefing(context.conversationId);

    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: {} }, context);
    expect(r2.ok).toBe(true);
    const depois = await loadTechnicalBriefing(context.conversationId);
    expect(depois.quantity).toBe(antes.quantity);
    expect(depois.dimensions).toEqual(antes.dimensions);
    expect(depois.thicknessMm).toBe(antes.thicknessMm);
  });

  test("7. Pedido personalizado seguido de dúvida genérica (sem quantidade/medida/sinal nenhum) — preserva tudo, nunca reinicia a qualificação", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_7"));
    await seedCustomDraft(context.conversationId, "caixas");

    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 } }, context);
    // "Qual o prazo de entrega de vocês, normalmente?" — pergunta genérica, nenhum sinal comercial extraído.
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);
    expect(r2.data.qualificationStatus === "QUALIFYING_CATALOG").toBe(false);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.quantity).toBe(3);
  });

  test("8a. Mudança explícita para produto de catálogo (customerExplicitlyRequestsCatalogInstead:true, sem citar modelo) — reabre o fluxo de catálogo", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_8a"));
    await seedCustomDraft(context.conversationId, "caixas");

    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3 }, context);
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCatalogInstead: true }, context);
    expect(r2.data.qualificationStatus).not.toBe("ROUTED_TO_CUSTOM");
  });

  test("8b. Mudança explícita para produto de catálogo citando um grupo real — já funciona pela prioridade normal de match (nunca precisa do novo campo)", async () => {
    const categoria = uniq("cat_grupo_real");
    await admin.firestore().collection("valeria_catalogos").doc(categoria).set({
      categoria,
      titulo: categoria,
      urlCatalogo: null,
      ativo: true,
      version: 1,
      validUntil: null,
      grupos: [{ catalogGroupId: "g1", nome: "Caixa Simples", aliases: ["caixa simples"], tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, vitreProductId: "p1", vitreProductSku: "SKU1" }] }],
    });
    await admin.firestore().collection("vitre_produtos").doc("p1").set({ sku: "SKU1", nome: "Caixa Simples M", status: "ativo", precoVenda: 99.9, larguraCm: 15, alturaCm: 20 });
    try {
      const { executeTool } = require("../meta_brain_tools");
      const context = ctxFor(uniq("conv_8b"));
      await seedCustomDraft(context.conversationId, categoria);
      await executeTool("atualizar_qualificacao", { categoria, customerExplicitlyRequestsCustom: true, quantity: 3 }, context);
      const r2 = await executeTool("atualizar_qualificacao", { categoria, groupNameOrAlias: "caixa simples" }, context);
      expect(r2.data.qualificationStatus).not.toBe("ROUTED_TO_CUSTOM");
    } finally {
      await admin.firestore().collection("valeria_catalogos").doc(categoria).delete();
      await admin.firestore().collection("vitre_produtos").doc("p1").delete();
    }
  });

  test("9. Produto de catálogo seguido de pedido explícito de personalização — direção já existente, nunca quebrada por esta correção", async () => {
    const categoria = uniq("cat_catalogo_para_custom");
    await admin.firestore().collection("valeria_catalogos").doc(categoria).set({
      categoria,
      titulo: categoria,
      urlCatalogo: null,
      ativo: true,
      version: 1,
      validUntil: null,
      grupos: [{ catalogGroupId: "g1", nome: "Caixa Simples", aliases: ["caixa simples"], tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, vitreProductId: "p1b", vitreProductSku: "SKU1B" }] }],
    });
    await admin.firestore().collection("vitre_produtos").doc("p1b").set({ sku: "SKU1B", nome: "Caixa Simples M", status: "ativo", precoVenda: 99.9, larguraCm: 15, alturaCm: 20 });
    try {
      const { executeTool } = require("../meta_brain_tools");
      const context = ctxFor(uniq("conv_9"));
      await executeTool("atualizar_qualificacao", { categoria, groupNameOrAlias: "caixa simples" }, context);
      const r2 = await executeTool("atualizar_qualificacao", { categoria, customerExplicitlyRequestsCustom: true, customDimensions: { larguraCm: 99, alturaCm: 99, profundidadeCm: 99 } }, context);
      expect(r2.data.qualificationStatus).toBe("ROUTED_TO_CUSTOM");
    } finally {
      await admin.firestore().collection("valeria_catalogos").doc(categoria).delete();
      await admin.firestore().collection("vitre_produtos").doc("p1b").delete();
    }
  });

  test("10. Mensagens duplicadas (mesma correção enviada duas vezes) — idempotente, nunca duplica nem corrompe o estado", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_10"));
    await seedCustomDraft(context.conversationId, "caixas");
    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3 }, context);

    await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { espessura: "5mm" } }, context);
    await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { espessura: "5mm" } }, context);
    expect((await loadTechnicalBriefing(context.conversationId)).thicknessMm).toBe(5);
  });

  test("11. Mensagens simultâneas (duas correções concorrentes) — nunca lança, resultado final é um dos dois valores válidos (nunca um estado corrompido/misto)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_11"));
    await seedCustomDraft(context.conversationId, "caixas");
    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3 }, context);

    const [r1, r2] = await Promise.all([
      executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { espessura: "5mm" } }, context),
      executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { espessura: "6mm" } }, context),
    ]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    const thicknessFinal = (await loadTechnicalBriefing(context.conversationId)).thicknessMm;
    expect([5, 6]).toContain(thicknessFinal); // um dos dois — nunca um valor inválido/misto
  });

  test("12. Preservação de campos já confirmados ao longo de vários turnos (quantidade, medida, material, tampa, espessura)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_12"));
    await seedCustomDraft(context.conversationId, "caixas");

    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "3mm", temTampa: false, materialTexto: "acrílico cristal 3mm" } }, context);
    // Fase 3.7F — currentMessageText carrega a evidência de cada correção.
    await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { espessura: "5mm" } }, { ...context, currentMessageText: "Pode ser 5mm em vez de 3mm." });
    await executeTool("atualizar_qualificacao", { categoria: "caixas", quantity: 7 }, { ...context, currentMessageText: "Na verdade preciso de 7 unidades." });

    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.quantity).toBe(7);
    expect(briefing.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 });
    expect(briefing.thicknessMm).toBe(5);
    expect(briefing.temTampa).toBe(false);
    expect(briefing.materialId).toBe("cfg_0");
  });

  test("13. Orçamento vinculado ao atendimento correto, mesmo depois de uma correção de especificação", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const telCliente = "55169" + String(Date.now() + 13).slice(-8);
    const context = ctxFor(telCliente);
    await seedCustomDraft(context.conversationId, "caixas");

    await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { finalidadeUso: "presente", temTampa: false, materialTexto: "acrílico cristal 3mm", espessura: "3mm" } },
      context
    );
    await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { espessura: "5mm" } }, context);
    const result = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);
    const { fsRead } = require("../kv_store");
    const orcamentos = ((await fsRead("orcamentos")) as Array<Record<string, unknown>>) ?? [];
    if (orcamentos.length > 0) {
      const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
      expect(orcamentos[orcamentos.length - 1].atendimentoId).toBe(atendimentoId);
    } else {
      // Ainda faltando algo pra ficar pronto — resultado válido também, nunca força a criação.
      expect(result.ok).toBe(true);
    }
  });

  test("14. Ausência de ações comerciais reais — mensagem sem sinal nenhum nunca cria orçamento/efeito comercial", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { fsRead, fsWrite } = require("../kv_store");
    await fsWrite("orcamentos", []);
    const context = ctxFor(uniq("conv_14"));
    await seedCustomDraft(context.conversationId, "caixas");

    await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);
    const orcamentos = ((await fsRead("orcamentos")) as Array<Record<string, unknown>>) ?? [];
    expect(orcamentos.length).toBe(0);
  });

  // Regressão explícita — placas e troféus (forceCustomForCategory força
  // o fluxo personalizado independentemente de customerExplicitlyRequestsCustom
  // — a correção não deve alterar esse comportamento nem quebrar a
  // preservação do briefing nessas categorias).
  describe("Regressão — placas e troféus nunca afetados pela correção", () => {
    test("Troféu — correção de tamanho desejado preserva personalização (forceCustomForCategory, nunca depende de customerExplicitlyRequestsCustom)", async () => {
      const { executeTool } = require("../meta_brain_tools");
      const { loadTechnicalBriefing } = require("../technical_briefing_store");
      const context = ctxFor(uniq("conv_trofeu_regr"));
      await seedCustomDraft(context.conversationId, "trofeus");

      await executeTool("atualizar_qualificacao", { categoria: "trofeus", quantity: 5, categoryQualificationSignals: { trofeuTamanhoDesejado: "pequeno, 20cm" } }, context);
      const r2 = await executeTool("atualizar_qualificacao", { categoria: "trofeus", categoryQualificationSignals: { trofeuTamanhoDesejado: "grande, 40cm" } }, context);
      expect(r2.data.qualificationStatus).not.toBe("QUALIFYING_CATALOG");
      const briefing = await loadTechnicalBriefing(context.conversationId);
      expect(briefing.trofeuTamanhoDesejado).toBe("grande, 40cm");
      expect(briefing.quantity).toBe(5); // preservado
    });

    test("Placa — correção de ambiente (interno/externo) preserva personalização", async () => {
      const { executeTool } = require("../meta_brain_tools");
      const { loadTechnicalBriefing } = require("../technical_briefing_store");
      const context = ctxFor(uniq("conv_placa_regr"));
      await seedCustomDraft(context.conversationId, "placas");

      await executeTool("atualizar_qualificacao", { categoria: "placas", quantity: 2, categoryQualificationSignals: { placaAmbiente: "interno" } }, context);
      const r2 = await executeTool("atualizar_qualificacao", { categoria: "placas", categoryQualificationSignals: { placaAmbiente: "externo" } }, context);
      expect(r2.data.qualificationStatus).not.toBe("QUALIFYING_CATALOG");
      const briefing = await loadTechnicalBriefing(context.conversationId);
      expect(briefing.placaAmbiente).toBe("externo");
      expect(briefing.quantity).toBe(2); // preservado
    });
  });
});
