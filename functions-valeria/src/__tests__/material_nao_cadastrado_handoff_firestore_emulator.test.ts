/**
 * material_nao_cadastrado_handoff_firestore_emulator.test.ts — rodada
 * "fechar o fluxo de material não cadastrado sem inventar preço"
 * (2026-12-04).
 *
 * ACHADO REAL (4º teste real do Piloto 4): o cliente pediu "ACM branco"
 * (material inexistente no catálogo sintético de homologação) e a
 * Valéria sugeriu, como se fosse alternativa comercial, um material de
 * uso INTERNO/engenharia ("MDF 3mm (sintético, teste de homologação)").
 * Um material sintético usado em testes internos nunca pode ser
 * apresentado ao cliente como opção comercial real — ver
 * `isMaterialDeTeste` (technical_briefing.ts). Quando, além disso, não
 * existe NENHUM material real para oferecer como alternativa, o backend
 * aciona o handoff humano (`ESCALATE_MATERIAL_NOT_FOUND`,
 * `meta_brain_tools.ts`) em vez de deixar a Valéria perguntar sem ter
 * nada honesto para sugerir — preservando o briefing já coletado, nunca
 * inventando preço/prazo, nunca substituindo o material automaticamente.
 *
 * Cenários A-F pedidos nesta rodada, nunca duplicando a cobertura já
 * existente (Etapa 9B — material ambíguo/inexistente COM alternativas
 * reais já é testado em etapa9b_material_confirmation_firestore_emulator.test.ts).
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[material_nao_cadastrado_handoff_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

function uniq(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

d("Fluxo de material não cadastrado — handoff humano sem inventar preço nem sugerir material sintético (Firestore Emulator real)", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function ctxFor(from: string) {
    const phoneNumberId = "123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId: "org_teste", phoneNumberId, from };
  }

  async function seedPlacaDraft(conversationId: string) {
    const { emptyCatalogDraft, saveCatalogDraft } = require("../catalog_draft");
    const draft = emptyCatalogDraft(conversationId, null, true);
    draft.category = "placas";
    draft.resolutionType = "NO_CATALOG_MATCH";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);
  }

  // Preenche tudo da placa (modelo/referência, dimensões, espessura, arte,
  // conteúdo, quantidade) numa única chamada — só materialId fica faltando.
  async function preencherBriefingPlacaExcetoMaterial(context: { conversationId: string }) {
    const { executeTool } = require("../meta_brain_tools");
    return executeTool(
      "atualizar_qualificacao",
      {
        categoria: "placas",
        customerExplicitlyRequestsCustom: true,
        customDimensions: { larguraCm: 50, alturaCm: 40 },
        quantity: 2,
        categoryQualificationSignals: {
          modeloReferencia: "mandou uma foto do local onde vai instalar",
          temArte: false,
          conteudoDesejado: "nome VR Marcas",
          espessura: "3mm",
        },
      },
      context
    );
  }

  test("A. Material cadastrado e válido — resolve normalmente, nunca aciona handoff", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [{ nome: "ACM Branco 3mm", rsm2: 120, comp: 200, larg: 300, custo: 7000 }],
    });
    const from = uniq("5511");
    const context = ctxFor(from);
    await seedPlacaDraft(context.conversationId);
    await preencherBriefingPlacaExcetoMaterial(context);

    const { executeTool } = require("../meta_brain_tools");
    const result = await executeTool(
      "atualizar_qualificacao",
      { categoria: "placas", customerExplicitlyRequestsCustom: true, categoryQualificationSignals: { materialTexto: "ACM branco" } },
      context
    );
    expect(result.data.nextAction).not.toBe("ASK_MATERIAL");
    expect(result.data.nextAction).not.toBe("ESCALATE_MATERIAL_NOT_FOUND");

    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.materialId).toBe("cfg_0");

    const { loadCatalogDraft } = require("../catalog_draft");
    const draft = await loadCatalogDraft(context.conversationId);
    expect(draft?.promovidoParaTipo).not.toBe("material_not_found_handoff");
  });

  test("B. Material não cadastrado, NENHUMA alternativa real disponível — encaminha ao vendedor, preserva briefing, nunca inventa preço, bloqueia IA", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", { financeiro: { overhead: 41.16, vrml: 20, impostos: 0 }, materiais: [] });
    const from = uniq("5511");
    const context = ctxFor(from);
    await seedPlacaDraft(context.conversationId);
    await preencherBriefingPlacaExcetoMaterial(context);

    const { executeTool } = require("../meta_brain_tools");
    const result = await executeTool(
      "atualizar_qualificacao",
      { categoria: "placas", customerExplicitlyRequestsCustom: true, categoryQualificationSignals: { materialTexto: "ACM branco" } },
      context
    );
    expect(result.ok).toBe(true);
    expect(result.data.nextAction).toBe("ESCALATE_MATERIAL_NOT_FOUND");
    expect(result.data.questionContext.attemptedMaterialText).toBe("ACM branco");
    // Nunca lista nenhum material como alternativa nesta ação.
    expect(result.data.questionContext.availableMaterialNames).toBeUndefined();

    // Briefing preservado — nada foi apagado por causa do material não encontrado.
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.dimensions.larguraMm).toBe(500);
    expect(briefing.dimensions.alturaMm).toBe(400);
    expect(briefing.quantity).toBe(2);
    expect(briefing.conteudoDesejado).toBe("nome VR Marcas");
    expect(briefing.materialId).toBeNull(); // nunca substituído automaticamente.

    // Handoff real registrado (ambiente homologação → gateway simulado, nunca fetch real).
    const { loadCatalogDraft } = require("../catalog_draft");
    const draft = await loadCatalogDraft(context.conversationId);
    expect(draft?.promovido).toBe(true);
    expect(draft?.promovidoParaTipo).toBe("material_not_found_handoff");

    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const handoffDoc = await admin.firestore().collection("valeria_meta_homolog_simulated_effects").doc(`meta_brain_material_not_found_${atendimentoId}`).get();
    expect(handoffDoc.exists).toBe(true);
    expect(handoffDoc.data()?.motivo).toBe("MATERIAL_NOT_FOUND");

    // IA bloqueada — mesmo campo que persistHumanEchoHomolog usa.
    const conversaId = context.conversationId; // mesmo formato de conversaDocId (phoneNumberId__from), nunca exportado.
    const conversaDoc = await admin.firestore().collection("valeria_meta_homolog_conversas").doc(conversaId).get();
    expect(conversaDoc.data()?.modoAtendimento).toBe("humano");

    // Nunca cria orçamento/Conta a Receber.
    const orcamentosSnap = await admin.firestore().collection("erp_vr").doc("orcamentos").get().catch(() => ({ exists: false }));
    if (orcamentosSnap.exists) {
      const lista = (orcamentosSnap.data() as { data?: string } | undefined)?.data;
      if (lista) expect(JSON.parse(lista)).toEqual([]);
    }
  });

  test("C. Material sintético/de teste presente no catálogo — nunca listado como alternativa, nunca resolvível por nome explícito (sempre escala, nunca precifica com ele)", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [{ nome: "MDF 3mm (sintético, teste de homologação)", rsm2: 80, comp: 200, larg: 300, custo: 5000 }],
    });
    const from = uniq("5511");
    const context = ctxFor(from);
    await seedPlacaDraft(context.conversationId);
    await preencherBriefingPlacaExcetoMaterial(context);

    const { executeTool } = require("../meta_brain_tools");

    // C.1 — pergunta genérica (cliente ainda não tentou nada): nunca lista o material de teste.
    const askResult = await executeTool("atualizar_qualificacao", { categoria: "placas", customerExplicitlyRequestsCustom: true }, context);
    expect(askResult.data.nextAction).toBe("ASK_MATERIAL");
    expect(askResult.data.questionContext.availableMaterialNames ?? []).not.toEqual(
      expect.arrayContaining([expect.stringContaining("sintético")])
    );

    // C.2 — cliente pede exatamente "ACM branco": o único material da config é o sintético,
    // que nunca conta como alternativa real → escala para humano, nunca sugere o sintético.
    const result = await executeTool(
      "atualizar_qualificacao",
      { categoria: "placas", customerExplicitlyRequestsCustom: true, categoryQualificationSignals: { materialTexto: "ACM branco" } },
      context
    );
    expect(result.data.nextAction).toBe("ESCALATE_MATERIAL_NOT_FOUND");

    // C.3 — mesmo que o cliente peça o material sintético PELO NOME EXATO, nunca resolve
    // (nunca aceito como escolha comercial válida) — continua escalando, nunca precifica.
    const resultNomeExato = await executeTool(
      "atualizar_qualificacao",
      { categoria: "placas", customerExplicitlyRequestsCustom: true, categoryQualificationSignals: { materialTexto: "MDF 3mm (sintético, teste de homologação)" } },
      context
    );
    expect(resultNomeExato.data.nextAction).toBe("ESCALATE_MATERIAL_NOT_FOUND");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.materialId).toBeNull();
  });

  test("D. Cliente aceita uma alternativa real e cadastrada depois de ASK_MATERIAL — atualiza o briefing e segue (nenhuma regressão do fluxo normal)", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [
        { nome: "ACM Branco 3mm", rsm2: 120, comp: 200, larg: 300, custo: 7000 },
        { nome: "MDF 3mm (sintético, teste de homologação)", rsm2: 80, comp: 200, larg: 300, custo: 5000 },
      ],
    });
    const from = uniq("5511");
    const context = ctxFor(from);
    await seedPlacaDraft(context.conversationId);
    await preencherBriefingPlacaExcetoMaterial(context);

    const { executeTool } = require("../meta_brain_tools");
    // Pede algo inexistente — como existe 1 alternativa real (ACM Branco), nunca escala,
    // pergunta normalmente e nunca oferece o material sintético.
    const ask = await executeTool(
      "atualizar_qualificacao",
      { categoria: "placas", customerExplicitlyRequestsCustom: true, categoryQualificationSignals: { materialTexto: "acrílico" } },
      context
    );
    expect(ask.data.nextAction).toBe("ASK_MATERIAL");
    expect(ask.data.questionContext.availableMaterialNames).toEqual(["ACM Branco 3mm"]);

    // Cliente aceita a alternativa real sugerida — resolve e segue normalmente.
    const aceite = await executeTool(
      "atualizar_qualificacao",
      { categoria: "placas", customerExplicitlyRequestsCustom: true, categoryQualificationSignals: { materialTexto: "ACM Branco 3mm" } },
      context
    );
    expect(aceite.data.nextAction).not.toBe("ASK_MATERIAL");
    expect(aceite.data.nextAction).not.toBe("ESCALATE_MATERIAL_NOT_FOUND");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.materialId).toBe("cfg_0");
  });

  test("E. Material informado parcialmente/ambíguo, COM alternativas reais — pergunta de esclarecimento (ASK_MATERIAL), nunca handoff desnecessário", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [
        { nome: "ACM Branco 3mm", rsm2: 120, comp: 200, larg: 300, custo: 7000 },
        { nome: "ACM Preto 3mm", rsm2: 120, comp: 200, larg: 300, custo: 7000 },
      ],
    });
    const from = uniq("5511");
    const context = ctxFor(from);
    await seedPlacaDraft(context.conversationId);
    await preencherBriefingPlacaExcetoMaterial(context);

    const { executeTool } = require("../meta_brain_tools");
    const result = await executeTool(
      "atualizar_qualificacao",
      { categoria: "placas", customerExplicitlyRequestsCustom: true, categoryQualificationSignals: { materialTexto: "ACM" } },
      context
    );
    expect(result.data.nextAction).toBe("ASK_MATERIAL");
    expect(result.data.questionContext.availableMaterialNames).toEqual(expect.arrayContaining(["ACM Branco 3mm", "ACM Preto 3mm"]));

    const { loadCatalogDraft } = require("../catalog_draft");
    const draft = await loadCatalogDraft(context.conversationId);
    expect(draft?.promovidoParaTipo).not.toBe("material_not_found_handoff");
  });

  test("F. Material reconhecido mas sem dados de preço (rsm2/custo ausentes) — segue para validação humana no cálculo, nunca inventa preço", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [{ nome: "ACM Dourado Especial 3mm" }], // reconhecido pelo nome, sem rsm2/custo/comp/larg.
    });
    await fsWrite("orcamentos", []);
    const telCliente = "5516" + String(Date.now()).slice(-9);
    const context = ctxFor(telCliente);
    await seedPlacaDraft(context.conversationId);
    await preencherBriefingPlacaExcetoMaterial(context);

    const { executeTool } = require("../meta_brain_tools");
    const result = await executeTool(
      "atualizar_qualificacao",
      { categoria: "placas", customerExplicitlyRequestsCustom: true, categoryQualificationSignals: { materialTexto: "ACM Dourado Especial" } },
      context
    );
    // Material resolvido (nome reconhecido) — nunca ESCALATE_MATERIAL_NOT_FOUND nem ASK_MATERIAL.
    expect(result.data.nextAction).not.toBe("ASK_MATERIAL");
    expect(result.data.nextAction).not.toBe("ESCALATE_MATERIAL_NOT_FOUND");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.materialId).toBe("cfg_0");
    // Placa nunca tem receita automática (sem geometria em recipes.ts) — sempre
    // validação humana, nunca um preço inventado, confirmando o comportamento
    // pré-existente que esta rodada preserva.
    expect(["CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED", "CONTINUE_CUSTOM_TECHNICAL_BRIEFING", "ASK_PURPOSE"]).toContain(result.data.nextAction);
  });

  test("Validação com o caso real — reproduz a mensagem do 4º teste real ('ACM branco', 2 placas 50x40cm, nome VR Marcas) com o catálogo sintético de homologação real (só o material de teste cadastrado)", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [{ nome: "MDF 3mm (sintético, teste de homologação)", rsm2: 80, comp: 200, larg: 300, custo: 5000 }],
    });
    await fsWrite("orcamentos", []);
    const from = uniq("556299396135");
    const context = ctxFor(from);
    await seedPlacaDraft(context.conversationId);

    const { executeTool } = require("../meta_brain_tools");
    const result = await executeTool(
      "atualizar_qualificacao",
      {
        categoria: "placas",
        customerExplicitlyRequestsCustom: true,
        customDimensions: { larguraCm: 50, alturaCm: 40 },
        quantity: 2,
        categoryQualificationSignals: {
          modeloReferencia: "mandou uma foto da parede",
          temArte: false,
          conteudoDesejado: "nome VR Marcas",
          espessura: "3mm",
          materialTexto: "ACM branco",
        },
      },
      context
    );
    expect(result.ok).toBe(true);
    expect(result.data.nextAction).toBe("ESCALATE_MATERIAL_NOT_FOUND");
    expect(result.data.questionContext.attemptedMaterialText).toBe("ACM branco");
    expect(result.data.questionContext.availableMaterialNames ?? []).not.toEqual(expect.arrayContaining([expect.stringContaining("sintético")]));

    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.dimensions.larguraMm).toBe(500);
    expect(briefing.dimensions.alturaMm).toBe(400);
    expect(briefing.quantity).toBe(2);
    expect(briefing.conteudoDesejado).toBe("nome VR Marcas");
    expect(briefing.materialId).toBeNull();

    const { loadCatalogDraft } = require("../catalog_draft");
    const draft = await loadCatalogDraft(context.conversationId);
    expect(draft?.promovidoParaTipo).toBe("material_not_found_handoff");

    const conversaId = context.conversationId; // mesmo formato de conversaDocId (phoneNumberId__from), nunca exportado.
    const conversaDoc = await admin.firestore().collection("valeria_meta_homolog_conversas").doc(conversaId).get();
    expect(conversaDoc.data()?.modoAtendimento).toBe("humano");

    // Nenhuma Conta a Receber/orçamento criado.
    const orcamentosSnap = await admin.firestore().collection("erp_vr").doc("orcamentos").get();
    const lista = (orcamentosSnap.data() as { data?: string } | undefined)?.data;
    if (lista) expect(JSON.parse(lista)).toEqual([]);
  });
});
