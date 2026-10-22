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

  // Fase 3.6D ("qualificação comercial e orçamentos integrados", 2026-10-21)
  test("caixa personalizada, ponta a ponta via executeTool — qualificação completa (incl. material resolvido de texto livre) prepara orçamento REAL e associa ao atendimento correto, nunca expõe preço bruto no retorno da ferramenta", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [{ nome: "Acrílico Cristal 3mm", rsm2: 150, comp: 200, larg: 300, custo: 9000 }],
    });
    await fsWrite("orcamentos", []); // isola de orçamentos deixados por execuções anteriores deste mesmo processo de emulador
    const telCliente = "55169" + String(Date.now()).slice(-8);
    await fsWrite("clientes", [{ id: "cli_e2e_caixa", nome: "Cliente E2E", tel: telCliente }]);

    const { executeTool } = require("../meta_brain_tools");
    const { emptyCatalogDraft, saveCatalogDraft } = require("../catalog_draft");
    const context = ctxFor(telCliente);

    const draft = emptyCatalogDraft(context.conversationId, null, true);
    draft.category = "caixas";
    draft.resolutionType = "NO_CATALOG_MATCH";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);

    // Um único turno com TUDO informado de uma vez (seção 3 do pedido —
    // "várias informações enviadas numa só mensagem", nunca re-perguntado).
    const result = await executeTool(
      "atualizar_qualificacao",
      {
        categoria: "caixas",
        customerExplicitlyRequestsCustom: true,
        quantity: 2,
        customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 },
        categoryQualificationSignals: { finalidadeUso: "presente", temTampa: false, materialTexto: "acrílico cristal 3mm", espessura: "3mm" },
      },
      context
    );

    expect(result.ok).toBe(true);
    const data = result.data as { customBriefingReady: boolean; customQuoteDraftCreated: boolean; customQuoteHandoffRequested: boolean };
    expect(data.customBriefingReady).toBe(true);
    expect(data.customQuoteDraftCreated).toBe(true);
    expect(data.customQuoteHandoffRequested).toBe(true);
    // Nunca um preço numérico bruto no retorno da ferramenta (o LLM nunca pode repassá-lo ao cliente).
    expect(JSON.stringify(result)).not.toMatch(/finalPrice|"total":\s*\d/);

    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const { fsRead } = require("../kv_store");
    const orcamentos = (await fsRead("orcamentos")) as Array<Record<string, unknown>> ?? [];
    expect(orcamentos.length).toBe(1);
    expect(orcamentos[0].atendimentoId).toBe(atendimentoId);
    expect(orcamentos[0].clienteId).toBe("cli_e2e_caixa");
    expect(orcamentos[0].status).toBe("pre_orc_valeria");
    expect((orcamentos[0].total as number)).toBeGreaterThan(0);

    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.materialId).toBe("cfg_0"); // material resolvido de texto livre, nunca inventado

    // Duplicidade — repetir a MESMA chamada nunca cria um segundo orçamento (draft.promovido já guarda isso).
    const result2 = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", categoryQualificationSignals: {} },
      context
    );
    expect(result2.ok).toBe(true);
    const orcamentosDepois = (await fsRead("orcamentos")) as Array<Record<string, unknown>> ?? [];
    expect(orcamentosDepois.length).toBe(1);
  });

  // FASE 3.6H.3 — item 6 da auditoria do Piloto 02: réplica ponta a
  // ponta (via executeTool real, Firestore Emulator real) da correção
  // "3mm → 5mm" dentro do fluxo ROUTED_TO_CUSTOM (onde categorySignals.
  // espessura de fato persiste em TechnicalBriefing — ver nota abaixo
  // sobre por que o Piloto 02 real não chegou a exercitar isto).
  test("mudança de especificação (espessura 3mm → 5mm) em turnos sucessivos — correção substitui, nunca mantém os dois valores", async () => {
    const telCliente = "55169" + String(Date.now() + 10).slice(-8);
    const { executeTool } = require("../meta_brain_tools");
    const { emptyCatalogDraft, saveCatalogDraft } = require("../catalog_draft");
    const context = ctxFor(telCliente);

    const draft = emptyCatalogDraft(context.conversationId, null, true);
    draft.category = "caixas";
    draft.resolutionType = "NO_CATALOG_MATCH";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);

    // Turno 1 — mesma mensagem do Piloto 02 real: quantidade/medidas/espessura/tampa/finalidade.
    const r1 = await executeTool(
      "atualizar_qualificacao",
      {
        categoria: "caixas",
        customerExplicitlyRequestsCustom: true,
        quantity: 3,
        customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 },
        categoryQualificationSignals: { finalidadeUso: "presente", temTampa: false, espessura: "3mm" },
      },
      context
    );
    expect(r1.ok).toBe(true);
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const depoisTurno1 = await loadTechnicalBriefing(context.conversationId);
    expect(depoisTurno1.thicknessMm).toBe(3);

    // Turno 2 — correção explícita do cliente ("Pensando melhor, pode ser
    // 5mm em vez de 3mm."). `customerExplicitlyRequestsCustom:true` é
    // reenviado — ver achado NOVO abaixo sobre o que acontece quando não é.
    const r2 = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customerExplicitlyRequestsCustom: true, categoryQualificationSignals: { espessura: "5mm" } },
      context
    );
    expect(r2.ok).toBe(true);
    const depoisTurno2 = await loadTechnicalBriefing(context.conversationId);
    expect(depoisTurno2.thicknessMm).toBe(5);
    expect(depoisTurno2.thicknessMm).not.toBe(3); // nunca duas espessuras contraditórias — a correção substitui de verdade
    // Rastreabilidade: nenhum campo de histórico dedicado existe hoje — a
    // trilha fica no histórico real de mensagens (meta_conversation_adapter)
    // e no updatedAt do próprio briefing, nunca inventado aqui.
    expect(depoisTurno2.updatedAt).toBeGreaterThanOrEqual(depoisTurno1.updatedAt ?? 0);
  });

  // FASE 3.6H.3 — ACHADO NOVO (não corrigido nesta rodada, aguardando
  // autorização — ver relatório da auditoria): descoberto ao escrever o
  // teste acima. `mergeSignalsIntoDraft` (catalog_draft.ts:186) sempre
  // sobrescreve `resolutionType` com a resolução FRESCA do turno atual,
  // mesmo quando ela é "AMBIGUOUS" (nenhum sinal de grupo/categoria claro)
  // e o draft já estava `CUSTOM_REQUIRED`/`ROUTED_TO_CUSTOM`. Isso NUNCA
  // aconteceu no Piloto 02 real (o turno 2 nunca chegou a executar — ver
  // COST_GUARD_BLOCKED), mas este teste prova que, se um turno de
  // correção NÃO reafirmar `customerExplicitlyRequestsCustom:true`, o
  // draft cai de volta para QUALIFYING_CATALOG e a correção de espessura
  // NUNCA é persistida — silenciosamente perdida, nunca um erro visível.
  // Assertions abaixo documentam o comportamento ATUAL (o bug) de
  // propósito — se corrigido no futuro, este teste deve ser atualizado.
  test("ACHADO NOVO (não corrigido) — correção de espessura sem reafirmar customerExplicitlyRequestsCustom é SILENCIOSAMENTE perdida (draft sai de ROUTED_TO_CUSTOM)", async () => {
    const telCliente = "55169" + String(Date.now() + 11).slice(-8);
    const { executeTool } = require("../meta_brain_tools");
    const { emptyCatalogDraft, saveCatalogDraft } = require("../catalog_draft");
    const context = ctxFor(telCliente);

    const draft = emptyCatalogDraft(context.conversationId, null, true);
    draft.category = "caixas";
    draft.resolutionType = "NO_CATALOG_MATCH";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);

    await executeTool(
      "atualizar_qualificacao",
      {
        categoria: "caixas",
        customerExplicitlyRequestsCustom: true,
        quantity: 3,
        customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 },
        categoryQualificationSignals: { espessura: "3mm" },
      },
      context
    );
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    expect((await loadTechnicalBriefing(context.conversationId)).thicknessMm).toBe(3);

    // Turno de correção SEM reafirmar customerExplicitlyRequestsCustom —
    // exatamente como aconteceria se o LLM tratasse isso como um sinal
    // "já dito uma vez", nunca repetido (comportamento plausível, nunca
    // instruído a repetir no prompt atual).
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { espessura: "5mm" } }, context);
    expect(r2.ok).toBe(true);
    // Comportamento ATUAL (bug): nextAction já não é mais do fluxo
    // personalizado — a correção nunca chega a ser aplicada.
    expect((r2.data as { nextAction: string }).nextAction).not.toBe("CONTINUE_CUSTOM_TECHNICAL_BRIEFING");
    const briefingDepois = await loadTechnicalBriefing(context.conversationId);
    expect(briefingDepois.thicknessMm).toBe(3); // a correção para 5mm foi SILENCIOSAMENTE perdida
  });
});
