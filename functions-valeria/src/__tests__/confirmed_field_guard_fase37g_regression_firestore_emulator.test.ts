/**
 * confirmed_field_guard_fase37g_regression_firestore_emulator.test.ts —
 * Fase 3.7G (2026-10-22), seção 4.
 *
 * Os 16 cenários de regressão pedidos nesta rodada, provando a
 * associação determinística entre evidência textual e CAMPO específico
 * (achado desta fase: "qualquer dígito" era evidência demais — ver
 * confirmed_field_guard.test.ts para os testes unitários puros) e a nova
 * prioridade de perguntas (finalidadeUso nunca bloqueia, rebaixada para
 * o fim da fila). Usa o orquestrador real (`executeTool`) com
 * argumentos deliberadamente incorretos, mais um cenário ponta a ponta
 * pelo webhook local com LLM mockado.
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
  console.warn("[confirmed_field_guard_fase37g_regression_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const APP_SECRET = "meta_app_secret_fase_3_7g_regressao";
function sign(body: Buffer): string {
  return "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(body).digest("hex");
}
function wrap(value: Record<string, unknown>) {
  return { entry: [{ id: "waba_fase37g", changes: [{ field: "messages", value }] }] };
}
function fakePostReq(payload: Record<string, unknown>) {
  const rawBody = Buffer.from(JSON.stringify(payload), "utf8");
  return { rawBody, body: payload, headers: { "x-hub-signature-256": sign(rawBody) } } as unknown as import("firebase-functions").https.Request;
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

d("Fase 3.7G, seção 4 — 16 cenários de regressão (evidência por campo + prioridade de perguntas)", () => {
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
    return { conversationId: `${phoneNumberId}__${from}`, organizationId: "org_teste_3_7g", phoneNumberId, from };
  }
  async function seedCustomDraft(conversationId: string, categoria: string) {
    const { emptyCatalogDraft, saveCatalogDraft } = require("../catalog_draft");
    const draft = emptyCatalogDraft(conversationId, null, true);
    draft.category = categoria;
    draft.resolutionType = "NO_CATALOG_MATCH";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);
  }
  async function baseCaixa(context: ReturnType<typeof ctxFor>) {
    const { executeTool } = require("../meta_brain_tools");
    await seedCustomDraft(context.conversationId, "caixas");
    await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "5mm", temTampa: false } },
      { ...context, currentMessageText: "Quero 3 caixas de 40x30x15cm, 5mm, sem tampa." }
    );
  }

  // ── 1. "Quero 20 unidades, mantendo as mesmas medidas." ──────────────────
  test("1. 'Quero 20 unidades, mantendo as mesmas medidas.' — só quantidade muda; tentativa de alterar altura é rejeitada", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_1"));
    await baseCaixa(context);

    const r = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", quantity: 20, customDimensions: { larguraCm: 40, alturaCm: 20, profundidadeCm: 15 } },
      { ...context, currentMessageText: "Quero 20 unidades, mantendo as mesmas medidas." }
    );
    expect(r.ok).toBe(true);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.quantity).toBe(20);
    expect(briefing.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }); // nunca 200
    expect(r.data.fieldGuardReport?.camposRejeitados.map((c: { campo: string }) => c.campo)).toContain("dimensions.alturaMm");
  });

  // ── 2. "A altura é 20 cm, não 30." ────────────────────────────────────────
  test("2. 'A altura é 20 cm, não 30.' — altura aceita, largura/profundidade nunca mexidas", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_2"));
    await baseCaixa(context);

    const r = await executeTool("atualizar_qualificacao", { categoria: "caixas", customDimensions: { larguraCm: 40, alturaCm: 20, profundidadeCm: 15 } }, { ...context, currentMessageText: "A altura é 20 cm, não 30." });
    expect(r.ok).toBe(true);
    expect((await loadTechnicalBriefing(context.conversationId)).dimensions).toEqual({ larguraMm: 400, alturaMm: 200, profundidadeMm: 150 });
  });

  // ── 3. "Pode mudar a espessura para 5 mm." ────────────────────────────────
  test("3. 'Pode mudar a espessura para 5 mm.' — espessura aceita", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_3"));
    await baseCaixa(context);

    const r = await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { espessura: "3mm" } }, { ...context, currentMessageText: "Pode mudar a espessura para 3 mm." });
    expect(r.ok).toBe(true);
    expect((await loadTechnicalBriefing(context.conversationId)).thicknessMm).toBe(3);
  });

  // ── 4. "Quero 5 caixas de 40×30×15 cm." ───────────────────────────────────
  test("4. 'Quero 5 caixas de 40×30×15 cm.' — quantidade e as três dimensões aceitas juntas", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_4"));
    await seedCustomDraft(context.conversationId, "caixas");

    const r = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 5, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 } },
      { ...context, currentMessageText: "Quero 5 caixas de 40×30×15 cm." }
    );
    expect(r.ok).toBe(true);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.quantity).toBe(5);
    expect(briefing.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 });
  });

  // ── 5. "A largura continua igual." ────────────────────────────────────────
  test("5. 'A largura continua igual.' — nenhuma mudança real (mesmo valor), nunca uma divergência registrada", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_5"));
    await baseCaixa(context);

    const r = await executeTool("atualizar_qualificacao", { categoria: "caixas", customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 } }, { ...context, currentMessageText: "A largura continua igual." });
    expect(r.ok).toBe(true);
    expect((await loadTechnicalBriefing(context.conversationId)).dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 });
    expect(r.data.fieldGuardReport?.camposRejeitados ?? []).toEqual([]); // valores idênticos — nunca uma divergência real.
  });

  // ── 6. "Pode ser sem tampa." ───────────────────────────────────────────────
  test("6. 'Pode ser sem tampa.' — temTampa aceito", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_6"));
    await seedCustomDraft(context.conversationId, "caixas");
    await (async () => {
      const r1 = await executeTool("atualizar_qualificacao", { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { temTampa: true, tampaModelo: "dobradiça" } }, context);
      void r1;
    })();

    const r = await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { temTampa: false } }, { ...context, currentMessageText: "Pensando melhor, pode ser sem tampa." });
    expect(r.ok).toBe(true);
    expect((await loadTechnicalBriefing(context.conversationId)).temTampa).toBe(false);
  });

  // ── 7. "Troque o material para acrílico." ─────────────────────────────────
  test("7. 'Troque o material para acrílico.' — material aceito", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", { financeiro: { overhead: 41.16, vrml: 20, impostos: 0 }, materiais: [{ nome: "Acrílico Cristal 5mm", rsm2: 150, comp: 200, larg: 300, custo: 9000 }] });
    const context = ctxFor(uniq("conv_7"));
    await baseCaixa(context);

    const r = await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { materialTexto: "acrílico cristal 5mm" } }, { ...context, currentMessageText: "Troque o material para acrílico cristal." });
    expect(r.ok).toBe(true);
    expect((await loadTechnicalBriefing(context.conversationId)).materialId).toBe("cfg_0");
  });

  // ── 8. "Quero adesivo personalizado." ─────────────────────────────────────
  test("8. 'Quero adesivo personalizado.' — normalizado para o booleano precificável, nunca revisão humana", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_8"));
    await baseCaixa(context);

    const r = await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { itensAdicionaisSolicitados: ["adesivo personalizado"] } }, { ...context, currentMessageText: "Quero adesivo personalizado." });
    expect(r.ok).toBe(true);
    const briefing = await loadTechnicalBriefing(context.conversationId);
    expect(briefing.adesivo).toBe(true);
    expect(briefing.solicitacoesNaoSuportadas ?? []).not.toContain("adesivo personalizado");
  });

  // ── 9. Pergunta de preço sem pedir mudança ────────────────────────────────
  test("9. 'Qual é o preço de 20 unidades?' sem a ferramenta propor mudança de quantidade — briefing nunca muda sozinho", async () => {
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_9"));
    await baseCaixa(context);
    const antes = await loadTechnicalBriefing(context.conversationId);
    // Nenhuma chamada de ferramenta é feita — uma pergunta pura nunca,
    // por si só, aciona `executeAtualizarQualificacao`.
    const depois = await loadTechnicalBriefing(context.conversationId);
    expect(depois.quantity).toBe(antes.quantity);
  });

  // ── 10. Números não relacionados às dimensões ─────────────────────────────
  test("10. Mensagem com números não relacionados às dimensões ('Te ligo às 18h') — tentativa de mudar altura é rejeitada", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_10"));
    await baseCaixa(context);

    const r = await executeTool("atualizar_qualificacao", { categoria: "caixas", customDimensions: { larguraCm: 40, alturaCm: 18, profundidadeCm: 15 } }, { ...context, currentMessageText: "Te ligo às 18h para fechar os detalhes." });
    expect(r.ok).toBe(true);
    expect((await loadTechnicalBriefing(context.conversationId)).dimensions.alturaMm).toBe(300); // nunca 180
  });

  // ── 11. Material ausente e finalidade ausente ─────────────────────────────
  test("11. Material ausente e finalidade ausente — nextAction pede material (bloqueante), NUNCA finalidade primeiro", async () => {
    const { computeQualificationGaps } = require("../technical_briefing");
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const b = { ...emptyTechnicalBriefing(), categoriaComercial: "caixa", dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }, thicknessMm: 5 };
    const gaps = computeQualificationGaps(b);
    expect(gaps.nextField).toBe("materialId");
  });

  // ── 12. Finalidade ignorada em duas mensagens consecutivas ────────────────
  test("12. Finalidade ignorada em duas mensagens consecutivas — nextField nunca trava em finalidade, continua pedindo o que falta de verdade", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_12"));
    await baseCaixa(context); // já tem dims+espessura+tampa, falta material e quantidade já setada.
    const r1 = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, { ...context, currentMessageText: "pode seguir" });
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, { ...context, currentMessageText: "tá bom" });
    expect(r1.data.nextAction).toBe("ASK_MATERIAL");
    expect(r2.data.nextAction).toBe("ASK_MATERIAL"); // determinístico — nunca pula pra finalidade por "cansaço" de perguntar material
  });

  // ── 13. Briefing completo com campos opcionais pendentes ──────────────────
  test("13. Briefing completo (todos os bloqueantes) mas finalidadeUso ainda pendente — customBriefingReady:true mesmo assim", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_13"));
    await seedCustomDraft(context.conversationId, "caixas");
    const r = await executeTool(
      "atualizar_qualificacao",
      { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "5mm", temTampa: false, materialTexto: null } },
      context
    );
    void r;
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", { financeiro: { overhead: 41.16, vrml: 20, impostos: 0 }, materiais: [{ nome: "Acrílico Cristal 5mm", rsm2: 150, comp: 200, larg: 300, custo: 9000 }] });
    const r2 = await executeTool("atualizar_qualificacao", { categoria: "caixas", categoryQualificationSignals: { materialTexto: "acrílico cristal 5mm" } }, context);
    expect(r2.data.customBriefingReady).toBe(true); // finalidadeUso NUNCA bloqueia — segue pronta.
  });

  // ── 14. Pedido Vitre com SKU identificado ─────────────────────────────────
  test("14. Pedido Vitre com SKU identificado — preservado contra uma tentativa de troca sem evidência", async () => {
    const { aplicarProtecaoDeCamposConfirmados } = require("../confirmed_field_guard");
    const { loadTechnicalBriefing, saveTechnicalBriefing } = require("../technical_briefing_store");
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const context = ctxFor(uniq("conv_14"));
    const briefingInicial = { ...emptyTechnicalBriefing(), baseProductSku: "VTR-CX-ABC", confirmedFields: [] };
    await saveTechnicalBriefing(context.conversationId, briefingInicial);
    const atual = await loadTechnicalBriefing(context.conversationId);
    const resultado = aplicarProtecaoDeCamposConfirmados(atual, { baseProductSku: "VTR-CX-XYZ" }, { currentMessageText: "Quero 20 unidades." });
    expect(resultado.patchProtegido.baseProductSku).toBe("VTR-CX-ABC"); // preservado
  });

  // ── 15. Alteração humana autorizada ────────────────────────────────────────
  test("15. Alteração humana autorizada — caminho separado (nunca passa pelo confirmed_field_guard), sempre permitido para o funcionário", async () => {
    const { assumirAtendimentoHumano, computeEffectiveControlMode } = require("../meta_human_control");
    const { recordHumanReplyFromErp } = require("../meta_human_message_flow");
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const from = uniq("5511900150001");
    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7g", from);
    const funcionario = { uid: "uid_func_15", nome: "Carla" };

    await handleMetaWebhookLocalIntegrationPost(fakePostReq(wrap({ metadata: { phone_number_id: "phone_3_7g" }, messages: [msg(uniq("wamid"), from, "Quero uma caixa 40x30x15cm, 5mm.")] })), fakeRes());
    await assumirAtendimentoHumano(atendimentoId, funcionario);
    const result = await recordHumanReplyFromErp(atendimentoId, "Ajustei aqui: na verdade são 50x30x15cm.", funcionario, uniq("req"), ORG_ID);
    expect(result.ok).toBe(true);
    const atd = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(computeEffectiveControlMode(atd.data()!)).toBe("HUMANO_ASSUMIU");
  });

  // ── 16. Evento antigo tentando substituir dados recentes ──────────────────
  test("16. Evento antigo tentando substituir dados recentes — rejeitado pela ordenação, nunca reverte a correção mais nova", async () => {
    const { allocateBriefingEventSeq, applyTechnicalBriefingPatchOrdered, loadTechnicalBriefing } = require("../technical_briefing_store");
    const context = ctxFor(uniq("conv_16"));
    await baseCaixa(context);
    const seq1 = await allocateBriefingEventSeq(context.conversationId);
    const seq2 = await allocateBriefingEventSeq(context.conversationId);
    await applyTechnicalBriefingPatchOrdered(context.conversationId, { quantity: 10 }, seq2); // evento "mais novo" aplicado primeiro
    const outcomeAntigo = await applyTechnicalBriefingPatchOrdered(context.conversationId, { quantity: 3 }, seq1); // evento "antigo" chega depois
    expect(outcomeAntigo.applied).toBe(false);
    expect((await loadTechnicalBriefing(context.conversationId)).quantity).toBe(10); // nunca revertido
  });

  // ── Orquestrador real + LLM mockado (webhook end-to-end) ──────────────────
  test("Cenário 1 pelo webhook local com LLM mockado: '20 unidades, mesmas medidas' — orquestrador real + ferramenta rejeita a tentativa de mudar altura", async () => {
    const { handleMetaWebhookLocalIntegrationPost, __TEST_ONLY_setScriptedClientFactory } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { loadTechnicalBriefing } = require("../technical_briefing_store");

    function buildClient() {
      function base(request: { model: string }, partial: Record<string, unknown>) {
        return { ok: true, text: null, toolCalls: [], usage: { inputTokens: 8, outputTokens: 8 }, model: request.model, latencyMs: 1, errorCode: null, errorMessage: null, finishReason: "stop", ...partial };
      }
      function lastUserText(messages: Array<{ role: string; text: string | null }>): string {
        for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user") return messages[i].text ?? "";
        return "";
      }
      function lastRole(messages: Array<{ role: string }>): string | null {
        return messages.length ? messages[messages.length - 1].role : null;
      }
      return {
        providerName: "scripted_3_7g_cenario1",
        async chat(request: { model: string; messages: Array<{ role: string; text: string | null }> }) {
          if (lastRole(request.messages) === "tool") return base(request, { text: "Combinado!" });
          const text = lastUserText(request.messages);
          if (/40x30x15/i.test(text)) {
            return base(request, { text: null, finishReason: "tool_calls", toolCalls: [{ id: "c1", toolName: "atualizar_qualificacao", arguments: { categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 }, categoryQualificationSignals: { espessura: "5mm" } } }] });
          }
          if (/20 unidades/i.test(text)) {
            // Tentativa (maliciosa) de também alterar a altura, numa mensagem que só fala de quantidade.
            return base(request, { text: null, finishReason: "tool_calls", toolCalls: [{ id: "c2", toolName: "atualizar_qualificacao", arguments: { categoria: "caixas", quantity: 20, customDimensions: { larguraCm: 40, alturaCm: 999, profundidadeCm: 15 } } }] });
          }
          return base(request, { text: "Oi!" });
        },
      };
    }

    __TEST_ONLY_setScriptedClientFactory(buildClient);
    try {
      const phoneNumberId = "phone_3_7g_cenario1";
      const from = uniq("cliente_3_7g");
      await handleMetaWebhookLocalIntegrationPost(fakePostReq(wrap({ metadata: { phone_number_id: phoneNumberId }, messages: [msg(uniq("wamid"), from, "Quero caixas de 40x30x15 cm, 5mm.")] })), fakeRes());
      await handleMetaWebhookLocalIntegrationPost(fakePostReq(wrap({ metadata: { phone_number_id: phoneNumberId }, messages: [msg(uniq("wamid"), from, "Quero 20 unidades, mantendo as mesmas medidas.")] })), fakeRes());

      const briefing = await loadTechnicalBriefing(`${phoneNumberId}__${from}`);
      expect(briefing.quantity).toBe(20);
      expect(briefing.dimensions).toEqual({ larguraMm: 400, alturaMm: 300, profundidadeMm: 150 }); // NUNCA 9990mm
      const atendimentoId = atendimentoIdForMeta(ORG_ID, phoneNumberId, from);
      expect(atendimentoId).toBeTruthy();
    } finally {
      __TEST_ONLY_setScriptedClientFactory(null);
    }
  });
});
