/**
 * etapa8f_wiring_llm_real_firestore_emulator.test.ts — Etapa 8F (2026-10-27).
 *
 * Prova a "fiação" (wiring) do modo "llm_real" preparada nesta etapa:
 *  1. `meta_webhook_local_integration.ts::buildLocalIntegrationBrain()` —
 *     novo valor "openai_real_shadow_tools" realmente troca para o
 *     cliente OpenAI (fetch mockado, nunca uma chamada paga real) E usa
 *     `executeToolInShadowMode` (nunca `executeTool` real) — confirmado
 *     lendo o Firestore real: o estado sombra é gravado, o rascunho REAL
 *     (`valeria_catalog_drafts`) nunca é criado.
 *  2. `cia_local_simulation.ts::ciaSimularMensagemValeria` com
 *     `modo:"llm_real"` continua BLOQUEADA (LLM_REAL_MODE_AUTHORIZED=false)
 *     mesmo com todos os outros parâmetros (batchId incluso) válidos —
 *     nenhuma combinação de parâmetros de request contorna o bloqueio.
 *
 * Nenhuma chamada real à OpenAI em nenhum teste (fetch sempre mockado).
 */
import { VALERIA_META_ORGANIZATION_ID } from "../meta_brain_execution_context";

// Nomes sufixados com "Etapa8fWiring" de propósito — ver nota idêntica em
// isolamento_llm_real_etapa8b.test.ts: `ts-jest` (sem `isolatedModules`)
// compila todos os arquivos de teste como um único programa TS; um
// identificador de topo de arquivo genérico colide (TS2451) com o mesmo
// nome em outro arquivo de teste.
const ORG_ID_ETAPA8F_WIRING = VALERIA_META_ORGANIZATION_ID;
const EMULATOR_HOST_ETAPA8F_WIRING = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA8F_WIRING = !!EMULATOR_HOST_ETAPA8F_WIRING;
const dEtapa8fWiring = RUN_REAL_ETAPA8F_WIRING ? describe : describe.skip;

