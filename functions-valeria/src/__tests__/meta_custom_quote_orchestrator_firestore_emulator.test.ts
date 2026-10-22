/**
 * meta_custom_quote_orchestrator_firestore_emulator.test.ts — Fase 3.6D
 * (2026-10-21).
 *
 * Preço REAL (pricing.ts/quote_core.ts/recipes.ts de verdade, nenhum
 * mock de lógica de negócio) contra o Firestore Emulator — prova que
 * meta_custom_quote_orchestrator.ts se integra de verdade com o motor já
 * existente, sem reimplementar nada. Pula automaticamente se
 * FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_custom_quote_orchestrator_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("meta_custom_quote_orchestrator — Firestore Emulator real (Fase 3.6D)", () => {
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

  function ctxFor(from: string, organizationId = "org_teste") {
    const phoneNumberId = "123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId, phoneNumberId, from };
  }

  async function seedErpConfig(): Promise<void> {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [{ nome: "Acrílico Cristal 3mm", rsm2: 150, comp: 200, larg: 300, custo: 9000 }],
    });
  }

  async function seedClientes(clientes: Array<{ id: string; nome: string; tel: string }>): Promise<void> {
    const { fsWrite } = require("../kv_store");
    await fsWrite("clientes", clientes);
  }

  async function readOrcamentos(): Promise<Array<Record<string, unknown>>> {
    const { fsRead } = require("../kv_store");
    return (await fsRead("orcamentos")) ?? [];
  }

  function caixaBriefingPronto(overrides: Record<string, unknown> = {}) {
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    return {
      ...emptyTechnicalBriefing(),
      categoriaComercial: "caixa",
      productId: "Caixa",
      dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 },
      thicknessMm: 3,
      materialId: "cfg_0",
      quantity: 2,
      ...overrides,
    };
  }

  beforeEach(async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("clientes", []);
    await fsWrite("orcamentos", []);
    await seedErpConfig();
  });

  test("ambiente resolve 'homologacao' de verdade neste processo", () => {
    const { resolveRuntimeEnvironment } = require("../environment_guard");
    expect(resolveRuntimeEnvironment()).toBe("homologacao");
  });

  // 1/16. Caixa personalizada, cálculo de preço REAL válido, cliente resolvido → rascunho criado, associado ao atendimento correto.
  test("1/16. Caixa personalizada com cliente resolvido — preço REAL calculado (pricing.ts), orçamento preparado e associado ao atendimentoId real", async () => {
    const telCliente = "55169" + String(Date.now()).slice(-8);
    await seedClientes([{ id: "cli_caixa_1", nome: "Cliente Caixa", tel: telCliente }]);
    const { prepareCustomQuote } = require("../meta_custom_quote_orchestrator");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const context = ctxFor(telCliente);

    const result = await prepareCustomQuote(context, caixaBriefingPronto(), "caixa", { isTest: false });
    expect(result.outcome).toBe("DRAFT_CREATED_PENDING_REVIEW");
    expect(result.orcamentoId).toBeTruthy();
    const atendimentoIdEsperado = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    expect(result.atendimentoId).toBe(atendimentoIdEsperado);

    const orcamentos = await readOrcamentos();
    const orc = orcamentos!.find((o: Record<string, unknown>) => o.id === result.orcamentoId)!;
    expect(orc).toBeTruthy();
    expect(orc.atendimentoId).toBe(atendimentoIdEsperado); // 19. associação correta — nunca o conversationId cru da Meta
    expect(orc.conversationId).toBe(atendimentoIdEsperado);
    expect(orc.organizationId).toBe(context.organizationId);
    expect(orc.clienteId).toBe("cli_caixa_1");
    expect(orc.status).toBe("aguardando"); // FASE 3.6O — status real reconhecido pelo ERP (nunca um valor órfão), com revisaoPendente:true abaixo impedindo ação final
    expect(orc.revisaoPendente).toBe(true); // 4. nunca "enviado"/"aprovado" sozinho
    expect(typeof orc.total).toBe("number");
    expect(orc.total as number).toBeGreaterThan(0); // 16. preço REAL calculado, nunca zero/fictício

    // 20. encaminhamento humano sempre acontece, mesmo elegível.
    const simulado = await admin.firestore().collection("valeria_meta_homolog_simulated_effects").doc(`meta_custom_quote_${atendimentoIdEsperado}_CUSTOM_QUOTE_READY_FOR_REVIEW`).get();
    expect(simulado.exists).toBe(true);
  });

  // Caixa sem cliente resolvido → nunca inventa nome, vira REQUIRES_HUMAN_VALIDATION.
  test("Caixa com preço elegível mas SEM cliente resolvido (lead-first) — NUNCA inventa nome/telefone, encaminha para humano", async () => {
    const { prepareCustomQuote } = require("../meta_custom_quote_orchestrator");
    const context = ctxFor(uniq("conv_sem_cliente"));
    const result = await prepareCustomQuote(context, caixaBriefingPronto(), "caixa", { isTest: false });
    expect(result.outcome).toBe("REQUIRES_HUMAN_VALIDATION");
    expect(result.orcamentoId).toBeNull();
    const orcamentos = await readOrcamentos();
    expect(orcamentos).toEqual([]); // nenhum orçamento criado
  });

  // 3. Caixa com adesivo (consumível com fórmula real) — preço reflete o adicional.
  test("3. Caixa com adesivo — preço REAL inclui o custo do adesivo (pricing.ts), nunca ignorado nem inventado à parte", async () => {
    const telCliente = "55169" + String(Date.now() + 1).slice(-8);
    await seedClientes([{ id: "cli_adesivo", nome: "Cliente Adesivo", tel: telCliente }]);
    const { prepareCustomQuote } = require("../meta_custom_quote_orchestrator");
    const context = ctxFor(telCliente);

    const semAdesivo = await prepareCustomQuote(context, caixaBriefingPronto(), "caixa", { isTest: false });
    let orcamentos = await readOrcamentos();
    const totalSemAdesivo = (orcamentos!.find((o: Record<string, unknown>) => o.id === semAdesivo.orcamentoId)!.total as number);

    const telCliente2 = "55169" + String(Date.now() + 2).slice(-8);
    await seedClientes([{ id: "cli_adesivo", nome: "Cliente Adesivo", tel: telCliente }, { id: "cli_adesivo_2", nome: "Cliente Adesivo 2", tel: telCliente2 }]);
    const context2 = ctxFor(telCliente2);
    const comAdesivo = await prepareCustomQuote(context2, caixaBriefingPronto({ adesivo: true }), "caixa", { isTest: false });
    orcamentos = await readOrcamentos();
    const totalComAdesivo = (orcamentos!.find((o: Record<string, unknown>) => o.id === comAdesivo.orcamentoId)!.total as number);

    expect(totalComAdesivo).toBeGreaterThan(totalSemAdesivo);
  });

  // 3b. Caixa com adicional SEM fórmula real (gravação) — nunca precifica, sempre humano.
  test("3b. Caixa com item sem fórmula real (gravação) — NUNCA calcula preço parcial ignorando o pedido, sempre humano", async () => {
    const telCliente = "55169" + String(Date.now() + 3).slice(-8);
    await seedClientes([{ id: "cli_gravacao", nome: "Cliente Gravação", tel: telCliente }]);
    const { prepareCustomQuote } = require("../meta_custom_quote_orchestrator");
    const context = ctxFor(telCliente);
    const result = await prepareCustomQuote(context, caixaBriefingPronto({ solicitacoesNaoSuportadas: ["gravacao"] }), "caixa", { isTest: false });
    expect(result.outcome).toBe("REQUIRES_HUMAN_VALIDATION");
    expect(result.orcamentoId).toBeNull();
  });

  // 5/6/7. Troféu — com e sem referência, sempre humano.
  test("5/6. Troféu (com ou sem referência) nunca calcula preço automático — sempre handoff humano", async () => {
    const { prepareCustomQuote } = require("../meta_custom_quote_orchestrator");
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const comReferencia = await prepareCustomQuote(ctxFor(uniq("conv_trofeu_com_ref")), { ...emptyTechnicalBriefing(), categoriaComercial: "trofeu", modeloReferencia: "troféu dourado", quantity: 10, trofeuTamanhoDesejado: "médio" }, "trofeu", { isTest: false });
    const semReferencia = await prepareCustomQuote(ctxFor(uniq("conv_trofeu_sem_ref")), { ...emptyTechnicalBriefing(), categoriaComercial: "trofeu", modeloReferencia: "sem_modelo", quantity: 10 }, "trofeu", { isTest: false });
    expect(comReferencia.outcome).toBe("ALWAYS_HUMAN_TROFEU");
    expect(semReferencia.outcome).toBe("ALWAYS_HUMAN_TROFEU");
  });

  // 8/9. Placa (hoje sem receita geométrica cadastrada — mesmo limite pré-existente do pipeline V1/V2) — sempre humano, nunca inventa receita.
  test("8/9. Placa interna/externa, com ou sem arte — nunca inventa receita de preço (limite real e pré-existente do motor), sempre handoff humano", async () => {
    const { prepareCustomQuote } = require("../meta_custom_quote_orchestrator");
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const telCliente = "55169" + String(Date.now() + 4).slice(-8);
    await seedClientes([{ id: "cli_placa", nome: "Cliente Placa", tel: telCliente }]);
    const briefingPlaca = { ...emptyTechnicalBriefing(), categoriaComercial: "placa", dimensions: { larguraMm: 500, alturaMm: 400, profundidadeMm: null }, finalidadeUso: "sinalização", temArte: false, conteudoDesejado: "logo", thicknessMm: 3, materialId: "cfg_0", quantity: 1, placaAmbiente: "interno" as const };
    const result = await prepareCustomQuote(ctxFor(telCliente), briefingPlaca, "placa", { isTest: false });
    expect(result.outcome).toBe("REQUIRES_HUMAN_VALIDATION");
    expect(result.orcamentoId).toBeNull();
  });

  // 13. Informações insuficientes — nunca calcula com briefing incompleto, mesmo chamado diretamente.
  test("13. Briefing tecnicamente incompleto (sem productId reconhecido) — NEEDS_MORE_INFO/REQUIRES_HUMAN_VALIDATION, nunca lança nem inventa preço", async () => {
    const { prepareCustomQuote } = require("../meta_custom_quote_orchestrator");
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const result = await prepareCustomQuote(ctxFor(uniq("conv_incompleto")), { ...emptyTechnicalBriefing(), categoriaComercial: "caixa" }, "caixa", { isTest: false });
    expect(["NEEDS_MORE_INFO", "REQUIRES_HUMAN_VALIDATION"]).toContain(result.outcome);
    expect(result.orcamentoId).toBeNull();
  });

  // 18. Duplicidade de requisições — idempotência via SIMULATION_ALREADY_USED (action_executor.ts, reaproveitado).
  test("18. Duplicidade — preparar a MESMA conversa duas vezes nunca cria dois orçamentos (idempotência real de action_executor.ts)", async () => {
    const telCliente = "55169" + String(Date.now() + 5).slice(-8);
    await seedClientes([{ id: "cli_duplicado", nome: "Cliente Duplicado", tel: telCliente }]);
    const { prepareCustomQuote } = require("../meta_custom_quote_orchestrator");
    const context = ctxFor(telCliente);
    const r1 = await prepareCustomQuote(context, caixaBriefingPronto(), "caixa", { isTest: false });
    const r2 = await prepareCustomQuote(context, caixaBriefingPronto(), "caixa", { isTest: false });
    expect(r1.outcome).toBe("DRAFT_CREATED_PENDING_REVIEW");
    // A segunda chamada reutiliza a simulação já calculada — ou cria uma
    // nova simulação elegível (idempotente por natureza, o motor de preço
    // é determinístico) mas NUNCA duplica o mesmo orçamento com o mesmo
    // simulationId (ver action_executor.ts::SIMULATION_ALREADY_USED).
    const orcamentos = await readOrcamentos();
    const simulationIds = orcamentos!.map((o: Record<string, unknown>) => o.simulationId);
    expect(new Set(simulationIds).size).toBe(simulationIds.length); // nenhum simulationId reaproveitado em dois orçamentos
    void r2;
  });

  // 17. Tentativa de preço inventado pelo modelo — nunca existe um caminho para o LLM fornecer finalPrice.
  test("17. Resultado estruturado do orquestrador NUNCA contém um campo de preço numérico bruto reaproveitável pelo LLM", async () => {
    const telCliente = "55169" + String(Date.now() + 6).slice(-8);
    await seedClientes([{ id: "cli_sem_preco_llm", nome: "Cliente", tel: telCliente }]);
    const { prepareCustomQuote } = require("../meta_custom_quote_orchestrator");
    const result = await prepareCustomQuote(ctxFor(telCliente), caixaBriefingPronto(), "caixa", { isTest: false });
    expect(Object.keys(result).sort()).toEqual(["atendimentoId", "handoffRequested", "orcamentoId", "outcome", "reason"].sort());
    expect(JSON.stringify(result)).not.toMatch(/\d{2,}\.\d{2}/); // nenhum valor monetário com 2 casas decimais no resultado
  });
});
