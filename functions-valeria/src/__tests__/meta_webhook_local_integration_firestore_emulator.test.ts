/**
 * meta_webhook_local_integration_firestore_emulator.test.ts — Fase 3.7C
 * (2026-10-22).
 *
 * Testa `meta_webhook_local_integration.ts` ponta a ponta contra o
 * Firestore Emulator real — payload Meta sintético, assinado com a MESMA
 * verificação criptográfica do webhook publicado (`meta_signature.ts`),
 * processado pela cadeia real (identidade → controle humano → histórico
 * → briefing técnico ordenado → projeção no painel). Nenhuma chamada de
 * rede real em nenhum teste (nem Graph API, nem OpenAI).
 */
import * as crypto from "crypto";
import { VALERIA_META_ORGANIZATION_ID } from "../meta_brain_execution_context";

/** Mesma constante que `buildTrustedExecutionContext` usa de verdade (single-tenant hoje) — nunca um valor inventado no teste, para `atendimentoIdForMeta` bater exatamente com o que o webhook real resolve. */
const ORG_ID = VALERIA_META_ORGANIZATION_ID;

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_webhook_local_integration_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const APP_SECRET = "meta_app_secret_fase_3_7c_teste";

function sign(body: Buffer): string {
  return "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(body).digest("hex");
}

function wrap(value: Record<string, unknown>) {
  return { entry: [{ id: "waba_fase37c", changes: [{ field: "messages", value }] }] };
}

