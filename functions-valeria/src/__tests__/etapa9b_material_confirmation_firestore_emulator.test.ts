/**
 * etapa9b_material_confirmation_firestore_emulator.test.ts — Etapa 9B
 * (2026-10-27).
 *
 * ACHADO REAL (Etapa 9A, cenário "caixa personalizada"): a Valéria
 * perguntou "Você confirma MDF 6 mm para essa caixa?" mesmo o cliente já
 * tendo dito "em MDF de 6 mm" sem ambiguidade. Causa raiz real (Etapa 9B,
 * investigação): `erp_vr/erp_config` não existe no projeto
 * `erp-vrmarcas-cia-interna` — `resolveMaterialId` (technical_briefing.ts)
 * SEMPRE retorna `null` ali, corretamente (fail-closed, nunca aproxima um
 * material que não existe). O problema real era que `ASK_MATERIAL`
 * sempre devolvia `questionContext: {}`, então o LLM não tinha nenhum
 * sinal de que o material citado NÃO foi aceito — mesma classe de
 * problema já corrigida para `ASK_MODEL` na Fase 3.6H.2. Esta suíte
 * prova a correção com um catálogo de materiais REAL semeado no Firestore
 * Emulator (nunca presumindo ambiguidade sem provar com dados reais).
 */
const EMULATOR_HOST_ETAPA9B = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA9B = !!EMULATOR_HOST_ETAPA9B;
const dEtapa9b = RUN_REAL_ETAPA9B ? describe : describe.skip;

