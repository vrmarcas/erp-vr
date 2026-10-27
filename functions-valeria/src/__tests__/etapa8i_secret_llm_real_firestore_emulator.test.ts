/**
 * etapa8i_secret_llm_real_firestore_emulator.test.ts — Etapa 8I (2026-10-27).
 *
 * Prova a integração do Secret dedicado `VALERIA_CIA_INTERNA_OPENAI_API_KEY`
 * ao caminho "llm_real" preparado na Etapa 8F/8G:
 *  1. `assertRealCallPreconditions` aceita `apiKeyOverride` e o usa no
 *     lugar de `process.env[VALERIA_META_BRAIN_OPENAI_API_KEY]` — nunca
 *     mistura as duas credenciais.
 *  2. `buildLocalIntegrationBrain`/`processEventLocally` propagam esse
 *     override até o cliente OpenAI real (fetch mockado, nunca uma chamada
 *     paga) — confirmado pelo header Authorization enviado.
 *  3. Ausência/vazio do override no modo "openai_real_shadow_tools" nunca
 *     cai para a credencial de produção — bloqueia explicitamente.
 *  4. Modo roteirizado da Central continua funcionando mesmo sem o Secret
 *     configurado no ambiente de teste.
 *  5. `ciaSimularMensagemValeria` com modo="llm_real" continua bloqueada
 *     (LLM_REAL_MODE_AUTHORIZED=false) mesmo com o Secret tecnicamente
 *     disponível — `.value()` nunca é sequer alcançado.
 *
 * Nenhuma chamada real à OpenAI em nenhum teste (fetch sempre mockado).
 */
const EMULATOR_HOST_ETAPA8I = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA8I = !!EMULATOR_HOST_ETAPA8I;
const dEtapa8i = RUN_REAL_ETAPA8I ? describe : describe.skip;