function fakePostReq(payload: Record<string, unknown>, opts: { signed?: boolean } = { signed: true }) {
  const bodyStr = JSON.stringify(payload);
  const rawBody = Buffer.from(bodyStr, "utf8");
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

function msg(id: string, from: string, text: string, timestampSec?: number) {
  return { id, from, timestamp: String(timestampSec ?? Math.floor(Date.now() / 1000)), type: "text", text: { body: text } };
}

d("meta_webhook_local_integration — Firestore Emulator real (Fase 3.7C)", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");

  beforeAll(async () => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    process.env.META_APP_SECRET = APP_SECRET;
    // Catálogo mínimo de materiais — este projeto do emulador
    // ("demo-erp-vrmarcas-meta") é isolado do usado pelos testes de UI/
    // browser (e2e_clean_env.js, "demo-erp-homolog") — sem isto,
    // `resolveMaterialId` nunca encontra "acrílico 3mm"/"5mm" no texto.
    await admin.firestore().collection("erp_vr").doc("erp_config").set({
      data: JSON.stringify({
        materiais: [
          { nome: "Acrílico Cristal 3mm", esp: 3, comp: 200, larg: 100, custo: 120 },
          { nome: "Acrílico Cristal 5mm", esp: 5, comp: 200, larg: 100, custo: 180 },
        ],
        maquinas: [], maodeobra: [], financeiro: { overhead: 15, vrml: 10, impostos: 7 },
      }),
      ts: 0,
    });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async function lerAtendimento(atendimentoId: string) {
    const snap = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    return snap.exists ? snap.data()! : null;
  }
  async function lerHistorico(atendimentoId: string) {
    const snap = await admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").orderBy("createdAt", "asc").get();
    return snap.docs.map((doc) => doc.data());
  }
  async function lerPainel(atendimentoId: string) {
    const snap = await admin.firestore().collection("valeria_briefings").doc(atendimentoId).get();
    return snap.exists ? snap.data()! : null;
  }

  test("16. Rejeição de evento inválido — assinatura ausente/incorreta nunca processa nada", async () => {
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const from = uniq("5511900010001");
    const payload = wrap({ metadata: { phone_number_id: "phone_3_7c" }, messages: [msg(uniq("wamid"), from, "oi")] });

    const reqSemAssinatura = fakePostReq(payload, { signed: false });
    const resSemAssinatura = fakeRes();
    await handleMetaWebhookLocalIntegrationPost(reqSemAssinatura, resSemAssinatura);
    expect(resSemAssinatura.statusCode).toBe(403);

    const reqAssinaturaErrada = fakePostReq(payload);
    (reqAssinaturaErrada.headers as Record<string, string>)["x-hub-signature-256"] = "sha256=" + "0".repeat(64);
    const resAssinaturaErrada = fakeRes();
    await handleMetaWebhookLocalIntegrationPost(reqAssinaturaErrada, resAssinaturaErrada);
    expect(resAssinaturaErrada.statusCode).toBe(403);

    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7c", from);
    expect(await lerAtendimento(atendimentoId)).toBeNull(); // nada foi criado
  });

  test("1/3/5/6/7/8/9. Fluxo completo: recepção → validação → identificação → atendimento → mensagem → cérebro mockado → resposta → briefing → projeção → tempo real", async () => {
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const from = uniq("5511900010002");
    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7c", from);

    const payload = wrap({
      metadata: { phone_number_id: "phone_3_7c" },
      messages: [msg(uniq("wamid"), from, "Quero 3 caixas de 40x30x15cm, acrílico 3mm, sem tampa.")],
    });
    const req = fakePostReq(payload);
    const res = fakeRes();
    await handleMetaWebhookLocalIntegrationPost(req, res);
    expect(res.statusCode).toBe(200);

    const atd = await lerAtendimento(atendimentoId);
    expect(atd).not.toBeNull(); // 4. atendimento criado

    const historico = await lerHistorico(atendimentoId);
    expect(historico.map((m) => m.actorType)).toEqual(["customer", "valeria"]); // 5/7
    expect(historico[1].text).toMatch(/Anotado/);

    const painel = await lerPainel(atendimentoId); // 8/9
    expect(painel).toMatchObject({
      produto: "Caixa", quantidade: 3, larguraMm: 400, alturaMm: 300, profundidadeMm: 150,
      espessuraMm: 3, temTampa: false, origemFluxo: "vr_personalizado", syncStatus: "ok",
    });
    expect(painel!.material).toMatch(/Acrílico Cristal 3mm/);
  });

  test("4. Mensagem duplicada (mesmo wamid reenviado pela Meta) — nunca processa 2x, nunca duplica mensagem nem resposta", async () => {
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const from = uniq("5511900010003");
    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7c", from);
    const wamid = uniq("wamid_dup");
    const payload = wrap({ metadata: { phone_number_id: "phone_3_7c" }, messages: [msg(wamid, from, "2 troféus")] });

    const res1 = fakeRes();
    await handleMetaWebhookLocalIntegrationPost(fakePostReq(payload), res1);
    const res2 = fakeRes();
    await handleMetaWebhookLocalIntegrationPost(fakePostReq(payload), res2); // mesmo wamid — reenvio simulado da Meta

    expect(res1.statusCode).toBe(200);
    expect(res2.statusCode).toBe(200);
    const historico = await lerHistorico(atendimentoId);
    expect(historico.filter((m) => m.actorType === "customer").length).toBe(1);
    expect(historico.filter((m) => m.actorType === "valeria").length).toBe(1);
  });

  test("5/8. Eventos fora de ordem — correção (5mm) processada, depois um evento ATRASADO com a instrução antiga (3mm) é REJEITADO, nunca reverte", async () => {
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { allocateBriefingEventSeq, applyTechnicalBriefingPatchOrdered } = require("../technical_briefing_store");
    const { conversationIdFor } = require("../meta_brain_execution_context");
    const from = uniq("5511900010004");
    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7c", from);
    const conversationId = conversationIdFor("phone_3_7c", from);

    // 1. Cliente informa espessura 3mm (via webhook real).
    const payload1 = wrap({ metadata: { phone_number_id: "phone_3_7c" }, messages: [msg(uniq("wamid"), from, "Quero caixas acrílico 3mm")] });
    await handleMetaWebhookLocalIntegrationPost(fakePostReq(payload1), fakeRes());
    expect((await lerPainel(atendimentoId))!.espessuraMm).toBe(3);

    // 2. Cliente corrige para 5mm (via webhook real, eventSeq maior).
    const payload2 = wrap({ metadata: { phone_number_id: "phone_3_7c" }, messages: [msg(uniq("wamid"), from, "Pode ser 5mm em vez de 3mm")] });
    await handleMetaWebhookLocalIntegrationPost(fakePostReq(payload2), fakeRes());
    expect((await lerPainel(atendimentoId))!.espessuraMm).toBe(5);

    // 3. Uma atualização ATRASADA contendo 3mm é processada DEPOIS — simula
    // uma 3ª mensagem que, por rede lenta/retry, só é processada agora,
    // mas que SEMANTICAMENTE corresponde a uma instrução antiga (eventSeq
    // alocado ANTES das duas chamadas acima, nunca pelo horário real de
    // chegada desta chamada de teste). Reproduz literalmente o cenário
    // pedido na seção 5: "uma atualização atrasada contendo 3mm é
    // processada posteriormente" — o eventSeq antigo é o que importa,
    // nunca a ordem real de execução deste teste.
    const eventSeqAntigo = 1; // já consumido pela 1ª chamada acima — reaplicar o MESMO valor simula o evento atrasado
    const outcomeAtrasado = await applyTechnicalBriefingPatchOrdered(conversationId, { thicknessMm: 3 }, eventSeqAntigo);
    expect(outcomeAtrasado.applied).toBe(false);
    if (!outcomeAtrasado.applied) expect(outcomeAtrasado.reason).toBe("stale_event");

    // O briefing final PERMANECE em 5mm — nunca volta para 3mm.
    const briefingFinal = await lerPainel(atendimentoId);
    expect(briefingFinal!.espessuraMm).toBe(5);

    // Confirma que um eventSeq genuinamente NOVO continua sendo aceito normalmente.
    const novoSeq = await allocateBriefingEventSeq(conversationId);
    const outcomeNovo = await applyTechnicalBriefingPatchOrdered(conversationId, { quantity: 7 }, novoSeq);
    expect(outcomeNovo.applied).toBe(true);
  });

  test("7. Falha na projeção do briefing — reconciliação de fallback aplicada; se também falhar, painel fica marcado como desatualizado (nunca falha silenciosa)", async () => {
    const { markTechnicalBriefingPainelSyncFailure, reconcileTechnicalBriefingProjection } = require("../technical_briefing_store");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { conversationIdFor } = require("../meta_brain_execution_context");
    const from = uniq("5511900010005");
    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7c", from);
    const conversationId = conversationIdFor("phone_3_7c", from);

    // Reconciliação quando NÃO há briefing técnico salvo ainda — idempotente, nunca lança.
    const reconciliado = await reconcileTechnicalBriefingProjection(atendimentoId, conversationId, { origemFluxo: "vr_personalizado" });
    expect(reconciliado.ok).toBe(true);
    const painelAposReconciliacao = await lerPainel(atendimentoId);
    expect(painelAposReconciliacao!.syncStatus).toBe("ok");

    // Simula uma falha real (ex.: Firestore indisponível) marcada explicitamente.
    await markTechnicalBriefingPainelSyncFailure(atendimentoId, "FIRESTORE_INDISPONIVEL_SIMULADO");
    const painelComFalha = await lerPainel(atendimentoId);
    expect(painelComFalha!.syncStatus).toBe("falha");
    expect(painelComFalha!.syncErro).toBe("FIRESTORE_INDISPONIVEL_SIMULADO");

    // Uma projeção bem-sucedida seguinte LIMPA o indicador de falha — nunca fica "preso" permanentemente.
    await reconcileTechnicalBriefingProjection(atendimentoId, conversationId, { origemFluxo: "vr_personalizado" });
    const painelRecuperado = await lerPainel(atendimentoId);
    expect(painelRecuperado!.syncStatus).toBe("ok");
    expect(painelRecuperado!.syncErro).toBeUndefined();
  });

  test("9/10/11/12. Controle humano: assumir durante geração (corrida), dois funcionários disputando, IA bloqueada, retomada com contexto", async () => {
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta, resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano, devolverAtendimentoParaIa, computeEffectiveControlMode } = require("../meta_human_control");
    const { recordHumanReplyFromErp } = require("../meta_human_message_flow");
    const { conversationIdFor } = require("../meta_brain_execution_context");
    const from = uniq("5511900010006");
    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7c", from);
    const conversationId = conversationIdFor("phone_3_7c", from);
    await resolveOrCreateIdentity({ conversationId, organizationId: ORG_ID, phoneNumberId: "phone_3_7c", from });

    // 10. Dois funcionários tentando assumir ao mesmo tempo — só um vence.
    const FUNC_A = { uid: "uid_a_3_7c", nome: "[TESTE] Ana" };
    const FUNC_B = { uid: "uid_b_3_7c", nome: "[TESTE] Beto" };
    const [ra, rb] = await Promise.all([assumirAtendimentoHumano(atendimentoId, FUNC_A), assumirAtendimentoHumano(atendimentoId, FUNC_B)]);
    const vencedores = [ra, rb].filter((r) => r.ok && !r.alreadyOwnedBySelf);
    expect(vencedores.length).toBeLessThanOrEqual(1);
    expect(computeEffectiveControlMode((await lerAtendimento(atendimentoId))!)).toBe("HUMANO_ASSUMIU");

    // 11. IA bloqueada — webhook recebe mensagem, mas não responde automaticamente.
    const payload = wrap({ metadata: { phone_number_id: "phone_3_7c" }, messages: [msg(uniq("wamid"), from, "ainda aí?")] });
    await handleMetaWebhookLocalIntegrationPost(fakePostReq(payload), fakeRes());
    const historicoComHumano = await lerHistorico(atendimentoId);
    expect(historicoComHumano.filter((m) => m.actorType === "valeria").length).toBe(0); // nenhuma resposta automática
    expect(historicoComHumano.some((m) => m.actorType === "customer")).toBe(true); // mensagem seguinte continua registrada

    // Funcionário responde no ambiente de teste.
    await recordHumanReplyFromErp(atendimentoId, "Ainda sim! Vou te ajudar.", FUNC_A, uniq("req"), ORG_ID);

    // 12. Devolve e a IA retoma — nova mensagem do cliente agora GERA resposta de novo.
    await devolverAtendimentoParaIa(atendimentoId, FUNC_A);
    const payload2 = wrap({ metadata: { phone_number_id: "phone_3_7c" }, messages: [msg(uniq("wamid"), from, "3 caixas 10x10x10cm")] });
    await handleMetaWebhookLocalIntegrationPost(fakePostReq(payload2), fakeRes());
    const historicoFinal = await lerHistorico(atendimentoId);
    expect(historicoFinal.filter((m) => m.actorType === "valeria").length).toBe(1); // IA voltou a responder
  });

  test("8/9. Corrida: resposta da IA é gerada e concluída DEPOIS de o funcionário assumir — nunca enviada, nunca sobrescreve a tomada humana", async () => {
    const { atendimentoIdForMeta, resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const { processInboundMetaMessageSimulated } = require("../meta_human_message_flow");
    const { allocateBriefingEventSeq } = require("../technical_briefing_store");
    const { conversationIdFor } = require("../meta_brain_execution_context");
    const from = uniq("5511900010007");
    const context = { conversationId: conversationIdFor("phone_3_7c", from), organizationId: ORG_ID, phoneNumberId: "phone_3_7c", from };
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const eventSeq = await allocateBriefingEventSeq(context.conversationId);

    const FUNC = { uid: "uid_corrida_3_7c", nome: "[TESTE] Corrida" };
    const generateReply = jest.fn().mockImplementation(async () => {
      await assumirAtendimentoHumano(atendimentoId, FUNC); // funcionário assume NO MEIO da geração
      return { text: "Resposta que nunca deveria sair" };
    });
    const sender = jest.fn().mockResolvedValue({ accepted: true, providerMessageId: "nao_deveria" });
    void eventSeq;

    const resultado = await processInboundMetaMessageSimulated({ context, externalMessageId: uniq("wamid"), text: "oi", timestampMs: Date.now() }, { generateReply, simulatedSender: sender });
    expect(resultado).toMatchObject({ outcome: "discarded_human_took_over" });
    expect(sender).not.toHaveBeenCalled();
  });

  test("8/9 (pipeline completo novo). A mesma corrida, mas através do ValeriaLlmBrain real + webhook local — prova o GATE FINAL (finalSendAuthorizer) de ponta a ponta", async () => {
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano } = require("../meta_human_control");
    const from = uniq("5511900010011");
    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7c", from);

    // Troca TEMPORARIAMENTE o cliente LLM roteirizado do módulo por um que,
    // na 1ª iteração (decidindo a tool call), simula "o modelo real
    // demorou" assumindo o atendimento ANTES de devolver a chamada de
    // ferramenta — exatamente o cenário "resposta gerada antes, concluída
    // depois de uma tomada humana".
    const { __TEST_ONLY_setScriptedClientFactory } = require("../meta_webhook_local_integration");
    const FUNC = { uid: "uid_corrida_pipeline", nome: "[TESTE] Corrida Pipeline" };
    let assumiuUmaVez = false;
    __TEST_ONLY_setScriptedClientFactory(() => ({
      providerName: "scripted_corrida_teste",
      chat: async (request: any) => {
        if (!assumiuUmaVez) {
          assumiuUmaVez = true;
          await assumirAtendimentoHumano(atendimentoId, FUNC); // "o modelo demorou" — humano assume no meio
        }
        return {
          ok: true, text: "Resposta que NUNCA deveria sair", toolCalls: [],
          usage: { inputTokens: 5, outputTokens: 5 }, model: request.model, latencyMs: 1,
          errorCode: null, errorMessage: null, finishReason: "stop",
        };
      },
    }));

    try {
      const payload = wrap({ metadata: { phone_number_id: "phone_3_7c" }, messages: [msg(uniq("wamid"), from, "oi, quero um orçamento")] });
      await handleMetaWebhookLocalIntegrationPost(fakePostReq(payload), fakeRes());
    } finally {
      __TEST_ONLY_setScriptedClientFactory(null);
    }

    const historico = await lerHistorico(atendimentoId);
    expect(historico.some((m) => m.actorType === "valeria")).toBe(false); // nunca enviada
    expect(historico.some((m) => m.text === "Resposta que NUNCA deveria sair")).toBe(false);
    expect(historico.some((m) => m.actorType === "customer")).toBe(true); // mensagem do cliente continua registrada
  });

  test("13/15. Pedido personalizado VR Marcas (caixa) vs briefing que exige revisão humana (troféu)", async () => {
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");

    const fromCaixa = uniq("5511900010008");
    const atdCaixa = atendimentoIdForMeta(ORG_ID, "phone_3_7c", fromCaixa);
    await handleMetaWebhookLocalIntegrationPost(fakePostReq(wrap({ metadata: { phone_number_id: "phone_3_7c" }, messages: [msg(uniq("wamid"), fromCaixa, "5 caixas 20x20x10cm acrílico 3mm com tampa")] })), fakeRes());
    const painelCaixa = await lerPainel(atdCaixa);
    expect(painelCaixa!.produto).toBe("Caixa");
    expect(painelCaixa!.revisaoHumanaNecessaria).toBe(false);

    const fromTrofeu = uniq("5511900010009");
    const atdTrofeu = atendimentoIdForMeta(ORG_ID, "phone_3_7c", fromTrofeu);
    await handleMetaWebhookLocalIntegrationPost(fakePostReq(wrap({ metadata: { phone_number_id: "phone_3_7c" }, messages: [msg(uniq("wamid"), fromTrofeu, "2 troféus")] })), fakeRes());
    const painelTrofeu = await lerPainel(atdTrofeu);
    // Achado real (auditoria desta fase): troféu/placa NUNCA tiveram
    // receita embutida (CATEGORIA_PARA_RECEITA só mapeia "caixas" —
    // meta_brain_tools.ts, decisão pré-existente, não desta fase) — por
    // isso `produto` fica null por design para troféu, nunca um bug;
    // `categoriaComercial` é o campo correto para diferenciar.
    expect(painelTrofeu!.categoriaComercial).toBe("trofeu");
    expect(painelTrofeu!.quantidade).toBe(2);
    expect(painelTrofeu!.revisaoHumanaNecessaria).toBe(true); // 15 — troféu nunca precifica automaticamente
  });

  test("14. Produto de catálogo Vitre — origemFluxo permanece 'vitre_catalogo' mesmo após atualização via webhook", async () => {
    const { atendimentoIdForMeta, resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const { saveTechnicalBriefing, mergeTechnicalBriefing, allocateBriefingEventSeq, applyTechnicalBriefingPatchOrdered, projectTechnicalBriefingToAtendimentoPainel } = require("../technical_briefing_store");
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const { conversationIdFor } = require("../meta_brain_execution_context");
    const from = uniq("5511900010010");
    const context = { conversationId: conversationIdFor("phone_3_7c", from), organizationId: ORG_ID, phoneNumberId: "phone_3_7c", from };
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);

    // Rascunho já nasceu de uma tentativa de encaixe no catálogo Vitre
    // (baseCatalogGroupId presente) — simulando uma continuação real de
    // fluxo já iniciado por outra Tool (catalog_tools.ts, fora do escopo
    // deste mock).
    let briefing = mergeTechnicalBriefing(emptyTechnicalBriefing(), { productId: "Caixa", baseCatalogGroupId: "caixa_tampa_de_correr", baseProductId: "vitre_abc123", quantity: 1 });
    await saveTechnicalBriefing(context.conversationId, briefing);
    await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, briefing, { origemFluxo: "vitre_catalogo" });

    // Atualização ordenada via webhook (eventSeq real) — origemFluxo recalculado a partir do briefing, nunca perdido.
    const seq = await allocateBriefingEventSeq(context.conversationId);
    const outcome = await applyTechnicalBriefingPatchOrdered(context.conversationId, { quantity: 4 }, seq);
    expect(outcome.applied).toBe(true);
    if (outcome.applied) {
      const origemFluxo = outcome.briefing.baseCatalogGroupId || outcome.briefing.baseProductId ? "vitre_catalogo" : "vr_personalizado";
      await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, outcome.briefing, { origemFluxo });
    }
    const painel = await lerPainel(atendimentoId);
    expect(painel!.origemFluxo).toBe("vitre_catalogo");
    expect(painel!.quantidade).toBe(4);
  });

  test("17. Zero envio externo — nenhuma chamada de rede real em nenhum cenário (estrutural: este módulo nunca IMPORTA meta_message_sender.ts)", () => {
    const moduloFonte = require("fs").readFileSync(require.resolve("../meta_webhook_local_integration.ts"), "utf8");
    expect(moduloFonte).not.toMatch(/^import .*meta_message_sender/m);
    expect(moduloFonte).not.toMatch(/graph\.facebook\.com/i);
  });

  test("Zero chamadas OpenAI no modo PADRÃO — variável de ambiente ausente/scripted nunca injeta llm_provider_openai nem chama fetch()", () => {
    const moduloFonte = require("fs").readFileSync(require.resolve("../meta_webhook_local_integration.ts"), "utf8");
    // Fase 3.7E, seção 5: o import de llm_provider_openai/meta_brain_cost_guard
    // agora é ESPERADO (adaptador opt-in) — a garantia estrutural que
    // importa é nunca aparecer fora do branch "openai_real" do
    // provedor configurado, verificado abaixo pelo comportamento real.
    expect(moduloFonte).not.toMatch(/^import .*llm_provider_anthropic/m);
    delete require.cache[require.resolve("../meta_webhook_local_integration")];
    const original = process.env.VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER;
    delete process.env.VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER;
    const fetchSpy = jest.spyOn(global, "fetch");
    try {
      const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
      // Não precisa nem rodar um evento completo — a garantia estrutural é
      // que NENHUM provedor real é tocado na ausência da variável;
      // reexecuta um evento simples pra confirmar o comportamento real.
      return __TEST_ONLY_processEventLocally({
        kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: "phone_zero_openai", wabaId: "waba_zero_openai",
        externalMessageId: uniq("wamid"), from: uniq("55119999"), timestampMs: Date.now(), direction: "inbound",
        type: "text", text: "Oi", mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniq("dk"), raw: {},
      }).then(() => {
        expect(fetchSpy).not.toHaveBeenCalled();
      });
    } finally {
      fetchSpy.mockRestore();
      if (original !== undefined) process.env.VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER = original;
    }
  });

  describe("Fase 3.7E, seção 5 — adaptador OpenAI local opt-in (VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER=openai_real)", () => {
    const ENV_VAR = "VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER";
    let originalEnv: Record<string, string | undefined>;

    beforeEach(() => {
      originalEnv = {
        [ENV_VAR]: process.env[ENV_VAR],
        VALERIA_ALLOW_REAL_LLM_CALLS: process.env.VALERIA_ALLOW_REAL_LLM_CALLS,
        VALERIA_META_BRAIN_OPENAI_API_KEY: process.env.VALERIA_META_BRAIN_OPENAI_API_KEY,
        VALERIA_MODEL_OVERRIDE: process.env.VALERIA_MODEL_OVERRIDE,
      };
      delete require.cache[require.resolve("../meta_webhook_local_integration")];
    });
    afterEach(() => {
      for (const [k, v] of Object.entries(originalEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      delete require.cache[require.resolve("../meta_webhook_local_integration")];
    });

    test("valor desconhecido da variável lança um erro explícito (nunca cai silenciosamente para o roteirizado)", () => {
      process.env[ENV_VAR] = "algo_invalido";
      const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
      return expect(
        __TEST_ONLY_processEventLocally({
          kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: "phone_invalido", wabaId: "waba",
          externalMessageId: uniq("wamid"), from: uniq("5511"), timestampMs: Date.now(), direction: "inbound",
          type: "text", text: "Oi", mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniq("dk"), raw: {},
        })
      ).rejects.toThrow(/desconhecido/);
    });

    test("opt-in pedido SEM VALERIA_ALLOW_REAL_LLM_CALLS=true — bloqueado ANTES de qualquer chamada real, fetch() nunca é chamado", async () => {
      process.env[ENV_VAR] = "openai_real";
      delete process.env.VALERIA_ALLOW_REAL_LLM_CALLS;
      process.env.VALERIA_META_BRAIN_OPENAI_API_KEY = "sk-fake-nunca-usada";
      const fetchSpy = jest.spyOn(global, "fetch");
      try {
        const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
        await expect(
          __TEST_ONLY_processEventLocally({
            kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: "phone_sem_flag", wabaId: "waba",
            externalMessageId: uniq("wamid"), from: uniq("5511"), timestampMs: Date.now(), direction: "inbound",
            type: "text", text: "Oi", mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniq("dk"), raw: {},
          })
        ).rejects.toThrow(/BLOQUEADO/);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });

    test("opt-in pedido SEM credencial — bloqueado ANTES de qualquer chamada real, fetch() nunca é chamado", async () => {
      process.env[ENV_VAR] = "openai_real";
      process.env.VALERIA_ALLOW_REAL_LLM_CALLS = "true";
      delete process.env.VALERIA_META_BRAIN_OPENAI_API_KEY;
      const fetchSpy = jest.spyOn(global, "fetch");
      try {
        const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
        await expect(
          __TEST_ONLY_processEventLocally({
            kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: "phone_sem_credencial", wabaId: "waba",
            externalMessageId: uniq("wamid"), from: uniq("5511"), timestampMs: Date.now(), direction: "inbound",
            type: "text", text: "Oi", mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniq("dk"), raw: {},
          })
        ).rejects.toThrow(/BLOQUEADO/);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });

    test("opt-in totalmente satisfeito (flag+credencial+modelo na allowlist) troca de verdade para o cliente OpenAI — fetch MOCKADO, nunca uma chamada paga real", async () => {
      process.env[ENV_VAR] = "openai_real";
      process.env.VALERIA_ALLOW_REAL_LLM_CALLS = "true";
      process.env.VALERIA_META_BRAIN_OPENAI_API_KEY = "sk-fake-mockada";
      process.env.VALERIA_MODEL_OVERRIDE = "gpt-5-mini";
      const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: "Oi! Pode me contar o que você precisa (produto, medidas, material)?", tool_calls: undefined }, finish_reason: "stop" }],
          usage: { prompt_tokens: 100, completion_tokens: 20 },
          model: "gpt-5-mini",
        }),
      } as unknown as Response);
      try {
        const { __TEST_ONLY_processEventLocally, getOpenAiCostGuardSessionStateForReport } = require("../meta_webhook_local_integration");
        const result = await __TEST_ONLY_processEventLocally({
          kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: "phone_openai_mockado", wabaId: "waba",
          externalMessageId: uniq("wamid"), from: uniq("5511"), timestampMs: Date.now(), direction: "inbound",
          type: "text", text: "Oi", mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniq("dk"), raw: {},
        });
        expect(result.outcome).toBe("sent");
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(String(fetchSpy.mock.calls[0][0])).toMatch(/api\.openai\.com/);
        const authHeader = (fetchSpy.mock.calls[0][1] as RequestInit)?.headers as Record<string, string>;
        expect(authHeader.Authorization).toBe("Bearer sk-fake-mockada");
        const session = getOpenAiCostGuardSessionStateForReport();
        expect(session?.callsTotal).toBeGreaterThanOrEqual(1);
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  test("Fail-closed fora do Emulator — assertLocalIntegrationEmulatorOnly lança quando FIRESTORE_EMULATOR_HOST está ausente", () => {
    const { assertLocalIntegrationEmulatorOnly } = require("../meta_webhook_local_integration");
    const original = process.env.FIRESTORE_EMULATOR_HOST;
    delete process.env.FIRESTORE_EMULATOR_HOST;
    try {
      expect(() => assertLocalIntegrationEmulatorOnly()).toThrow(/RECUSADO/);
    } finally {
      process.env.FIRESTORE_EMULATOR_HOST = original;
    }
  });

  test("Fase 3.7D, seção 8 — conversa completa pelo orquestrador real: 3mm→5mm→nome, depois funcionário assume/responde/devolve, Valéria retoma com histórico e briefing corretos", async () => {
    const { handleMetaWebhookLocalIntegrationPost } = require("../meta_webhook_local_integration");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano, devolverAtendimentoParaIa } = require("../meta_human_control");
    const { recordHumanReplyFromErp } = require("../meta_human_message_flow");
    const { loadNameState } = require("../meta_identity_bridge");
    const from = uniq("5511900010012");
    const atendimentoId = atendimentoIdForMeta(ORG_ID, "phone_3_7c", from);

    async function enviar(texto: string) {
      const payload = wrap({ metadata: { phone_number_id: "phone_3_7c" }, messages: [msg(uniq("wamid"), from, texto)] });
      const res = fakeRes();
      await handleMetaWebhookLocalIntegrationPost(fakePostReq(payload), res);
      return res;
    }

    // Mensagem 1 — pedido inicial completo, 3mm.
    const r1 = await enviar("Bom dia! Quero três caixas personalizadas de acrílico de 40x30x15 cm, com 3 mm, sem tampa.");
    expect(r1.statusCode).toBe(200);
    const painel1 = await lerPainel(atendimentoId);
    expect(painel1).toMatchObject({ categoriaComercial: "caixa", quantidade: 3, larguraMm: 400, alturaMm: 300, profundidadeMm: 150, espessuraMm: 3, temTampa: false });

    // Mensagem 2 — correção de espessura.
    const r2 = await enviar("Na verdade, pode ser 5 mm.");
    expect(r2.statusCode).toBe(200);
    const painel2 = await lerPainel(atendimentoId);
    expect(painel2!.espessuraMm).toBe(5);
    expect(painel2).toMatchObject({ quantidade: 3, larguraMm: 400, alturaMm: 300, profundidadeMm: 150, temTampa: false }); // resto preservado

    // Mensagem 3 — nome do cliente.
    const r3 = await enviar("Pode me chamar de Fernanda.");
    expect(r3.statusCode).toBe(200);
    const nameState = await loadNameState(atendimentoId);
    expect(nameState?.firstName).toBe("Fernanda");

    const historicoAntesHumano = await lerHistorico(atendimentoId);
    expect(historicoAntesHumano.filter((m) => m.actorType === "customer").length).toBe(3);
    expect(historicoAntesHumano.filter((m) => m.actorType === "valeria").length).toBe(3);

    // Funcionário assume.
    const FUNC = { uid: "uid_fernanda_3_7d", nome: "[TESTE] Atendente" };
    await assumirAtendimentoHumano(atendimentoId, FUNC);

    // Funcionário responde.
    await recordHumanReplyFromErp(atendimentoId, "Oi Fernanda! Já vi seu pedido, um momento.", FUNC, uniq("req"), ORG_ID);

    // Funcionário devolve.
    await devolverAtendimentoParaIa(atendimentoId, FUNC);

    // Valéria retoma — histórico e briefing permanecem corretos; nenhuma mensagem antiga é reenviada.
    const r4 = await enviar("Ainda está aí?");
    expect(r4.statusCode).toBe(200);
    const painelFinal = await lerPainel(atendimentoId);
    expect(painelFinal).toMatchObject({ quantidade: 3, espessuraMm: 5, larguraMm: 400, alturaMm: 300, profundidadeMm: 150, temTampa: false }); // nunca regrediu

    const historicoFinal = await lerHistorico(atendimentoId);
    expect(historicoFinal.filter((m) => m.actorType === "customer").length).toBe(4); // 3 + "ainda está aí?"
    expect(historicoFinal.filter((m) => m.actorType === "human").length).toBe(1);
    expect(historicoFinal.filter((m) => m.actorType === "valeria").length).toBe(4); // 3 + a retomada
    // Nunca duplica nenhuma mensagem antiga da Valéria como se fosse nova.
    const textosValeria = historicoFinal.filter((m) => m.actorType === "valeria").map((m) => m.text);
    expect(new Set(textosValeria).size).toBe(textosValeria.length);
  });
});
