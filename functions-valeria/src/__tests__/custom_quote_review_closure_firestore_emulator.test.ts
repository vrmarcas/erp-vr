/**
 * custom_quote_review_closure_firestore_emulator.test.ts — Fase 3.6K/3.6L
 * (2026-10-22).
 *
 * Fase 3.6K: quando o briefing personalizado (caixa/troféu/placa) ficava
 * tecnicamente completo E o backend já tinha acionado a revisão
 * humana/rascunho, `nextAction` continuava `CONTINUE_CUSTOM_TECHNICAL_BRIEFING`
 * genérico — o LLM preenchia esse vácuo de orientação inventando uma
 * pergunta sobre decoração (gravação a laser/impressão UV-serigrafia/
 * vinil adesivo), nenhuma delas pedida pelo backend. Corrigido com um
 * novo `nextAction`.
 *
 * Fase 3.6L: 2 achados reais adicionais, ambos cobertos nesta suíte:
 *  - `CATEGORIA_PARA_RECEITA` nunca resolvia para o canal Meta porque o
 *    description da Tool `atualizar_qualificacao` instruía o LLM a
 *    mandar "caixa" (singular) — a convenção real (mesma de todo o
 *    pipeline legado V1/V2, nunca alterada) é "caixas" (plural).
 *    Corrigido na description + no fixture sintético — esta suíte usa
 *    "caixas" a partir de agora, nunca mais "caixa".
 *  - O único `nextAction` da Fase 3.6K misturava 3 estados comerciais
 *    diferentes: "preço real já calculado, rascunho criado" nunca pode
 *    ser confundido com "sem receita, só revisão humana, nenhum preço"
 *    nem com "algo mudou depois da revisão" (estado F do pedido —
 *    cliente altera espessura/medida/material DEPOIS que um
 *    rascunho/revisão já existia: o backend aciona uma NOVA revisão,
 *    mas NUNCA recria o orçamento automaticamente, pra nunca duplicar
 *    `erp_vr/orcamentos`). Split em 3 `nextAction`:
 *    `CUSTOM_QUOTE_DRAFT_PENDING_REVIEW` / `CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED`
 *    / `CUSTOM_QUOTE_SPEC_CHANGED_AFTER_REVIEW`.
 *
 * Cobre, contra o Firestore Emulator real (via `executeTool`, nunca mock
 * de regra de negócio), os cenários testáveis deterministicamente dos
 * pedidos das Fases 3.6K/3.6L (itens sobre comportamento de texto do LLM
 * — ex. "tenta repetir dados confirmados", "tenta oferecer modalidade não
 * autorizada" — são cobertos em meta_brain_quality_evaluator.test.ts, não
 * aqui, porque são sobre o TEXTO da resposta, não o estado do backend).
 * Os cenários do fluxo CATÁLOGO — VITRE (cliente escolhe SKU, produto
 * Vitre inativo, troca explícita de fluxo) já têm cobertura própria,
 * nunca duplicada aqui: catalog_custom_flow_continuity_firestore_emulator.test.ts,
 * meta_brain_tools_firestore_emulator.test.ts,
 * meta_brain_tools_ask_model_catalog_contract_firestore_emulator.test.ts.
 */
const EMULATOR_HOST8 = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL8 = !!EMULATOR_HOST8;
const d = RUN_REAL8 ? describe : describe.skip;