if (!RUN_REAL_ETAPA8I) {
  // eslint-disable-next-line no-console
  console.warn("[etapa8i_secret_llm_real_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

function uniqEtapa8i(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

dEtapa8i("Etapa 8I — Secret dedicado conectado ao caminho llm_real (bloqueado por padrão)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  describe("assertRealCallPreconditions — apiKeyOverride", () => {
    const ALLOW_VAR = "VALERIA_ALLOW_REAL_LLM_CALLS";
    const PROD_KEY_VAR = "VALERIA_META_BRAIN_OPENAI_API_KEY";
    let originalEnv: Record<string, string | undefined>;

    beforeEach(() => {
      originalEnv = { [ALLOW_VAR]: process.env[ALLOW_VAR], [PROD_KEY_VAR]: process.env[PROD_KEY_VAR] };
      delete require.cache[require.resolve("../local_shadow_harness")];
    });
    afterEach(() => {
      for (const [k, v] of Object.entries(originalEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      delete require.cache[require.resolve("../local_shadow_harness")];
    });

    test("1. apiKeyOverride presente é usado no lugar da env var de produção", () => {
      process.env[ALLOW_VAR] = "true";
      process.env[PROD_KEY_VAR] = "sk-producao-nunca-deveria-ser-usada";
      const { assertRealCallPreconditions } = require("../local_shadow_harness");
      const r = assertRealCallPreconditions({ model: "gpt-5-mini", apiKeyOverride: "sk-dedicada-homolog-fake" });
      expect(r.ok).toBe(true);
      expect(r.apiKey).toBe("sk-dedicada-homolog-fake");
      expect(r.apiKey).not.toBe("sk-producao-nunca-deveria-ser-usada");
    });

    test("2. apiKeyOverride vazio ('') com requireApiKeyOverride:true (uso real do caminho openai_real_shadow_tools) nunca cai para a credencial de produção — bloqueia explicitamente", () => {
      process.env[ALLOW_VAR] = "true";
      process.env[PROD_KEY_VAR] = "sk-producao-nunca-deveria-ser-usada";
      const { assertRealCallPreconditions } = require("../local_shadow_harness");
      const r = assertRealCallPreconditions({ model: "gpt-5-mini", apiKeyOverride: "", requireApiKeyOverride: true });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.reason).toBe("CREDENTIAL_MISSING");
        expect(r.message).toMatch(/dedicada|Secret/i);
      }
    });

    test("3. sem apiKeyOverride (undefined) — comportamento idêntico a antes, lê a env var de produção normalmente (nenhuma regressão)", () => {
      process.env[ALLOW_VAR] = "true";
      process.env[PROD_KEY_VAR] = "sk-producao-legitima-caminho-antigo";
      const { assertRealCallPreconditions } = require("../local_shadow_harness");
      const r = assertRealCallPreconditions({ model: "gpt-5-mini" });
      expect(r.ok).toBe(true);
      expect(r.apiKey).toBe("sk-producao-legitima-caminho-antigo");
    });
  });

  describe("meta_webhook_local_integration.ts — openai_real_shadow_tools com apiKeyOverride dedicado", () => {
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

    test("4. apiKeyOverride propagado por parâmetro chega ao header Authorization da chamada real (fetch mockado) — nunca a env var de produção, mesmo presente e diferente", async () => {
      // Env var de produção PRESENTE e DIFERENTE — prova que, quando o
      // override é passado, ele vence sempre, nunca uma mistura.
      process.env[ENV_VAR] = "openai_real_shadow_tools";
      process.env.VALERIA_ALLOW_REAL_LLM_CALLS = "true";
      process.env.VALERIA_META_BRAIN_OPENAI_API_KEY = "sk-producao-nunca-deveria-aparecer-no-header";
      const DEDICATED_FAKE_KEY = "sk-dedicada-homolog-etapa8i-fake";

      const toolCallArgs = {
        categoria: "placa", explicitSkuOrProductId: null, groupNameOrAlias: null, quantity: 1,
        customDimensions: { larguraCm: 20, alturaCm: 20, profundidadeCm: null },
        customerExplicitlyRequestsCustom: false, customerExplicitlyRequestsCatalogInstead: false,
        customerExplicitlyRequestsProductChange: false, categoryQualificationSignals: null, clientStatedFirstName: null,
      };
      const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValueOnce({
        ok: true, status: 200,
        json: async () => ({
          choices: [{ message: { content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "atualizar_qualificacao", arguments: JSON.stringify(toolCallArgs) } }] }, finish_reason: "tool_calls" }],
          usage: { prompt_tokens: 100, completion_tokens: 30 }, model: "gpt-5-mini",
        }),
      } as unknown as Response).mockResolvedValueOnce({
        ok: true, status: 200,
        json: async () => ({ choices: [{ message: { content: "Qual a espessura?", tool_calls: undefined }, finish_reason: "stop" }], usage: { prompt_tokens: 50, completion_tokens: 10 }, model: "gpt-5-mini" }),
      } as unknown as Response);

      try {
        const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
        const from = uniqEtapa8i("5511");
        const phoneNumberId = "phone_etapa8i_secret";
        const result = await __TEST_ONLY_processEventLocally(
          {
            kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId, wabaId: "waba",
            externalMessageId: uniqEtapa8i("wamid"), from, timestampMs: Date.now(), direction: "inbound",
            type: "text", text: "Quero uma placa de acrílico, 20x20, 1 unidade.", mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniqEtapa8i("dk"), raw: {},
          },
          undefined, // providerModeOverride — lido da env var acima
          undefined, // costGuardSessionStateOverride
          DEDICATED_FAKE_KEY // apiKeyOverride — o Secret dedicado
        );
        expect(result.outcome).toBe("sent");
        expect(fetchSpy).toHaveBeenCalled();
        const [, init] = fetchSpy.mock.calls[0];
        const headers = (init as RequestInit)?.headers as Record<string, string>;
        const authHeader = headers?.Authorization ?? headers?.authorization;
        expect(authHeader).toContain(DEDICATED_FAKE_KEY);
        expect(authHeader).not.toContain("sk-producao-nunca-deveria-aparecer-no-header");
      } finally {
        fetchSpy.mockRestore();
      }
    });

    test("5. modo openai_real_shadow_tools SEM apiKeyOverride (undefined) nunca cai para a credencial de produção — bloqueia explicitamente", async () => {
      process.env[ENV_VAR] = "openai_real_shadow_tools";
      process.env.VALERIA_ALLOW_REAL_LLM_CALLS = "true";
      process.env.VALERIA_META_BRAIN_OPENAI_API_KEY = "sk-producao-nunca-deveria-ser-usada-sem-override";
      const fetchSpy = jest.spyOn(global, "fetch");
      try {
        const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
        await expect(
          __TEST_ONLY_processEventLocally(
            {
              kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: "phone_etapa8i_sem_override", wabaId: "waba",
              externalMessageId: uniqEtapa8i("wamid"), from: uniqEtapa8i("5511"), timestampMs: Date.now(), direction: "inbound",
              type: "text", text: "Oi", mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniqEtapa8i("dk"), raw: {},
            },
            undefined,
            undefined,
            undefined // apiKeyOverride ausente — este modo NUNCA deve cair para process.env de produção
          )
        ).rejects.toThrow(/CREDENTIAL_MISSING|dedicada|Secret/i);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });

    test("6. modo 'openai_real' (CLI de pilotos pagos, nunca a Central) ignora apiKeyOverride mesmo se alguém o passasse por engano — continua lendo só a env var de produção (nenhuma regressão de isolamento entre os dois modos)", async () => {
      process.env[ENV_VAR] = "openai_real";
      process.env.VALERIA_ALLOW_REAL_LLM_CALLS = "true";
      process.env.VALERIA_META_BRAIN_OPENAI_API_KEY = "sk-producao-legitima-para-openai-real";
      process.env.FIRESTORE_EMULATOR_HOST = EMULATOR_HOST_ETAPA8I as string; // "openai_real" exige requireEmulatorOnly — já configurado pelo ambiente de teste.
      const toolCallArgs = {
        categoria: "placa", explicitSkuOrProductId: null, groupNameOrAlias: null, quantity: 1,
        customDimensions: { larguraCm: 10, alturaCm: 10, profundidadeCm: null },
        customerExplicitlyRequestsCustom: false, customerExplicitlyRequestsCatalogInstead: false,
        customerExplicitlyRequestsProductChange: false, categoryQualificationSignals: null, clientStatedFirstName: null,
      };
      const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValueOnce({
        ok: true, status: 200,
        json: async () => ({
          choices: [{ message: { content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "atualizar_qualificacao", arguments: JSON.stringify(toolCallArgs) } }] }, finish_reason: "tool_calls" }],
          usage: { prompt_tokens: 90, completion_tokens: 25 }, model: "gpt-5-mini",
        }),
      } as unknown as Response).mockResolvedValueOnce({
        ok: true, status: 200,
        json: async () => ({ choices: [{ message: { content: "Qual a espessura?", tool_calls: undefined }, finish_reason: "stop" }], usage: { prompt_tokens: 40, completion_tokens: 8 }, model: "gpt-5-mini" }),
      } as unknown as Response);
      try {
        const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
        const result = await __TEST_ONLY_processEventLocally(
          {
            kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: "phone_etapa8i_openai_real_cli", wabaId: "waba",
            externalMessageId: uniqEtapa8i("wamid"), from: uniqEtapa8i("5511"), timestampMs: Date.now(), direction: "inbound",
            type: "text", text: "Quero uma placa 10x10, 1 unidade.", mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniqEtapa8i("dk"), raw: {},
          },
          undefined,
          undefined,
          "sk-dedicada-homolog-nunca-deveria-ser-usada-aqui" // apiKeyOverride passado por engano — "openai_real" deve ignorá-lo.
        );
        expect(result.outcome).toBe("sent");
        const [, init] = fetchSpy.mock.calls[0];
        const headers = (init as RequestInit)?.headers as Record<string, string>;
        const authHeader = headers?.Authorization ?? headers?.authorization;
        expect(authHeader).toContain("sk-producao-legitima-para-openai-real");
        expect(authHeader).not.toContain("sk-dedicada-homolog-nunca-deveria-ser-usada-aqui");
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  describe("cia_local_simulation.ts — modo roteirizado funciona sem o Secret configurado; modo llm_real continua bloqueado antes de alcançar o Secret", () => {
    let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<unknown> };

    beforeAll(() => {
      const mod = require("../cia_local_simulation");
      ciaSimularMensagemValeria = mod.ciaSimularMensagemValeria;
    });

    async function seedUsuario(uid: string): Promise<void> {
      await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Master Teste 8I", funcao: "master", ativo: 1 });
    }
    function callerFor(uid: string) {
      return { auth: { uid, token: { role: "master" } } } as never;
    }

    test("7. modo roteirizado (padrão) funciona normalmente mesmo sem VALERIA_CIA_INTERNA_OPENAI_API_KEY no ambiente de teste — nunca precisa do Secret", async () => {
      expect(process.env.VALERIA_CIA_INTERNA_OPENAI_API_KEY).toBeUndefined();
      const uid = uniqEtapa8i("uid_master_8i_a");
      await seedUsuario(uid);
      const r = (await ciaSimularMensagemValeria.run({ requestId: uniqEtapa8i("req"), sessionId: uniqEtapa8i("sess"), texto: "Oi" }, callerFor(uid))) as { ok: boolean };
      expect(r.ok).toBe(true);
    });

    test("8. modo=llm_real continua bloqueado por assertLlmRealModeAuthorized MESMO com o Secret 'presente' no ambiente de teste (.value() nunca sequer é alcançado)", async () => {
      process.env.VALERIA_CIA_INTERNA_OPENAI_API_KEY = "sk-dedicada-fake-presente-no-teste";
      try {
        const uid = uniqEtapa8i("uid_master_8i_b");
        await seedUsuario(uid);
        const fetchSpy = jest.spyOn(global, "fetch");
        try {
          await expect(
            ciaSimularMensagemValeria.run(
              { requestId: uniqEtapa8i("req"), sessionId: uniqEtapa8i("sess"), texto: "Quero uma placa.", modo: "llm_real", batchId: uniqEtapa8i("batch"), maxCostUsdPerBatch: 0.25 },
              callerFor(uid)
            )
          ).rejects.toMatchObject({ code: "failed-precondition" });
          expect(fetchSpy).not.toHaveBeenCalled();
        } finally {
          fetchSpy.mockRestore();
        }
      } finally {
        delete process.env.VALERIA_CIA_INTERNA_OPENAI_API_KEY;
      }
    });
  });
});
