/**
 * custom_quote_review_closure_firestore_emulator.test.ts — Fase 3.6K
 * (2026-10-22).
 *
 * Achado real da auditoria do Piloto 03 (executado com OpenAI real):
 * quando o briefing personalizado (caixa/troféu/placa) ficava
 * tecnicamente completo E o backend já tinha acionado a revisão
 * humana/rascunho, `nextAction` continuava `CONTINUE_CUSTOM_TECHNICAL_BRIEFING`
 * genérico — o LLM preenchia esse vácuo de orientação inventando uma
 * pergunta sobre decoração (gravação a laser/impressão UV-serigrafia/
 * vinil adesivo), nenhuma delas pedida pelo backend. Corrigido com o
 * novo `nextAction: "REQUEST_CUSTOM_QUOTE_REVIEW"`.
 *
 * Cobre, contra o Firestore Emulator real (via `executeTool`, nunca
 * mock de regra de negócio), os 10 cenários testáveis deterministicamente
 * (itens 11/12 do pedido do usuário são comportamento de LLM — cobertos
 * em meta_brain_quality_evaluator.test.ts) + regressão em placas/troféus.
 */
const EMULATOR_HOST8 = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL8 = !!EMULATOR_HOST8;
const d = RUN_REAL8 ? describe : describe.skip;

