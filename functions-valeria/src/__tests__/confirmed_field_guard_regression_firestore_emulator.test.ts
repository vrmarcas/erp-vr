/**
 * confirmed_field_guard_regression_firestore_emulator.test.ts — Fase 3.7F
 * (2026-10-22), seção 7.
 *
 * Os 16 cenários de regressão pedidos pela rodada, reproduzindo o achado
 * real do Piloto Integrado 01 (dimensões invertidas por um LLM real,
 * relatório preservado em
 * `src/__fixtures__/piloto_integrado_01_fernanda_evidence_2026-10-22.json`)
 * e provando que `confirmed_field_guard.ts` protege o briefing
 * INDEPENDENTEMENTE do comportamento do modelo — os clientes LLM usados
 * aqui são determinísticos/roteirizados com argumentos deliberadamente
 * incorretos em vários cenários (nunca uma chamada real à OpenAI).
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
import * as crypto from "crypto";
import { VALERIA_META_ORGANIZATION_ID } from "../meta_brain_execution_context";

const ORG_ID = VALERIA_META_ORGANIZATION_ID;
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[confirmed_field_guard_regression_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const APP_SECRET = "meta_app_secret_fase_3_7f_regressao";

function sign(body: Buffer): string {
  return "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(body).digest("hex");
}
function wrap(value: Record<string, unknown>) {
  return { entry: [{ id: "waba_fase37f", changes: [{ field: "messages", value }] }] };
}
function fakePostReq(payload: Record<string, unknown>, opts: { signed?: boolean } = { signed: true }) {
  const rawBody = Buffer.from(JSON.stringify(payload), "utf8");
  const headers: Record<string, string> = {};
  if (opts.signed !== false) headers["x-hub-signature-256"] = sign(rawBody);
  return { rawBody, body: payload, headers } as unknown as import("firebase-functions").https.Request;
}
function fakeRes() {
  const res: { statusCode: number | null; body: unknown; status: jest.Mock; send: jest.Mock; json: jest.Mock } = {
    statusCode: null, body: null, status: jest.fn(), send: jest.fn(), json: jest.fn(),
  };
  res.status.mockImplementation((code: number) => { res.statusCode = code; return res; });
  res.send.mockImplementation((body: unknown) => { res.body = body; return res; });
  res.json.mockImplementation((body: unknown) => { res.body = body; return res; });
  return res;
}
function msg(id: string, from: string, text: string) {
  return { id, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } };
}

d("Fase 3.7F, seção 7 — 16 cenários de regressão do confirmed_field_guard.ts", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");

  beforeAll(async () => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    process.env.META_APP_SECRET = APP_SECRET;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
  function ctxFor(from: string) {
    const phoneNumberId = "123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId: "org_teste_3_7f", phoneNumberId, from };
  }
  async function seedCustomDraft(conversationId: string, categoria: string) {
    const { emptyCatalogDraft, saveCatalogDraft } = require("../catalog_draft");
    const draft = emptyCatalogDraft(conversationId, null, true);
    draft.category = categoria;
    draft.resolutionType = "NO_CATALOG_MATCH";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);
  }
  async function lerAtendimento(atendimentoId: string) {
    const snap = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    return snap.exists ? snap.data()! : null;
  }

  // ── 1. Pedido inicial de 40×30×15 cm ────────────────────────────────────
  test("1. Pedido inicial de 40×30×15 cm — gravado corretamente, nenhum campo ainda confirmado então nada é protegido", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_1"));
    await seedCustomDraft(context.conversationId, "caixas");

    const r = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "3mm", temTampa: false } },
      { ...context, currentMessageText: "Bom dia! Quero três caixas personalizadas de acrílico de 40x30x15 cm, com 3 mm, sem tampa." }
    );
    expect(r.ok).toBe(true);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 });
    expect(briefing.thicknessMm).toBe(3);
  });

  // ── 2. Alteração de espessura 3→5mm ──────────────────────────────────────
  test("2. Alteração de espessura 3→5mm — correção legítima com evidência na mensagem é aceita", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_2"));
    await seedCustomDraft(context.conversationId, "caixas");
    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "3mm" } }, context);

    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { espessura: "5mm" } }, { ...context, currentMessageText: "Na verdade, pode ser 5 mm." });
    expect(r2.ok).toBe(true);
    expect((await loadTechnicalBriefing(context.conversationId)).thicknessMm).toBe(5);
  });

  // ── 3. Pedido de adesivo SEM mudança dimensional ─────────────────────────
  test("3. Pedido de adesivo sem mudança dimensional — dimensões/espessura preservadas, adesivo normalizado para o booleano precificável", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_3"));
    await seedCustomDraft(context.conversationId, "caixas");
    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "5mm" } }, { ...context, currentMessageText: "40x30x15cm, 5mm" });

    const r2 = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", categoryQualificationSignals: { itensAdicionaisSolicitados: ["adesivo personalizado"] } },
      { ...context, currentMessageText: "Ah, uma última coisa: queria com adesivo personalizado também." }
    );
    expect(r2.ok).toBe(true);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }); // preservado
    expect(briefing.thicknessMm).toBe(5); // preservado
    expect(briefing.adesivo).toBe(true); // normalizado, nunca "não suportado"
    expect(briefing.solicitacoesNaoSuportadas ?? []).not.toContain("adesivo personalizado");
  });

  // ── 4. Tentativa do LLM de inverter altura/profundidade ──────────────────
  test("4. Tentativa do LLM de inverter altura/profundidade (achado real do Piloto Integrado 01) — REJEITADA, valores anteriores preservados", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_4"));
    await seedCustomDraft(context.conversationId, "caixas");
    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "5mm" } }, { ...context, currentMessageText: "40x30x15cm, 5mm" });

    // Reprodução EXATA do achado real: cliente só fala de adesivo (zero
    // dígitos/evidência dimensional), mas o "LLM" (argumentos
    // deliberadamente incorretos, nunca uma chamada real) reenvia
    // customDimensions com altura/profundidade trocadas.
    const r2 = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customDimensions: { larguraCm: 40, alturaCm: 15, profundidadeCm: 30 }, categoryQualificationSignals: { itensAdicionaisSolicitados: ["adesivo personalizado"] } },
      { ...context, currentMessageText: "Ah, uma última coisa: queria com adesivo personalizado também." }
    );
    expect(r2.ok).toBe(true);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }); // NUNCA invertido
    expect(r2.data.fieldGuardReport?.camposRejeitados.map((c: { campo: string }) => c.campo).sort()).toEqual(["dimensions.alturaMm", "dimensions.profundidadeMm"]);
  });

  // ── 5. Correção explícita legítima da altura ─────────────────────────────
  test("5. Correção explícita legítima da altura — aceita quando a mensagem atual traz evidência", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_5"));
    await seedCustomDraft(context.conversationId, "caixas");
    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 } }, context);

    const r2 = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customDimensions: { larguraCm: 40, alturaCm: 35, profundidadeCm: 15 } },
      { ...context, currentMessageText: "Na verdade a altura precisa ser 35cm." }
    );
    expect(r2.ok).toBe(true);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.dimensions).toEqual({ larguraMm: 400, alturaMm: 350, profundidadeMm: 150 });
  });

  // ── 6. Correção explícita legítima da profundidade ───────────────────────
  test("6. Correção explícita legítima da profundidade — aceita quando a mensagem atual traz evidência", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_6"));
    await seedCustomDraft(context.conversationId, "caixas");
    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 } }, context);

    const r2 = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 20 } },
      { ...context, currentMessageText: "A profundidade na verdade é 20cm." }
    );
    expect(r2.ok).toBe(true);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 200 });
  });

  // ── 7. Alteração ambígua ──────────────────────────────────────────────────
  // Fase 3.7G, seção 2 — endurecido: "quando a alteração for ambígua,
  // preserve o valor confirmado e registre a divergência". Um número
  // solto, sem a palavra do campo nem um padrão de medida completo, NÃO
  // é mais evidência suficiente (achado da própria Fase 3.7G: "qualquer
  // dígito no texto" era evidência DEMAIS — ver "Quero 20 unidades,
  // mantendo as mesmas medidas." no cenário 1 do pedido).
  test("7. Alteração ambígua (número solto, sem a palavra do campo nem padrão de medida) — REJEITADA, valor confirmado preservado, divergência registrada", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_7"));
    await seedCustomDraft(context.conversationId, "caixas");
    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 } }, context);

    // Mensagem ambígua: tem um dígito, mas nunca diz "altura" nem traz um padrão NxNxN.
    const r2 = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customDimensions: { larguraCm: 40, alturaCm: 35, profundidadeCm: 15 } },
      { ...context, currentMessageText: "Acho que era uns 35 mesmo." }
    );
    expect(r2.ok).toBe(true);
    expect((await loadTechnicalBriefing(context.conversationId)).dimensions.alturaMm).toBe(300); // preservado, nunca a troca ambígua
    expect(r2.data.fieldGuardReport?.camposRejeitados.map((c: { campo: string }) => c.campo)).toContain("dimensions.alturaMm");
  });

  // ── 8. Mensagem antiga chegando depois ────────────────────────────────────
  test("8. Mensagem antiga chegando depois (fora de ordem) — rejeitada pela ordenação (briefingEventSeq), nunca reverte a correção mais nova", async () => {
    const { handleMetaWebhookLocalIntegrationPost, __TEST_ONLY_setScriptedClientFactory } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const from = uniq("5511900080001");
    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7f", from);

    const r1 = await handleMetaWebhookLocalIntegrationPost(
      fakePostReq(wrap({ metadata: { phone_number_id: "phone_3_7f" }, messages: [msg(uniq("wamid"), from, "Quero 3 caixas de 40x30x15cm, 3mm, sem tampa.")] })),
      fakeRes()
    );
    void r1;
    const r2 = await handleMetaWebhookLocalIntegrationPost(
      fakePostReq(wrap({ metadata: { phone_number_id: "phone_3_7f" }, messages: [msg(uniq("wamid"), from, "Na verdade pode ser 5mm.")] })),
      fakeRes()
    );
    void r2;
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const briefingAposCorrecao = await loadTechnicalBriefing(`phone_3_7f__${from}`);
    expect(briefingAposCorrecao.thicknessMm).toBe(5);

    // Evento ATRASADO com a instrução antiga (3mm) — eventSeq menor que o já aplicado.
    const { allocateBriefingEventSeq, applyTechnicalBriefingPatchOrdered } = require("../technical_briefing_store");
    void allocateBriefingEventSeq;
    const outcome = await applyTechnicalBriefingPatchOrdered(`phone_3_7f__${from}`, { thicknessMm: 3 }, 1); // seq 1, já superado
    expect(outcome.applied).toBe(false);
    expect((await loadTechnicalBriefing(`phone_3_7f__${from}`)).thicknessMm).toBe(5); // nunca reverteu
    __TEST_ONLY_setScriptedClientFactory(null);
  });

  // ── 9. Retry do mesmo evento ───────────────────────────────────────────────
  test("9. Retry do mesmo evento (webhook duplicado) — nunca processa 2x, nunca duplica mensagem/resposta", async () => {
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta, ATENDIMENTOS_COL, MENSAGENS_SUBCOL } = require("../meta_identity_bridge");
    const from = uniq("5511900090001");
    const wamid = uniq("wamid_retry");
    const payload = wrap({ metadata: { phone_number_id: "phone_3_7f" }, messages: [msg(wamid, from, "Quero uma caixa 20x20x10cm, 3mm.")] });

    await handleMetaWebhookLocalIntegrationPost(fakePostReq(payload), fakeRes());
    await handleMetaWebhookLocalIntegrationPost(fakePostReq(payload), fakeRes()); // MESMO wamid — retry

    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7f", from);
    const msgsSnap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).collection(MENSAGENS_SUBCOL).where("actorType", "==", "customer").get();
    expect(msgsSnap.size).toBe(1); // nunca duplicou a mensagem do cliente
  });

  // ── 10. Funcionário alterando especificação ───────────────────────────────
  test("10. Funcionário alterando especificação via resposta humana — caminho SEPARADO do confirmed_field_guard (nunca passa por ele, é texto livre para o cliente)", async () => {
    const { assumirAtendimentoHumano, computeEffectiveControlMode } = require("../meta_human_control");
    const { recordHumanReplyFromErp } = require("../meta_human_message_flow");
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const from = uniq("5511900100001");
    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7f", from);
    const funcionario = { uid: "uid_func_10", nome: "Ana" };

    await handleMetaWebhookLocalIntegrationPost(fakePostReq(wrap({ metadata: { phone_number_id: "phone_3_7f" }, messages: [msg(uniq("wamid"), from, "Quero uma caixa 20x20x10cm.")] })), fakeRes());
    await assumirAtendimentoHumano(atendimentoId, funcionario);
    const result = await recordHumanReplyFromErp(atendimentoId, "Na verdade são 25x20x10cm, já ajusto aqui no sistema.", funcionario, uniq("req"), ORG_ID);
    expect(result.ok).toBe(true); // a mensagem humana é só texto livre ao cliente — o AJUSTE real do briefing (se necessário) é uma ação administrativa separada, fora do escopo de confirmed_field_guard.ts (que só protege chamadas de ferramenta do LLM).
    const atd = await lerAtendimento(atendimentoId);
    expect(computeEffectiveControlMode(atd!)).toBe("HUMANO_ASSUMIU");
  });

  // ── 11. IA retomando após intervenção humana ──────────────────────────────
  test("11. IA retomando após intervenção humana — volta a responder normalmente, guard continua ativo na retomada", async () => {
    const { assumirAtendimentoHumano, devolverAtendimentoParaIa } = require("../meta_human_control");
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const from = uniq("5511900110001");
    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7f", from);
    const funcionario = { uid: "uid_func_11", nome: "Beto" };

    await handleMetaWebhookLocalIntegrationPost(fakePostReq(wrap({ metadata: { phone_number_id: "phone_3_7f" }, messages: [msg(uniq("wamid"), from, "Quero 3 caixas de 40x30x15cm, 5mm.")] })), fakeRes());
    await assumirAtendimentoHumano(atendimentoId, funcionario);
    await devolverAtendimentoParaIa(atendimentoId, funcionario);
    const r = await handleMetaWebhookLocalIntegrationPost(fakePostReq(wrap({ metadata: { phone_number_id: "phone_3_7f" }, messages: [msg(uniq("wamid"), from, "Pode ser 5mm mesmo, confirmado.")] })), fakeRes());
    void r;
    const briefing = await loadTechnicalBriefing(`phone_3_7f__${from}`);
    expect(briefing.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }); // preservado na retomada
  });

  // ── 12. Adicional com preço suportado ─────────────────────────────────────
  test("12. Adicional com preço suportado (adesivo explícito) — marcado como precificável, nunca como revisão humana", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_12"));
    await seedCustomDraft(context.conversationId, "caixas");
    const r = await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, categoryQualificationSignals: { adesivo: true } }, context);
    expect(r.ok).toBe(true);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.adesivo).toBe(true);
    expect(briefing.solicitacoesNaoSuportadas ?? []).toEqual([]);
  });

  // ── 13. Adicional que exige revisão ───────────────────────────────────────
  test("13. Adicional que exige revisão humana (gravação, sem fórmula de preço) — registrado para revisão, nunca precificado sozinho", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_13"));
    await seedCustomDraft(context.conversationId, "caixas");
    const r = await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, categoryQualificationSignals: { itensAdicionaisSolicitados: ["gravacao"] } }, context);
    expect(r.ok).toBe(true);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.solicitacoesNaoSuportadas).toContain("gravacao");
  });

  // ── 14. Produto Vitre com SKU confirmado ──────────────────────────────────
  test("14. Produto Vitre com SKU confirmado — preservado; uma mudança de SKU sem evidência textual é rejeitada", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing, saveTechnicalBriefing } = require("../technical_briefing_store");
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const context = ctxFor(uniq("conv_14"));
    const briefingInicial = { ...emptyTechnicalBriefing(), baseProductSku: "VTR-CX-001", confirmedFields: [] };
    await saveTechnicalBriefing(context.conversationId, briefingInicial);
    await seedCustomDraft(context.conversationId, "caixas");

    // Tentativa de trocar o SKU sem nenhuma evidência na mensagem atual.
    const protecao = require("../confirmed_field_guard").aplicarProtecaoDeCamposConfirmados(
      await loadTechnicalBriefing(context.conversationId),
      { baseProductSku: "VTR-CX-999" },
      { currentMessageText: "Ah, mais uma coisa." }
    );
    expect(protecao.patchProtegido.baseProductSku).toBe("VTR-CX-001"); // preservado
    expect(protecao.divergencias.map((d: { campo: string }) => d.campo)).toContain("baseProductSku");
  });

  // ── 15. Pergunta obrigatória ainda sem resposta ───────────────────────────
  test("15. Pergunta obrigatória ainda sem resposta (materialId) — nextAction continua pedindo o campo bloqueante, nunca finge que está pronto", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_15"));
    await seedCustomDraft(context.conversationId, "caixas");
    const r = await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "5mm", temTampa: false, finalidadeUso: "presente" } }, context);
    expect(r.ok).toBe(true);
    expect(r.data.customBriefingReady).toBe(false); // materialId ainda falta — nunca "pronto" sem ele.
  });

  // ── 16. Pergunta repetida sem progresso comercial ─────────────────────────
  test("16. Pergunta repetida sem progresso comercial — nextField determinístico e estável quando nada muda (nunca regride nem avança sozinho)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_16"));
    await seedCustomDraft(context.conversationId, "caixas");
    await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 } }, context);

    const r1 = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, { ...context, currentMessageText: "pode seguir" });
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, { ...context, currentMessageText: "tá bom" });
    // Mesma pergunta pendente nas duas chamadas — comportamento determinístico documentado (Fase 3.7F, seção 5: a ordem de prioridade é do backend, nunca da formulação do LLM).
    expect(r1.data.questionContext).toEqual(r2.data.questionContext);
  });
});