if (!RUN_REAL_ETAPA8F_WIRING) {
  // eslint-disable-next-line no-console
  console.warn("[etapa8f_wiring_llm_real_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

function uniqEtapa8fWiring(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

dEtapa8fWiring("Etapa 8F — fiação do modo llm_real (preparada, nunca ativada)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  describe("meta_webhook_local_integration.ts — modo openai_real_shadow_tools", () => {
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

    test("1. opt-in satisfeito troca de verdade para o cliente OpenAI (fetch mockado) E usa ferramentas SOMBRA — nenhum rascunho real criado", async () => {
      process.env[ENV_VAR] = "openai_real_shadow_tools";
      process.env.VALERIA_ALLOW_REAL_LLM_CALLS = "true";
      process.env.VALERIA_META_BRAIN_OPENAI_API_KEY = "sk-fake-mockada-8f";
      process.env.VALERIA_MODEL_OVERRIDE = "gpt-5-mini";
      const toolCallArgs = {
        categoria: "placa",
        explicitSkuOrProductId: null,
        groupNameOrAlias: null,
        quantity: 2,
        customDimensions: { larguraCm: 30, alturaCm: 40, profundidadeCm: null },
        customerExplicitlyRequestsCustom: false,
        customerExplicitlyRequestsCatalogInstead: false,
        customerExplicitlyRequestsProductChange: false,
        categoryQualificationSignals: null,
        clientStatedFirstName: null,
      };
      const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: { content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "atualizar_qualificacao", arguments: JSON.stringify(toolCallArgs) } }] },
              finish_reason: "tool_calls",
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 40 },
          model: "gpt-5-mini",
        }),
      } as unknown as Response).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: "Anotado! Qual a espessura desejada?", tool_calls: undefined }, finish_reason: "stop" }],
          usage: { prompt_tokens: 60, completion_tokens: 15 },
          model: "gpt-5-mini",
        }),
      } as unknown as Response);

      const from = uniqEtapa8fWiring("5511");
      const phoneNumberId = "phone_etapa8f_shadow";
      try {
        const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
        const { atendimentoIdForMeta } = require("../meta_identity_bridge");
        const result = await __TEST_ONLY_processEventLocally({
          kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId, wabaId: "waba",
          externalMessageId: uniqEtapa8fWiring("wamid"), from, timestampMs: Date.now(), direction: "inbound",
          type: "text", text: "Quero uma placa de acrílico, 30x40 cm, 2 unidades.", mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniqEtapa8fWiring("dk"), raw: {},
        });
        expect(result.outcome).toBe("sent");
        expect(fetchSpy).toHaveBeenCalled();
        expect(String(fetchSpy.mock.calls[0][0])).toMatch(/api\.openai\.com/);

        const atendimentoId = atendimentoIdForMeta(ORG_ID_ETAPA8F_WIRING, phoneNumberId, from);

        // Ferramentas SOMBRA — estado gravado só na coleção isolada.
        const shadowSnap = await admin.firestore().collection("valeria_meta_brain_shadow_commercial_state").doc(atendimentoId.replace(/[^a-zA-Z0-9_-]/g, "_")).get();
        // A chave exata é derivada internamente (sanitizeDocId) — em vez de recalculá-la aqui, confirmamos por QUERY que algum documento da bateria deste teste foi criado.
        const shadowQuery = await admin.firestore().collection("valeria_meta_brain_shadow_commercial_state").get();
        const shadowDocsForThisRun = shadowQuery.docs.filter((docSnap) => docSnap.id.includes(from) || JSON.stringify(docSnap.data()).includes(from));
        expect(shadowDocsForThisRun.length).toBeGreaterThan(0);
        void shadowSnap; // só documenta a tentativa de chave direta — a prova real é a query acima.

        // NENHUM rascunho REAL foi criado para este atendimento — prova de que `executeTool` real nunca foi chamado.
        const realDraftSnap = await admin.firestore().collection("valeria_catalog_drafts").doc(atendimentoId).get();
        expect(realDraftSnap.exists).toBe(false);
      } finally {
        fetchSpy.mockRestore();
      }
    });

    test("2. opt-in SEM VALERIA_ALLOW_REAL_LLM_CALLS=true — bloqueado antes de qualquer chamada real, mesma disciplina de 'openai_real'", async () => {
      process.env[ENV_VAR] = "openai_real_shadow_tools";
      delete process.env.VALERIA_ALLOW_REAL_LLM_CALLS;
      process.env.VALERIA_META_BRAIN_OPENAI_API_KEY = "sk-fake-nunca-usada-8f";
      const fetchSpy = jest.spyOn(global, "fetch");
      try {
        const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
        await expect(
          __TEST_ONLY_processEventLocally({
            kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: "phone_etapa8f_sem_flag", wabaId: "waba",
            externalMessageId: uniqEtapa8fWiring("wamid"), from: uniqEtapa8fWiring("5511"), timestampMs: Date.now(), direction: "inbound",
            type: "text", text: "Oi", mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniqEtapa8fWiring("dk"), raw: {},
          })
        ).rejects.toThrow(/BLOQUEADO/);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  describe("cia_local_simulation.ts — ciaSimularMensagemValeria modo=llm_real continua bloqueado", () => {
    let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<unknown> };

    beforeAll(() => {
      const mod = require("../cia_local_simulation");
      ciaSimularMensagemValeria = mod.ciaSimularMensagemValeria;
    });

    async function seedUsuario(uid: string): Promise<void> {
      await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Master Teste 8F", funcao: "master", ativo: 1 });
    }
    function callerFor(uid: string) {
      return { auth: { uid, token: { role: "master" } } } as never;
    }

    test("3. modo=llm_real SEM batchId — bloqueado por assertLlmRealModeAuthorized, nunca pelo batchId ausente (ordem correta: autorização primeiro)", async () => {
      const uid = uniqEtapa8fWiring("uid_master_8f_a");
      await seedUsuario(uid);
      const fetchSpy = jest.spyOn(global, "fetch");
      try {
        await expect(
          ciaSimularMensagemValeria.run({ requestId: uniqEtapa8fWiring("req"), sessionId: uniqEtapa8fWiring("sess"), texto: "Quero uma placa.", modo: "llm_real" }, callerFor(uid))
        ).rejects.toMatchObject({ code: "failed-precondition" });
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });

    test("4. modo=llm_real COM batchId/maxCostUsdPerBatch válidos — AINDA bloqueado (nenhum parâmetro de request contorna LLM_REAL_MODE_AUTHORIZED)", async () => {
      const uid = uniqEtapa8fWiring("uid_master_8f_b");
      await seedUsuario(uid);
      const fetchSpy = jest.spyOn(global, "fetch");
      try {
        await expect(
          ciaSimularMensagemValeria.run(
            { requestId: uniqEtapa8fWiring("req"), sessionId: uniqEtapa8fWiring("sess"), texto: "Quero uma placa.", modo: "llm_real", batchId: uniqEtapa8fWiring("batch"), maxCostUsdPerBatch: 0.25 },
            callerFor(uid)
          )
        ).rejects.toMatchObject({ code: "failed-precondition" });
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });

    test("5. modo ausente (padrão roteirizado) continua funcionando sem nenhuma mudança — regressão", async () => {
      const uid = uniqEtapa8fWiring("uid_master_8f_c");
      await seedUsuario(uid);
      const r = (await ciaSimularMensagemValeria.run({ requestId: uniqEtapa8fWiring("req"), sessionId: uniqEtapa8fWiring("sess"), texto: "Oi" }, callerFor(uid))) as { ok: boolean };
      expect(r.ok).toBe(true);
    });
  });
});
