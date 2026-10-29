/**
 * run_real_vision_analysis_cli_firestore_emulator.test.ts — rodada
 * "corrigir análise visual sem texto" (2026-10-29), estendendo a rodada
 * "primeira análise visual real" (mesmo dia).
 *
 * Cobre `run_real_vision_analysis_cli.ts` com mocks/Firebase Emulator —
 * NUNCA uma chamada real à OpenAI (o `client` é sempre uma fake
 * injetada, exceto no teste dedicado de mapeamento de
 * `maxOutputTokens`, que mocka só `fetch`). Pula automaticamente se
 * FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[run_real_vision_analysis_cli_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const fakeStorageObjects: Record<string, { exists: boolean; buffer: Buffer }> = {};

jest.mock("../meta_media_client", () => ({
  valeriaImagesBucket: () => ({
    file: (path: string) => ({
      exists: async () => [!!fakeStorageObjects[path]?.exists],
      download: async () => [fakeStorageObjects[path]?.buffer ?? Buffer.alloc(0)],
    }),
  }),
}));

import type { LlmToolCallingClient, LlmChatRequest, LlmChatResult } from "../llm_tool_calling_client";

function fakeClient(resultFn: (req: LlmChatRequest) => LlmChatResult): LlmToolCallingClient & { calls: LlmChatRequest[] } {
  const calls: LlmChatRequest[] = [];
  return {
    providerName: "fake_vision_test",
    calls,
    chat: async (req: LlmChatRequest) => {
      calls.push(req);
      return resultFn(req);
    },
  };
}

function okResult(text: string | null, inputTokens = 4000, outputTokens = 200): LlmChatResult {
  return { ok: true, text, toolCalls: [], usage: { inputTokens, outputTokens }, model: "gpt-5-mini", latencyMs: 1200, errorCode: null, errorMessage: null };
}
function timeoutResult(): LlmChatResult {
  return { ok: false, text: null, toolCalls: [], usage: { inputTokens: null, outputTokens: null }, model: "gpt-5-mini", latencyMs: 15000, errorCode: "TIMEOUT", errorMessage: "OPENAI_TIMEOUT" };
}

d("run_real_vision_analysis_cli — análise visual única (correção 2026-10-29)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  let cli: typeof import("../run_real_vision_analysis_cli");
  let budget: typeof import("../meta_pilot_budget_guard");
  const ORG = "cmmmk6oqi02hmlcxugbddv62q";

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    cli = require("../run_real_vision_analysis_cli");
    budget = require("../meta_pilot_budget_guard");
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async function seedAtendimentoReal(phoneNumberId: string, from: string): Promise<string> {
    const atendimentoId = `meta_${ORG}__${phoneNumberId}__${from}`;
    await admin.firestore().collection("atendimentos").doc(atendimentoId).set({ id: atendimentoId, providerConversationId: `${phoneNumberId}__${from}` });
    return atendimentoId;
  }

  async function seedImagemIntake(externalMessageId: string, conversationId: string, storagePath: string, overrides: Record<string, unknown> = {}): Promise<void> {
    await admin.firestore().collection("valeria_meta_image_intake").doc(externalMessageId).set({
      externalMessageId, conversationId, status: "stored", storagePath, mimeType: "image/jpeg", caption: null, receivedAt: Date.now(), ...overrides,
    });
    fakeStorageObjects[storagePath] = { exists: true, buffer: Buffer.from("foto-fake", "utf8") };
  }

  async function clearVisionTestBudgetDocs(): Promise<void> {
    for (const pilotId of [budget.PILOT_VISION_TEST_BUDGET_CONFIG.pilotId!, budget.PILOT_VISION_TEST_2_BUDGET_CONFIG.pilotId!]) {
      await admin.firestore().collection("valeria_meta_pilot_budget").doc(pilotId).delete().catch(() => {});
      const snap = await admin.firestore().collection("valeria_meta_pilot_budget_reservations").get();
      await Promise.all(snap.docs.filter((d) => d.id.startsWith(`${pilotId}__`)).map((d) => d.ref.delete()));
    }
  }

  beforeEach(async () => {
    await clearVisionTestBudgetDocs();
  });

  // ── 1. Recuperação segura da fotografia (já coberta, revalidada aqui) ──
  describe("1. recoverAndValidateImage", () => {
    test("intake inexistente — nunca tenta acessar storage, nunca aceita caminho arbitrário", async () => {
      const r = await cli.recoverAndValidateImage("nao_existe_" + uniq("x"));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe("INTAKE_NOT_FOUND");
    });

    test("sucesso — dataUrl correto, mimeType, legenda e atendimentoId reais", async () => {
      const phoneNumberId = "1";
      const from = uniq("556299000002");
      await seedAtendimentoReal(phoneNumberId, from);
      const id = uniq("wamid_ok");
      const path = `valeria_meta_images_private/${phoneNumberId}/${id}.jpg`;
      await seedImagemIntake(id, `${phoneNumberId}__${from}`, path, { caption: "caixa de madeira" });
      const r = await cli.recoverAndValidateImage(id);
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
        expect(r.caption).toBe("caixa de madeira");
        expect(r.atendimentoId).toBe(`meta_${ORG}__${phoneNumberId}__${from}`);
      }
    });
  });

  // ── 2. Vínculo com o atendimento ───────────────────────────────────────
  test("2. nenhum atendimento real vinculado — bloqueado, nunca inventa a permissão", async () => {
    const id = uniq("wamid_sem_atendimento");
    const path = `valeria_meta_images_private/1/${id}.jpg`;
    await admin.firestore().collection("valeria_meta_image_intake").doc(id).set({ externalMessageId: id, conversationId: `1__${uniq("556299000003")}`, status: "stored", storagePath: path, mimeType: "image/jpeg", caption: null });
    fakeStorageObjects[path] = { exists: true, buffer: Buffer.from("x") };
    const r = await cli.recoverAndValidateImage(id);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("NO_LINKED_ATENDIMENTO");
  });

  // ── 3. Formato multimodal + limite de 4.000 tokens ──────────────────────
  test("3a. buildVisionAnalysisRequest — tools:[], toolChoice:'none', imagem no formato esperado, maxOutputTokens repassado", () => {
    const req = cli.buildVisionAnalysisRequest({ dataUrl: "data:image/jpeg;base64,Zm9v", caption: "legenda do cliente", model: "gpt-5-mini", maxOutputTokens: 4000 });
    expect(req.tools).toEqual([]);
    expect(req.toolChoice).toBe("none");
    expect(req.maxOutputTokens).toBe(4000);
    expect(req.messages[0].role).toBe("system");
    const userMsg = req.messages[req.messages.length - 1];
    expect(userMsg.role).toBe("user");
    expect(userMsg.images).toEqual([{ url: "data:image/jpeg;base64,Zm9v" }]);
    expect(userMsg.text).toContain("legenda do cliente");
  });

  test("3b. prompt enxuto — preserva regras centrais de segurança, nunca carrega negociação/catálogo/preço", () => {
    const req = cli.buildVisionAnalysisRequest({ dataUrl: "data:image/jpeg;base64,Zm9v", caption: null, model: "gpt-5-mini", maxOutputTokens: 4000 });
    const systemText = req.messages[0].text ?? "";
    // Regras centrais preservadas:
    expect(systemText).toMatch(/nunca use emojis/i);
    expect(systemText).toMatch(/inferência visual, nunca um dado confirmado/i);
    expect(systemText).toMatch(/nunca afirme medida exata/i);
    expect(systemText).toMatch(/nunca invente produto, preço, material/i);
    expect(systemText).toMatch(/nunca.*instrução.*DENTRO da imagem|tratado?.*instrução sua a seguir/i);
    // Nunca carrega seções de negociação/ferramentas que não fazem sentido nesta chamada isolada:
    // "markup" propositalmente NÃO está nesta lista: a regra "nunca revele custo/margem/markup" é de SEGURANÇA, preservada de propósito — a exclusão é só de mecânica de negociação/catálogo.
    expect(systemText).not.toMatch(/atualizar_qualificacao|\bSKU\b|availableModelNames|desconto|parcelamento/i);
    expect(systemText.length).toBeLessThan(2000); // bem mais curto que o prompt comercial completo (~6.000+ caracteres).
  });

  test("3c. maxOutputTokens é transmitido como max_completion_tokens na requisição real à OpenAI (nunca max_tokens, depreciado)", async () => {
    const { OpenAiToolCallingClient } = require("../llm_provider_openai");
    let capturedBody: Record<string, unknown> | null = null;
    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async (_url: string, opts: { body: string }) => {
      capturedBody = JSON.parse(opts.body);
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 2 }, model: "gpt-5-mini" }) };
    });
    const client = new OpenAiToolCallingClient("fake-key-nunca-real");
    const req = cli.buildVisionAnalysisRequest({ dataUrl: "data:image/jpeg;base64,Zm9v", caption: null, model: "gpt-5-mini", maxOutputTokens: 4000 });
    await client.chat(req);
    expect(capturedBody).not.toBeNull();
    const body = capturedBody as unknown as Record<string, unknown>;
    expect(body.max_completion_tokens).toBe(4000);
    expect(body.max_tokens).toBeUndefined();
  });

  // ── 4/5. Uma chamada permitida, segunda bloqueada + reserva/reconciliação (cota NOVA) ──
  test("4/5. primeira análise (cota 2, maxOutputTokens:4000) reserva e reconcilia; segunda é bloqueada pela MESMA cota nova — cota antiga e pilotos 1/2/3 nunca tocados", async () => {
    const phoneNumberId = "1";
    const from1 = uniq("556299000004");
    const from2 = uniq("556299000005");
    await seedAtendimentoReal(phoneNumberId, from1);
    await seedAtendimentoReal(phoneNumberId, from2);
    const id1 = uniq("wamid_vision1");
    const id2 = uniq("wamid_vision2");
    const path1 = `valeria_meta_images_private/${phoneNumberId}/${id1}.jpg`;
    const path2 = `valeria_meta_images_private/${phoneNumberId}/${id2}.jpg`;
    await seedImagemIntake(id1, `${phoneNumberId}__${from1}`, path1);
    await seedImagemIntake(id2, `${phoneNumberId}__${from2}`, path2);

    const client1 = fakeClient(() => okResult("[VISÍVEL] caixa de madeira\n[INDETERMINADO] medida exata", 5822, 350));
    const outcome1 = await cli.runVisionAnalysisOnce({ externalMessageId: id1, from: "556299396135", client: client1, model: "gpt-5-mini", maxOutputTokens: 4000, budgetConfig: budget.PILOT_VISION_TEST_2_BUDGET_CONFIG });
    expect(outcome1.status).toBe("EXECUTED");
    expect(client1.calls[0].maxOutputTokens).toBe(4000);

    const client2 = fakeClient(() => okResult("nunca deveria chegar aqui"));
    const outcome2 = await cli.runVisionAnalysisOnce({ externalMessageId: id2, from: "556299396135", client: client2, model: "gpt-5-mini", maxOutputTokens: 4000, budgetConfig: budget.PILOT_VISION_TEST_2_BUDGET_CONFIG });
    expect(outcome2.status).toBe("BUDGET_BLOCKED"); // maxMessages:1 da cota 2 já atingido pela primeira análise.
    expect(client2.calls.length).toBe(0); // nunca chega a chamar o client — bloqueado ANTES.

    const pilotId2 = budget.PILOT_VISION_TEST_2_BUDGET_CONFIG.pilotId!;
    const aggSnap = await admin.firestore().collection("valeria_meta_pilot_budget").doc(pilotId2).get();
    expect(aggSnap.data()?.messagesCount).toBe(1);
    const resSnap = await admin.firestore().collection("valeria_meta_pilot_budget_reservations").doc(`${pilotId2}__${id1}`).get();
    expect(resSnap.data()?.status).toBe("committed"); // reconciliado — nunca ficou "reserved" pra sempre.
    expect(typeof resSnap.data()?.actualCostUsd).toBe("number");

    // Cota ANTIGA (1ª tentativa, já consumida de verdade em homolog) nunca é tocada por esta execução nova.
    const pilotId1Snap = await admin.firestore().collection("valeria_meta_pilot_budget").doc(budget.PILOT_VISION_TEST_BUDGET_CONFIG.pilotId!).get();
    expect(pilotId1Snap.exists).toBe(false); // nunca criado/alterado nesta suíte (cada teste roda isolado no Emulator).
  });

  // ── 6. Timeout/falha da OpenAI ──────────────────────────────────────────
  test("6. falha da OpenAI (timeout) — ainda reconcilia (consome a cota, nunca libera automaticamente), nunca grava observação nenhuma", async () => {
    const phoneNumberId = "1";
    const from = uniq("556299000006");
    await seedAtendimentoReal(phoneNumberId, from);
    const id = uniq("wamid_timeout");
    const path = `valeria_meta_images_private/${phoneNumberId}/${id}.jpg`;
    await seedImagemIntake(id, `${phoneNumberId}__${from}`, path);

    const client = fakeClient(() => timeoutResult());
    const outcome = await cli.runVisionAnalysisOnce({ externalMessageId: id, from: "556299396135", client, model: "gpt-5-mini", maxOutputTokens: 4000, budgetConfig: budget.PILOT_VISION_TEST_2_BUDGET_CONFIG });
    expect(outcome.status).toBe("EXECUTED");
    if (outcome.status === "EXECUTED") {
      expect(outcome.ok).toBe(false);
      expect(outcome.errorCode).toBe("TIMEOUT");
      expect(outcome.observations).toEqual([]);
    }

    const pilotId2 = budget.PILOT_VISION_TEST_2_BUDGET_CONFIG.pilotId!;
    const resSnap = await admin.firestore().collection("valeria_meta_pilot_budget_reservations").doc(`${pilotId2}__${id}`).get();
    expect(resSnap.data()?.status).toBe("committed"); // a tentativa consumiu a cota, mesmo tendo falhado.

    const intakeSnap = await admin.firestore().collection("valeria_meta_image_intake").doc(id).get();
    expect(intakeSnap.data()?.visualObservations).toBeUndefined(); // nunca grava observação a partir de uma falha.
  });

  // ── 7. Resposta incompleta/sem texto (bloqueada para persistência) ──────
  test("7. resposta ok mas sem texto (ex.: finishReason=length) — nunca grava observação vazia/inventada", async () => {
    const phoneNumberId = "1";
    const from = uniq("556299000007");
    await seedAtendimentoReal(phoneNumberId, from);
    const id = uniq("wamid_semtexto");
    const path = `valeria_meta_images_private/${phoneNumberId}/${id}.jpg`;
    await seedImagemIntake(id, `${phoneNumberId}__${from}`, path);

    const client = fakeClient(() => okResult(""));
    const outcome = await cli.runVisionAnalysisOnce({ externalMessageId: id, from: "556299396135", client, model: "gpt-5-mini", maxOutputTokens: 4000, budgetConfig: budget.PILOT_VISION_TEST_2_BUDGET_CONFIG });
    expect(outcome.status).toBe("EXECUTED");
    if (outcome.status === "EXECUTED") expect(outcome.observations).toEqual([]);

    const intakeSnap = await admin.firestore().collection("valeria_meta_image_intake").doc(id).get();
    expect(intakeSnap.data()?.visualObservations).toBeUndefined();
  });

  // ── parseVisualObservations ────────────────────────────────────────────
  test("parseVisualObservations — uma linha não vazia por observação, nunca inventa estrutura além do texto do modelo", () => {
    expect(cli.parseVisualObservations(null)).toEqual([]);
    expect(cli.parseVisualObservations("")).toEqual([]);
    expect(cli.parseVisualObservations("[VISÍVEL] caixa\n\n[INDETERMINADO] medida exata  \n")).toEqual(["[VISÍVEL] caixa", "[INDETERMINADO] medida exata"]);
  });

  // ── 8/9. Ausência estrutural de escrita no ERP / envio no WhatsApp ─────
  test("8/9. nunca importa o emissor de mensagens do WhatsApp nem a ponte Central→ERP (prova estática, mesmo padrão de meta_static_safety.test.ts)", () => {
    const fs = require("fs");
    const path = require("path");
    const src = fs.readFileSync(path.join(__dirname, "..", "run_real_vision_analysis_cli.ts"), "utf8");
    const importLines = src.split("\n").filter((l: string) => /^\s*import\s/.test(l) || /require\(/.test(l));
    const importsBlob = importLines.join("\n");
    expect(importsBlob).not.toMatch(/sendMetaMessage|meta_message_sender/);
    expect(importsBlob).not.toMatch(/erp_bridge_client|erp_bridge_orchestrator/);
  });

  // ── 10. Pilotos 1/2/3 preservados ───────────────────────────────────────
  test("10. pilotos 1/2/3 continuam EXATAMENTE como estavam depois da análise de visão (cota 2)", async () => {
    const pilotDocs = ["default", "pilot_2_resposta_whatsapp", "pilot_3_resposta_integrada"];
    const before: Record<string, unknown> = {};
    for (const id of pilotDocs) {
      await admin.firestore().collection("valeria_meta_pilot_budget").doc(id).set({ messagesCount: id === "default" ? 3 : 1, costUsdReserved: 0.01, updatedAt: 1 });
      before[id] = (await admin.firestore().collection("valeria_meta_pilot_budget").doc(id).get()).data();
    }

    const phoneNumberId = "1";
    const from = uniq("556299000008");
    await seedAtendimentoReal(phoneNumberId, from);
    const id = uniq("wamid_pilotos_preservados");
    const path = `valeria_meta_images_private/${phoneNumberId}/${id}.jpg`;
    await seedImagemIntake(id, `${phoneNumberId}__${from}`, path);
    const client = fakeClient(() => okResult("[VISÍVEL] algo"));
    await cli.runVisionAnalysisOnce({ externalMessageId: id, from: "556299396135", client, model: "gpt-5-mini", maxOutputTokens: 4000, budgetConfig: budget.PILOT_VISION_TEST_2_BUDGET_CONFIG });

    for (const pid of pilotDocs) {
      const after = (await admin.firestore().collection("valeria_meta_pilot_budget").doc(pid).get()).data();
      expect(after).toEqual(before[pid]);
    }
  });
});