if (!RUN_REAL8) {
  // eslint-disable-next-line no-console
  console.warn("[custom_quote_review_closure_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Critério de encerramento da qualificação personalizada (Fase 3.6K/3.6L)", () => {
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

  function uniqPhone(seed: string): string {
    // dígitos apenas — findClientMatchesByPhone (meta_identity_bridge.ts)
    // só casa por dígito, nunca por string arbitrária.
    const n = `${Date.now()}${Math.floor(Math.random() * 100000)}`.slice(-10);
    return `55${seed.length.toString().padStart(2, "0")}${n}`;
  }

  /**
   * `erp_vr/clientes` é um ÚNICO documento array-agregado, compartilhado
   * por TODAS as suítes que rodam contra o mesmo Firestore Emulator (ver
   * kv_store.ts — `fsWrite` é sempre overwrite total, nunca merge).
   * `fsWrite("clientes", [só o meu])` apagaria clientes seedados por
   * OUTRAS suítes rodando no mesmo processo/Emulator (achado real desta
   * rodada — ver relatório) — por isso sempre lê e ANEXA, nunca substitui
   * a lista inteira.
   */
  async function seedClienteTeste(id: string, nome: string, tel: string): Promise<void> {
    const { fsRead, fsWrite } = require("../kv_store");
    const atuais = ((await fsRead("clientes")) as Array<{ id: string }>) || [];
    await fsWrite("clientes", [...atuais.filter((c) => c.id !== id), { id, nome, tel }]);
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
    categoria: "caixas",
    quantity: 3,
    customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 },
    customerExplicitlyRequestsCustom: true,
    categoryQualificationSignals: { finalidadeUso: "presente", temTampa: false, materialTexto: "acrílico", espessura: 3 },
  };

  test("1. Cliente fornece todas as especificações de uma vez — chega ao encerramento numa única chamada (sem cadastro confirmado: revisão humana, nenhum preço)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const result = await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, ctxFor(uniqPhone("conv_1")));
    expect(result.data.nextAction).toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED");
    expect(result.data.customQuoteHandoffRequested).toBe(true);
    expect(result.data.customQuoteDraftCreated).toBe(false);
  });

  test("1b. Mesmos dados, mas com cliente de cadastro confirmado (mesma receita 'Caixa' real, nunca reimplementada) — chega a CUSTOM_QUOTE_DRAFT_PENDING_REVIEW com preço calculado pelo motor real, nunca comunicado ao cliente", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { fsRead } = require("../kv_store");
    const phone = uniqPhone("conv_1b");
    await seedClienteTeste("cli_teste_1b", "[TESTE] Cliente Cadastrado", phone);
    const orcamentosAntes = ((await fsRead("orcamentos")) || []).length;
    const result = await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, ctxFor(phone));
    expect(result.data.nextAction).toBe("CUSTOM_QUOTE_DRAFT_PENDING_REVIEW");
    expect(result.data.customQuoteDraftCreated).toBe(true);
    expect(result.data.customQuoteHandoffRequested).toBe(true);
    const orcamentosDepois = (await fsRead("orcamentos")) || [];
    expect(orcamentosDepois.length).toBe(orcamentosAntes + 1);
    const criado = orcamentosDepois[0];
    expect(criado.status).toBe("aguardando"); // FASE 3.6O — status real do ERP, nunca um valor órfão
    expect(criado.revisaoPendente).toBe(true); // nunca "aprovado"/"enviado" — sempre pendente de revisão humana
    expect(criado.marca).toBe("vr"); // mesma coleção/marca do fluxo PERSONALIZADO — VR MARCAS manual, nunca um terceiro destino
    expect(typeof criado.total).toBe("number");
    expect(criado.total).toBeGreaterThan(0); // preço real do motor (quote_core.ts/pricing.ts), nunca inventado — nunca exposto no texto da Valéria (ver meta_brain_prompt.ts)
    expect(criado.num).toMatch(/^\d{6}$/); // FASE 3.6O — mesmo contador atômico/formato do humano (index.html:29697)
    expect(criado.cliente).toBe(criado.nomeCliente); // aliases canônicos presentes
    expect(criado.versoes).toEqual([]);
  });

  test("2. Cliente altera apenas a espessura — isso É uma mudança de especificação real (estado F), espessura atualizada no briefing", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniqPhone("conv_2"));
    await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    // Fase 3.7F — currentMessageText carrega a evidência da correção.
    const r2 = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", categoryQualificationSignals: { espessura: "5 mm" } },
      { ...context, currentMessageText: "Pode ser 5mm em vez de 3mm." }
    );
    // A primeira chamada já tinha acionado revisão humana (sem cadastro
    // confirmado) — mudar a espessura DEPOIS disso é exatamente o estado F
    // do pedido (3.6L), não mais o mesmo estado estável de antes.
    expect(r2.data.nextAction).toBe("CUSTOM_QUOTE_SPEC_CHANGED_AFTER_REVIEW");
    expect((await loadTechnicalBriefing(context.conversationId)).thicknessMm).toBe(5);
  });

  test("3. Cliente não menciona decoração — chega ao encerramento sem nenhum sinal de decoração registrado", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniqPhone("conv_3"));
    const result = await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    expect(result.data.nextAction).toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.adesivo).toBeFalsy();
    expect(briefing.solicitacoesNaoSuportadas ?? []).toEqual([]);
  });

  test("4. Cliente declara explicitamente 'sem decoração' (adesivo/adesivoBranco:false) — mesmo resultado, nunca bloqueia nem exige um campo que não existe", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniqPhone("conv_4"));
    const result = await executeTool(
      "atualizar_qualificacao",
      { ...DADOS_COMPLETOS, categoryQualificationSignals: { ...DADOS_COMPLETOS.categoryQualificationSignals, adesivo: false, adesivoBranco: false } },
      context
    );
    expect(result.data.nextAction).toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED");
  });

  test("5. Cliente solicita gravação — vai para revisão humana (NO_CANONICAL_PRICE_SOURCE), nunca precifica automaticamente, nunca trava em silêncio", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniqPhone("conv_5"));
    const result = await executeTool(
      "atualizar_qualificacao",
      { ...DADOS_COMPLETOS, categoryQualificationSignals: { ...DADOS_COMPLETOS.categoryQualificationSignals, itensAdicionaisSolicitados: ["gravacao"] } },
      context
    );
    expect(result.data.nextAction).toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED");
    expect(result.data.customQuoteHandoffRequested).toBe(true);
    expect(result.data.customQuoteDraftCreated).toBe(false); // nunca cria orçamento automático com item sem fonte de preço
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.solicitacoesNaoSuportadas).toContain("gravacao");
  });

  test("6. Cliente pede um adicional sem fórmula de preço (divisórias) — mesmo tratamento de revisão humana", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniqPhone("conv_6"));
    const result = await executeTool(
      "atualizar_qualificacao",
      { ...DADOS_COMPLETOS, categoryQualificationSignals: { ...DADOS_COMPLETOS.categoryQualificationSignals, itensAdicionaisSolicitados: ["divisorias"] } },
      context
    );
    expect(result.data.nextAction).toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED");
    expect(result.data.customQuoteDraftCreated).toBe(false);
  });

  test("7. Cliente diz 'pode seguir assim' (categoryQualificationSignals vazio) — NUNCA interpretado como 'sem decoração', nada muda", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniqPhone("conv_7"));
    await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    const antes = await loadTechnicalBriefing(context.conversationId);
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: {} }, context);
    expect(r2.data.nextAction).toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED");
    const depois = await loadTechnicalBriefing(context.conversationId);
    expect(depois.thicknessMm).toBe(antes.thicknessMm);
    expect(depois.temTampa).toBe(antes.temTampa);
    expect(depois.adesivo).toBe(antes.adesivo); // nunca virou "false" por causa de uma frase genérica
  });

  test("8. Cliente fornece o nome depois — identificação funciona junto com o encerramento, nunca um bloqueia o outro", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniqPhone("conv_8"));
    await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas", clientStatedFirstName: "Fernanda" }, context);
    expect(r2.data.nextAction).toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED");
    expect(r2.data.nameIdentification.firstName).toBe("Fernanda");
    expect(r2.data.nameIdentification.origem).toBe("CLIENTE_CONVERSA");
  });

  test("9. Nenhum campo técnico obrigatório permanece faltante — computeQualificationGaps confirma nextField:null exatamente quando o encerramento aparece", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const { computeQualificationGaps } = require("../technical_briefing");
    const context = ctxFor(uniqPhone("conv_9"));
    const result = await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(computeQualificationGaps(briefing).nextField).toBeNull();
    expect(result.data.nextAction).toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED");
  });

  test("10. Orçamento exige revisão humana — handoff sempre acionado, rascunho automático NUNCA forçado sem regra de preço válida", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniqPhone("conv_10"));
    const result = await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    expect(result.data.customQuoteHandoffRequested).toBe(true);
    expect(result.data.customQuoteDraftCreated).toBe(false); // nunca cria orçamento automático quando falta uma regra de preço válida
  });

  test("11. Chamada repetida com os mesmos dados (idempotência) — nunca duplica efeito nem perde o estado já confirmado", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniqPhone("conv_11"));
    await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);
    const r3 = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);
    expect(r2.data.nextAction).toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED");
    expect(r3.data.nextAction).toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED");
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.quantity).toBe(3);
    expect(briefing.thicknessMm).toBe(3);
  });

  test("12. FASE 3.6L — estado F: cliente altera espessura DEPOIS que o rascunho de orçamento já tinha sido criado — nova revisão acionada, orçamento NUNCA duplicado", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { fsRead } = require("../kv_store");
    const phone = uniqPhone("conv_12");
    await seedClienteTeste("cli_teste_12", "[TESTE] Cliente 12", phone);
    const context = ctxFor(phone);

    const r1 = await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    expect(r1.data.nextAction).toBe("CUSTOM_QUOTE_DRAFT_PENDING_REVIEW"); // pré-requisito: já existe rascunho real
    const orcamentosAntes = ((await fsRead("orcamentos")) || []).length;

    // Fase 3.7F — currentMessageText carrega a evidência da correção.
    const r2 = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", categoryQualificationSignals: { espessura: "5mm" } },
      { ...context, currentMessageText: "Pode ser 5mm em vez de 3mm." }
    );
    expect(r2.data.nextAction).toBe("CUSTOM_QUOTE_SPEC_CHANGED_AFTER_REVIEW");
    expect(r2.data.customQuoteDraftCreated).toBe(false); // nunca cria um SEGUNDO rascunho/orçamento automaticamente
    expect(r2.data.customQuoteHandoffRequested).toBe(true); // mas uma nova revisão humana foi acionada

    const orcamentosDepois = (await fsRead("orcamentos")) || [];
    expect(orcamentosDepois.length).toBe(orcamentosAntes); // NUNCA duplica erp_vr/orcamentos

    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    expect((await loadTechnicalBriefing(context.conversationId)).thicknessMm).toBe(5); // o briefing reflete a mudança real, mesmo sem recriar o orçamento
  });

  test("13. FASE 3.6L — estado F: repetir a MESMA mudança de novo não deveria acionar uma revisão diferente a cada chamada (requestId determinístico por fingerprint)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const phone = uniqPhone("conv_13");
    await seedClienteTeste("cli_teste_13", "[TESTE] Cliente 13", phone);
    const context = ctxFor(phone);
    await executeTool("atualizar_qualificacao", DADOS_COMPLETOS, context);
    // Fase 3.7F — currentMessageText carrega a evidência da correção.
    const ctxComEvidencia = { ...context, currentMessageText: "Pode ser 5mm em vez de 3mm." };
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { espessura: "5mm" } }, ctxComEvidencia);
    const r3 = await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { espessura: "5mm" } }, ctxComEvidencia);
    expect(r2.data.nextAction).toBe("CUSTOM_QUOTE_SPEC_CHANGED_AFTER_REVIEW");
    // Fingerprint não mudou entre r2 e r3 (mesma espessura já registrada) — r3 não é uma NOVA mudança, volta ao estado estável de revisão já solicitada.
    expect(r3.data.nextAction).not.toBe("CUSTOM_QUOTE_SPEC_CHANGED_AFTER_REVIEW");
  });

  describe("Regressão — placas e troféus alcançam o encerramento corretamente (nunca regredido pelas Fases 3.6K/3.6L)", () => {
    test("Troféu — sempre handoff humano (ALWAYS_HUMAN_TROFEU), nextAction vira CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED uma vez que modelo/tamanho/quantidade são informados", async () => {
      const { executeTool } = require("../meta_brain_tools");
      const context = ctxFor(uniqPhone("conv_trofeu_closure"));
      await executeTool("atualizar_qualificacao", { categoria: "trofeus", categoryQualificationSignals: { modeloReferencia: "troféu dourado, taça" } }, context);
      const result = await executeTool("atualizar_qualificacao", { categoria: "trofeus", quantity: 5, categoryQualificationSignals: { trofeuTamanhoDesejado: "médio, 30cm" } }, context);
      expect(result.data.nextAction).toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED"); // troféu nunca precifica automaticamente — ver ALWAYS_HUMAN_TROFEU
      expect(result.data.customQuoteHandoffRequested).toBe(true);
      expect(result.data.customQuoteDraftCreated).toBe(false);
    });

    test("Placa — segue pedindo os campos pendentes (ASK_*) antes de chegar ao encerramento, nunca pula etapa", async () => {
      const { executeTool } = require("../meta_brain_tools");
      const context = ctxFor(uniqPhone("conv_placa_closure"));
      const r1 = await executeTool("atualizar_qualificacao", { categoria: "placas", customDimensions: { larguraCm: 60, alturaCm: 40 } }, context);
      expect(r1.data.nextAction).not.toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED"); // ainda falta finalidade/arte/material/espessura/quantidade
      expect(r1.data.nextAction).not.toBe("CUSTOM_QUOTE_DRAFT_PENDING_REVIEW");

      const r2 = await executeTool(
        "atualizar_qualificacao",
        { categoria: "placas", quantity: 2, categoryQualificationSignals: { finalidadeUso: "identificação", temArte: false, conteudoDesejado: "logo da empresa", materialTexto: "acrílico", espessura: 3 } },
        context
      );
      // Placa nunca tem receita/geometria automatizada (recipes.ts não cobre placa) — sempre revisão humana, nunca rascunho automático.
      expect(r2.data.nextAction).toBe("CUSTOM_QUOTE_HUMAN_REVIEW_REQUIRED");
      expect(r2.data.customQuoteDraftCreated).toBe(false);
    });
  });
});