if (!RUN_REAL8) {
  // eslint-disable-next-line no-console
  console.warn("[custom_quote_review_closure_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("REQUEST_CUSTOM_QUOTE_REVIEW — critério de encerramento da qualificação personalizada (Fase 3.6K)", () => {
  jest.setTimeout(20000); // 1ª conexão ao Emulator (cold start) pode passar do default de 5s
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

  beforeEach(async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [{ nome: "Acrílico Cristal 3mm", rsm2: 150, comp: 200, larg: 300, custo: 9000 }],
    });
  });

  const DADOS_COMPLETOS = {
    categoria: "caixa",
    quantity: 3,
    customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 },
    customerExplicitlyRequestsCustom: true,
    categoryQualificationSignals: { finalidadeUso: "presente", temTampa: false, materialTexto: "acrílico", espessura: 3 },
  };

  test("1. Cliente fornece todas as especificações de uma vez — chega a REQUEST_CUSTOM_QUOTE_REVIEW numa única chamada", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const result = await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, ctxFor(uniq("conv_1")));
    expect(result.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
    expect(result.data.customQuoteHandoffRequested).toBe(true);
  });

  test("2. Cliente altera apenas a espessura — permanece em REQUEST_CUSTOM_QUOTE_REVIEW, espessura atualizada", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_2"));
    await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixa", categoryQualificationSignals: { espessura: "5 mm" } }, context);
    expect(r2.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
    expect((await loadTechnicalBriefing(context.conversationId)).thicknessMm).toBe(5);
  });

  test("3. Cliente não menciona decoração — chega a REQUEST_CUSTOM_QUOTE_REVIEW sem nenhum sinal de decoração registrado", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_3"));
    const result = await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    expect(result.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.adesivo).toBeFalsy();
    expect(briefing.solicitacoesNaoSuportadas ?? []).toEqual([]);
  });

  test("4. Cliente declara explicitamente 'sem decoração' (adesivo/adesivoBranco:false) — mesmo resultado, nunca bloqueia nem exige um campo que não existe", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_4"));
    const result = await executeTool(
      "atualizar_qualificacao",
      { ...DADOS_COMPLETOS, categoryQualificationSignals: { ...DADOS_COMPLETOS.categoryQualificationSignals, adesivo: false, adesivoBranco: false } },
      context
    );
    expect(result.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
  });

  test("5. Cliente solicita gravação — vai para revisão humana (NO_CANONICAL_PRICE_SOURCE), nunca precifica automaticamente, mas ainda assim REQUEST_CUSTOM_QUOTE_REVIEW (nunca trava em silêncio)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_5"));
    const result = await executeTool(
      "atualizar_qualificacao",
      { ...DADOS_COMPLETOS, categoryQualificationSignals: { ...DADOS_COMPLETOS.categoryQualificationSignals, itensAdicionaisSolicitados: ["gravacao"] } },
      context
    );
    expect(result.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
    expect(result.data.customQuoteHandoffRequested).toBe(true);
    expect(result.data.customQuoteDraftCreated).toBe(false); // nunca cria orçamento automático com item sem fonte de preço
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.solicitacoesNaoSuportadas).toContain("gravacao");
  });

  test("6. Cliente pede um adicional sem fórmula de preço (divisórias) — mesmo tratamento de revisão humana", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_6"));
    const result = await executeTool(
      "atualizar_qualificacao",
      { ...DADOS_COMPLETOS, categoryQualificationSignals: { ...DADOS_COMPLETOS.categoryQualificationSignals, itensAdicionaisSolicitados: ["divisorias"] } },
      context
    );
    expect(result.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
    expect(result.data.customQuoteDraftCreated).toBe(false);
  });

  test("7. Cliente diz 'pode seguir assim' (categoryQualificationSignals vazio) — NUNCA interpretado como 'sem decoração', nada muda", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_7"));
    await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    const antes = await loadTechnicalBriefing(context.conversationId);
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixa", categoryQualificationSignals: {} }, context);
    expect(r2.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
    const depois = await loadTechnicalBriefing(context.conversationId);
    expect(depois.thicknessMm).toBe(antes.thicknessMm);
    expect(depois.temTampa).toBe(antes.temTampa);
    expect(depois.adesivo).toBe(antes.adesivo); // nunca virou "false" por causa de uma frase genérica
  });

  test("8. Cliente fornece o nome depois — identificação funciona junto com REQUEST_CUSTOM_QUOTE_REVIEW, nunca um bloqueia o outro", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_8"));
    await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixa", clientStatedFirstName: "Fernanda" }, context);
    expect(r2.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
    expect(r2.data.nameIdentification.firstName).toBe("Fernanda");
    expect(r2.data.nameIdentification.origem).toBe("CLIENTE_CONVERSA");
  });

  test("9. Nenhum campo técnico obrigatório permanece faltante — computeQualificationGaps confirma nextField:null exatamente quando REQUEST_CUSTOM_QUOTE_REVIEW aparece", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const { computeQualificationGaps } = require("../technical_briefing");
    const context = ctxFor(uniq("conv_9"));
    const result = await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(computeQualificationGaps(briefing).nextField).toBeNull();
    expect(result.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
  });

  test("10. Orçamento exige revisão humana — handoff sempre acionado, rascunho automático NUNCA forçado sem regra de preço válida", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_10"));
    const result = await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    expect(result.data.customQuoteHandoffRequested).toBe(true);
    expect(result.data.customQuoteDraftCreated).toBe(false); // nunca cria orçamento automático quando falta uma regra de preço válida
  });

  test("11. Chamada repetida com os mesmos dados (idempotência) — REQUEST_CUSTOM_QUOTE_REVIEW nunca duplica efeito nem perde o estado já confirmado", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_11"));
    await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixa" }, context);
    const r3 = await executeTool("atualizar_qualificacao", { categoria: "caixa" }, context);
    expect(r2.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
    expect(r3.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.quantity).toBe(3);
    expect(briefing.thicknessMm).toBe(3);
  });

  describe("Regressão — placas e troféus alcançam REQUEST_CUSTOM_QUOTE_REVIEW corretamente (nunca regredido pela Fase 3.6K)", () => {
    test("Troféu — sempre handoff humano (ALWAYS_HUMAN_TROFEU), nextAction vira REQUEST_CUSTOM_QUOTE_REVIEW uma vez que modelo/tamanho/quantidade são informados", async () => {
      const { executeTool } = require("../meta_brain_tools");
      const context = ctxFor(uniq("conv_trofeu_closure"));
      await executeTool("atualizar_qualificacao", { categoria: "trofeus", categoryQualificationSignals: { modeloReferencia: "troféu dourado, taça" } }, context);
      const result = await executeTool("atualizar_qualificacao", { categoria: "trofeus", quantity: 5, categoryQualificationSignals: { trofeuTamanhoDesejado: "médio, 30cm" } }, context);
      expect(result.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
      expect(result.data.customQuoteHandoffRequested).toBe(true);
    });

    test("Placa — segue pedindo os campos pendentes (ASK_*) antes de chegar a REQUEST_CUSTOM_QUOTE_REVIEW, nunca pula etapa", async () => {
      const { executeTool } = require("../meta_brain_tools");
      const context = ctxFor(uniq("conv_placa_closure"));
      const r1 = await executeTool("atualizar_qualificacao", { categoria: "placas", customDimensions: { larguraCm: 60, alturaCm: 40 } }, context);
      expect(r1.data.nextAction).not.toBe("REQUEST_CUSTOM_QUOTE_REVIEW"); // ainda falta finalidade/arte/material/espessura/quantidade

      const r2 = await executeTool(
        "atualizar_qualificacao",
        { categoria: "placas", quantity: 2, categoryQualificationSignals: { finalidadeUso: "identificação", temArte: false, conteudoDesejado: "logo da empresa", materialTexto: "acrílico", espessura: 3 } },
        context
      );
      expect(r2.data.nextAction).toBe("REQUEST_CUSTOM_QUOTE_REVIEW");
    });
  });
});