if (!RUN_REAL_ETAPA9B) {
  // eslint-disable-next-line no-console
  console.warn("[etapa9b_material_confirmation_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

function uniqEtapa9b(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

dEtapa9b("Etapa 9B — questionContext de ASK_MATERIAL nunca mais vazio quando um material foi tentado e não resolveu", () => {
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

  async function seedCaixaDraft(conversationId: string) {
    const { emptyCatalogDraft, saveCatalogDraft } = require("../catalog_draft");
    const draft = emptyCatalogDraft(conversationId, null, true);
    draft.category = "caixas";
    draft.resolutionType = "NO_CATALOG_MATCH";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);
  }

  test("1. Caixa com dimensões completas e material INEQUÍVOCO (único na config) — materialId resolvido de verdade, nextAction NUNCA fica em ASK_MATERIAL", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [{ nome: "Acrílico Cristal 3mm", rsm2: 150, comp: 200, larg: 300, custo: 9000 }],
    });
    const { executeTool } = require("../meta_brain_tools");
    const from = uniqEtapa9b("5511");
    const context = ctxFor(from);
    await seedCaixaDraft(context.conversationId);

    const result = await executeTool(
      "atualizar_qualificacao",
      {
        categoria: "caixas",
        customerExplicitlyRequestsCustom: true,
        quantity: 2,
        customDimensions: { larguraCm: 20, alturaCm: 15, profundidadeCm: 10 },
        categoryQualificationSignals: { materialTexto: "acrílico cristal", espessura: "3mm" },
      },
      context
    );
    expect(result.ok).toBe(true);
    expect(result.data.nextAction).not.toBe("ASK_MATERIAL");

    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.materialId).toBe("cfg_0");
  });

  test("2. Material e espessura informados SEM ambiguidade na MESMA mensagem das dimensões — resolve de primeira, mesmo com atual.thicknessMm ainda null antes desta chamada", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [
        { nome: "MDF 3mm", rsm2: 80, comp: 200, larg: 300, custo: 5000 },
        { nome: "MDF 6mm", rsm2: 100, comp: 200, larg: 300, custo: 7000 },
        { nome: "MDF 9mm", rsm2: 120, comp: 200, larg: 300, custo: 9000 },
      ],
    });
    const { executeTool } = require("../meta_brain_tools");
    const from = uniqEtapa9b("5511");
    const context = ctxFor(from);
    await seedCaixaDraft(context.conversationId);

    // Replica literalmente a mensagem real da Etapa 9A: dimensões + "MDF de 6 mm" na MESMA chamada.
    const result = await executeTool(
      "atualizar_qualificacao",
      {
        categoria: "caixas",
        customerExplicitlyRequestsCustom: true,
        customDimensions: { larguraCm: 20, alturaCm: 15, profundidadeCm: 10 },
        categoryQualificationSignals: { materialTexto: "MDF", espessura: "6mm" },
      },
      context
    );
    expect(result.ok).toBe(true);
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.materialId).toBe("cfg_1"); // "MDF 6mm" — resolvido por desempate de espessura, nunca ambíguo de verdade
    expect(result.data.nextAction).not.toBe("ASK_MATERIAL");
  });

  test("3. Material genuinamente AMBÍGUO (duas linhas diferentes com a MESMA espessura — a espessura informada não desempata) — ASK_MATERIAL com attemptedMaterialText e availableMaterialNames preenchidos com nomes REAIS", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [
        { nome: "MDF Cru 6mm", rsm2: 80, comp: 200, larg: 300, custo: 5000 },
        { nome: "MDF Branco 6mm", rsm2: 100, comp: 200, larg: 300, custo: 7000 },
      ],
    });
    const { executeTool } = require("../meta_brain_tools");
    const from = uniqEtapa9b("5511");
    const context = ctxFor(from);
    await seedCaixaDraft(context.conversationId);

    // thicknessMm (6mm) fica satisfeito por ambas as linhas — a espessura
    // sozinha nunca desempata entre "Cru"/"Branco", então continua
    // genuinamente ambíguo mesmo com o desempate da Etapa 9B.
    const result = await executeTool(
      "atualizar_qualificacao",
      {
        categoria: "caixas",
        customerExplicitlyRequestsCustom: true,
        customDimensions: { larguraCm: 20, alturaCm: 15, profundidadeCm: 10 },
        categoryQualificationSignals: { materialTexto: "MDF", espessura: "6mm" },
      },
      context
    );
    expect(result.ok).toBe(true);
    expect(result.data.nextAction).toBe("ASK_MATERIAL");
    expect(result.data.questionContext.attemptedMaterialText).toBe("MDF");
    expect(result.data.questionContext.availableMaterialNames).toEqual(expect.arrayContaining(["MDF Cru 6mm", "MDF Branco 6mm"]));

    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.materialId).toBeNull(); // nunca aproxima
  });

  test("4. Material CONTRADITÓRIO/inexistente no catálogo (reproduz o incidente real: 'MDF' quando a config não tem nenhum MDF) — ASK_MATERIAL expõe o texto tentado e as opções reais existentes, NUNCA trata como aceito", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [{ nome: "Compensado Naval 10mm", rsm2: 90, comp: 200, larg: 300, custo: 6000 }],
    });
    const { executeTool } = require("../meta_brain_tools");
    const from = uniqEtapa9b("5511");
    const context = ctxFor(from);
    await seedCaixaDraft(context.conversationId);

    const result = await executeTool(
      "atualizar_qualificacao",
      {
        categoria: "caixas",
        customerExplicitlyRequestsCustom: true,
        customDimensions: { larguraCm: 20, alturaCm: 15, profundidadeCm: 10 },
        categoryQualificationSignals: { materialTexto: "MDF", espessura: "6mm" },
      },
      context
    );
    expect(result.ok).toBe(true);
    expect(result.data.nextAction).toBe("ASK_MATERIAL");
    expect(result.data.questionContext.attemptedMaterialText).toBe("MDF");
    expect(result.data.questionContext.availableMaterialNames).toEqual(["Compensado Naval 10mm"]);

    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.materialId).toBeNull();
  });

  test("5. Config de materiais totalmente VAZIA (reproduz exatamente o ambiente erp-vrmarcas-cia-interna) — nenhum material real para oferecer, backend escala para revisão humana em vez de perguntar sem ter nada honesto para sugerir (rodada 'fechar o fluxo de material não cadastrado', 2026-12-04 — antes desta rodada, era ASK_MATERIAL com availableMaterialNames:null)", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", { financeiro: { overhead: 41.16, vrml: 20, impostos: 0 }, materiais: [] });
    const { executeTool } = require("../meta_brain_tools");
    const from = uniqEtapa9b("5511");
    const context = ctxFor(from);
    await seedCaixaDraft(context.conversationId);

    const result = await executeTool(
      "atualizar_qualificacao",
      {
        categoria: "caixas",
        customerExplicitlyRequestsCustom: true,
        customDimensions: { larguraCm: 20, alturaCm: 15, profundidadeCm: 10 },
        categoryQualificationSignals: { materialTexto: "MDF", espessura: "6mm" },
      },
      context
    );
    expect(result.data.nextAction).toBe("ESCALATE_MATERIAL_NOT_FOUND");
    expect(result.data.questionContext.attemptedMaterialText).toBe("MDF");

    const { loadCatalogDraft } = require("../catalog_draft");
    const draft = await loadCatalogDraft(context.conversationId);
    expect(draft?.promovido).toBe(true);
    expect(draft?.promovidoParaTipo).toBe("material_not_found_handoff");
  });

  test("6. Terceira mensagem (finalidade) após material resolvido — histórico/briefing preservado entre chamadas, nunca re-perguntado o que já foi confirmado", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [{ nome: "MDF 6mm", rsm2: 100, comp: 200, larg: 300, custo: 7000 }],
    });
    const { executeTool } = require("../meta_brain_tools");
    const from = uniqEtapa9b("5511");
    const context = ctxFor(from);
    await seedCaixaDraft(context.conversationId);

    await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customerExplicitlyRequestsCustom: true, categoryQualificationSignals: {} },
      context
    );
    await executeTool(
      "atualizar_qualificacao",
      {
        categoria: "caixas",
        customDimensions: { larguraCm: 20, alturaCm: 15, profundidadeCm: 10 },
        categoryQualificationSignals: { materialTexto: "MDF", espessura: "6mm" },
      },
      context
    );
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefingAntes = await loadTechnicalBriefing(context.conversationId);
    expect(briefingAntes.materialId).toBe("cfg_0");
    expect(briefingAntes.dimensions.larguraMm).toBe(200);

    const result3 = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", categoryQualificationSignals: { finalidadeUso: "guardar joias" } },
      context
    );
    expect(result3.ok).toBe(true);
    const briefingDepois = await loadTechnicalBriefing(context.conversationId);
    // Dimensões/material da chamada anterior continuam intactos — nunca perdidos/re-perguntados.
    expect(briefingDepois.materialId).toBe("cfg_0");
    expect(briefingDepois.dimensions.larguraMm).toBe(200);
    expect(briefingDepois.finalidadeUso).toBe("guardar joias");
  });
});
