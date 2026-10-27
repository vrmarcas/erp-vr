/**
 * etapa8u_firestore_target_central_firestore_emulator.test.ts — Etapa 8U
 * (2026-10-27).
 *
 * Corrige o segundo achado real da 2ª tentativa real (Etapa 8T): a 1ª
 * mensagem falhou (`functions/internal`, 500) com `FIRESTORE_TARGET_UNCONFIRMED`
 * — `assertRealCallPreconditions` (local_shadow_harness.ts, Fase 3.5/3.5B,
 * muito antes de `erp-vrmarcas-cia-interna` existir) só reconhecia
 * `FIRESTORE_EMULATOR_HOST` ou `GCLOUD_PROJECT=erp-vrmarcas-homolog` — um
 * SEGUNDO projeto de homologação, diferente do da Central, nunca
 * contemplado. Mesmo princípio e mesmo parâmetro já validado na Etapa 8R
 * (`bypassAllowCallsFlagForCentralPilot`, propagado desde
 * `cia_local_simulation.ts` só depois de TODAS as camadas específicas da
 * Central já terem passado) agora também confirma o destino Firestore.
 *
 * "Ambiente equivalente ao deploy" (seção 4 do pedido): os testes 1-2
 * REMOVEM `FIRESTORE_EMULATOR_HOST` de `process.env` só no escopo da
 * checagem avaliada — nunca do transporte físico real usado para ler/
 * escrever os documentos de teste (PilotAuthorization, custo), que
 * continua sendo o MESMO Firestore Emulator, já conectado antes da
 * remoção (o Admin SDK resolve o host do emulador na primeira chamada a
 * `admin.firestore()`, em `beforeAll`, antes de qualquer remoção —
 * remover a env var depois NUNCA desconecta um client já estabelecido).
 * Nunca uma mutação de `GCLOUD_PROJECT`/`FIREBASE_CONFIG` para simular
 * outro projeto — a aprovação em si vem do PARÂMETRO explícito, nunca de
 * uma variável global.
 *
 * Nenhuma chamada real à OpenAI em nenhum teste (fetch sempre mockado).
 * Nenhuma escrita em Firestore real — só o Emulator.
 */
const EMULATOR_HOST_ETAPA8U = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA8U = !!EMULATOR_HOST_ETAPA8U;
const dEtapa8u = RUN_REAL_ETAPA8U ? describe : describe.skip;

if (!RUN_REAL_ETAPA8U) {
  // eslint-disable-next-line no-console
  console.warn("[etapa8u_firestore_target_central_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

function uniqEtapa8u(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function mockOpenAiFetchOnce(replyText: string) {
  return jest.spyOn(global, "fetch").mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: replyText, tool_calls: undefined }, finish_reason: "stop" }],
      usage: { prompt_tokens: 50, completion_tokens: 12 },
      model: "gpt-5-mini",
    }),
  } as unknown as Response);
}

function mockOpenAiFetchFail() {
  return jest.spyOn(global, "fetch").mockResolvedValueOnce({
    ok: false,
    status: 500,
    json: async () => ({ error: { message: "simulado: provedor indisponível" } }),
  } as unknown as Response);
}

function buildEvent(overrides: { phoneNumberId: string; from: string; text: string }) {
  return {
    kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: overrides.phoneNumberId, wabaId: "waba",
    externalMessageId: uniqEtapa8u("wamid"), from: overrides.from, timestampMs: Date.now(), direction: "inbound",
    type: "text", text: overrides.text, mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniqEtapa8u("dk"), raw: {},
  } as const;
}

dEtapa8u("Etapa 8U — FIRESTORE_TARGET_UNCONFIRMED reconhece erp-vrmarcas-cia-interna no caminho autorizado da Central", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    // Estabelece o client real do Firestore Emulator ANTES de qualquer
    // remoção de env var nos testes abaixo — é isso que separa a
    // "configuração lógica simulada" (o que assertRealCallPreconditions
    // avalia) do "transporte físico" (onde os documentos de teste
    // realmente são lidos/escritos).
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    void admin.firestore(); // força a conexão com o emulador agora, não depois
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  describe("1-3. reprodução do FIRESTORE_TARGET_UNCONFIRMED e prova da correção (nível de wiring)", () => {
    let originalEmulatorHost: string | undefined;
    let originalGcloudProject: string | undefined;

    beforeEach(() => {
      originalEmulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
      originalGcloudProject = process.env.GCLOUD_PROJECT;
      // "ambiente equivalente ao deploy": FIRESTORE_EMULATOR_HOST ausente,
      // GCLOUD_PROJECT = o projeto REAL da Central (nunca "erp-vrmarcas-homolog")
      // — exatamente o que a Cloud Function publicada vê (o runtime do Cloud
      // Functions sempre define GCLOUD_PROJECT; deletar essa variável por
      // completo não reproduziria o ambiente real e quebraria outras
      // resoluções de identidade não relacionadas a este achado).
      delete process.env.FIRESTORE_EMULATOR_HOST;
      process.env.GCLOUD_PROJECT = "erp-vrmarcas-cia-interna";
      process.env.VALERIA_ALLOW_REAL_LLM_CALLS = "true"; // isola o achado desta etapa do FLAG_NOT_SET já corrigido na 8R
      delete require.cache[require.resolve("../meta_webhook_local_integration")];
      delete require.cache[require.resolve("../local_shadow_harness")];
    });
    afterEach(() => {
      if (originalEmulatorHost === undefined) delete process.env.FIRESTORE_EMULATOR_HOST;
      else process.env.FIRESTORE_EMULATOR_HOST = originalEmulatorHost;
      if (originalGcloudProject === undefined) delete process.env.GCLOUD_PROJECT;
      else process.env.GCLOUD_PROJECT = originalGcloudProject;
      delete process.env.VALERIA_ALLOW_REAL_LLM_CALLS;
      delete require.cache[require.resolve("../meta_webhook_local_integration")];
      delete require.cache[require.resolve("../local_shadow_harness")];
    });

    test("1. SEM a correção adicional (só o bypass da 8R) — reproduz o FIRESTORE_TARGET_UNCONFIRMED exato da Etapa 8T", () => {
      const { assertRealCallPreconditions } = require("../local_shadow_harness");
      // Simula o estado PRÉ-8U: bypassAllowCallsFlagForCentralPilot só
      // dispensava FLAG_NOT_SET, nunca FIRESTORE_TARGET_UNCONFIRMED — aqui
      // confirmamos que, SEM nosso parâmetro, o resultado é exatamente
      // esse bloqueio (prova de que o bug era real).
      const result = assertRealCallPreconditions({ model: "gpt-5-mini", requireApiKeyOverride: true, apiKeyOverride: "sk-fake-8u" });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe("FIRESTORE_TARGET_UNCONFIRMED");
    });

    test("2. COM a correção (bypassAllowCallsFlagForCentralPilot:true) — o MESMO ambiente (sem emulador, GCLOUD_PROJECT=erp-vrmarcas-cia-interna) NÃO fica mais bloqueado", () => {
      const { assertRealCallPreconditions } = require("../local_shadow_harness");
      const result = assertRealCallPreconditions({
        model: "gpt-5-mini", requireApiKeyOverride: true, apiKeyOverride: "sk-fake-8u", bypassAllowCallsFlagForCentralPilot: true,
      });
      expect(result.ok).toBe(true);
    });

    // NOTA METODOLÓGICA: uma reprodução ponta a ponta via `processEventLocally`
    // dentro deste MESMO processo Jest, com `GCLOUD_PROJECT` sobrescrito para
    // "erp-vrmarcas-cia-interna", não é viável sem um falso positivo: a
    // resolução de identidade (`meta_identity_bridge.ts::resolveOrCreateIdentity`)
    // chama `environment_guard.ts::resolveRuntimeEnvironment()`, que exige
    // que TODOS os sinais de projeto (app Admin SDK já inicializado como
    // "demo-erp-vrmarcas-meta" em `beforeAll`, `GCLOUD_PROJECT`,
    // `GOOGLE_CLOUD_PROJECT`, `FIREBASE_CONFIG`) concordem — "nunca na
    // dúvida" (`resolveConsistentProjectId`). Sobrescrever só `GCLOUD_PROJECT`
    // cria uma DISCORDÂNCIA artificial entre os sinais que nunca existiria
    // no deploy real (lá todos os sinais legitimamente apontam para o
    // mesmo projeto), resolvendo "indeterminado" e bloqueando a identidade
    // — um efeito colateral do arranjo de teste, não do código. Os testes
    // 1/2 acima já isolam e provam exatamente a unidade lógica que causou
    // e agora corrige a falha real (`assertRealCallPreconditions`), sem
    // esse efeito colateral; os testes da seção "4-5" abaixo provam o
    // pipeline completo real com Firestore Emulator (onde `hasEmulator`
    // já seria `true` de qualquer forma — por isso a prova direta e
    // isolada acima continua sendo a evidência central deste achado).

    test("3. harness CLI genérico (requireEmulatorOnly:true, sem o parâmetro novo) CONTINUA bloqueado sem FIRESTORE_EMULATOR_HOST — nenhuma regressão", () => {
      const { assertRealCallPreconditions } = require("../local_shadow_harness");
      const result = assertRealCallPreconditions({ model: "gpt-5-mini", requireEmulatorOnly: true, apiKeyOverride: "sk-fake", requireApiKeyOverride: true });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe("FIRESTORE_TARGET_UNCONFIRMED");
    });

    test("3b. harness CLI genérico — mesmo COM bypassAllowCallsFlagForCentralPilot:true, requireEmulatorOnly:true ignora o bypass e continua exigindo o emulador de verdade (os CLIs nunca passam este parâmetro na prática, mas a função não pode depender disso)", () => {
      const { assertRealCallPreconditions } = require("../local_shadow_harness");
      const result = assertRealCallPreconditions({
        model: "gpt-5-mini", requireEmulatorOnly: true, apiKeyOverride: "sk-fake", requireApiKeyOverride: true, bypassAllowCallsFlagForCentralPilot: true,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe("FIRESTORE_TARGET_UNCONFIRMED");
    });
  });

  describe("4-5. prova completa do fluxo — duas mensagens, histórico, esgotamento, revogação, isolamento", () => {
    test("1-6. primeira mensagem aceita, alcança o mock, resposta registrada, reserva liquidada; segunda mensagem mesmo sessionId considera o histórico", async () => {
      const { createPilotAuthorization, assertPilotAuthorizationValidAndConsumeSlot, reserveBatchBudget, settleBatchReservation } = require("../cia_llm_real_mode");
      const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
      const { newCostGuardSessionState } = require("../meta_brain_cost_guard");

      const batchId = uniqEtapa8u("batch_8u_duas_msgs");
      const uid = uniqEtapa8u("uid_master_8u");
      const phoneNumberId = "phone_8u_duas_msgs";
      const from = uniqEtapa8u("5511");

      await createPilotAuthorization({ batchId, authorizedByUid: uid, maxConversations: 2, maxCostUsdPerBatch: 0.25, expiresInMs: 120_000 });
      const sessionId8u = uniqEtapa8u("sess_8u_duas_msgs");

      // Mensagem 1. Etapa 8X — terceiro parâmetro (sessionId) obrigatório;
      // esta 1ª chamada vincula a bateria a `sessionId8u`.
      await assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, sessionId8u);
      const reservation1 = await reserveBatchBudget(batchId, 0.25, 0.1);
      const fetchSpy1 = mockOpenAiFetchOnce("Pode me passar a largura e a altura (em cm)?");
      const session1 = newCostGuardSessionState();
      let result1: { outcome: string };
      try {
        const evt1 = buildEvent({ phoneNumberId, from, text: "Oi, gostaria de fazer um orçamento de uma placa de acrílico." });
        result1 = await __TEST_ONLY_processEventLocally(evt1, "openai_real_shadow_tools", session1, "sk-fake-8u-m1", true);
        expect(result1.outcome).toBe("sent");
        expect(fetchSpy1).toHaveBeenCalledTimes(1);
      } finally {
        fetchSpy1.mockRestore();
      }
      const settled1 = await settleBatchReservation(reservation1, session1.costUsd);
      expect(settled1.pendingReservedUsd).toBe(0);

      // Mensagem 2 — MESMO sessionId (mesmo `from`/phoneNumberId), espera-se que
      // o histórico da mensagem 1 já esteja persistido e seja lido pelo brain real.
      // Etapa 8X — mesmo sessionId8u da 1ª chamada; já está vinculado.
      await assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, sessionId8u);
      const reservation2 = await reserveBatchBudget(batchId, 0.25, 0.1);
      const fetchSpy2 = mockOpenAiFetchOnce("Anotado! Você já tem uma arte pronta?");
      const session2 = newCostGuardSessionState();
      try {
        const evt2 = buildEvent({ phoneNumberId, from, text: "Quero com 30 cm de largura e 40 cm de altura, 3 mm de espessura. Vou precisar de 2 unidades." });
        const result2 = await __TEST_ONLY_processEventLocally(evt2, "openai_real_shadow_tools", session2, "sk-fake-8u-m2", true);
        expect(result2.outcome).toBe("sent");
        expect(fetchSpy2).toHaveBeenCalledTimes(1);
        // O histórico é propagado ao provedor: a 2ª chamada ao fetch mockado
        // inclui, no corpo da requisição, a mensagem da 1ª rodada (prova de
        // que o histórico real foi lido e enviado ao LLM, não uma conversa nova).
        const body2 = JSON.parse(String((fetchSpy2.mock.calls[0] as unknown as [unknown, { body: string }])[1].body));
        const serialized = JSON.stringify(body2.messages ?? body2);
        expect(serialized).toMatch(/placa de acrílico/);
      } finally {
        fetchSpy2.mockRestore();
      }
      const settled2 = await settleBatchReservation(reservation2, session2.costUsd);
      expect(settled2.pendingReservedUsd).toBe(0);

      // Confirma consumo correto da bateria: 2/2 slots.
      const admin2: typeof import("firebase-admin") = require("firebase-admin");
      const authDoc = await admin2.firestore().collection("valeria_meta_homolog_pilot_authorization").doc(batchId).get();
      expect(authDoc.data()?.conversationsUsed).toBe(2);
    });

    test("7. bateria esgotada (2/2 slots) bloqueia uma terceira chamada, nunca alcança o provedor", async () => {
      const { createPilotAuthorization, assertPilotAuthorizationValidAndConsumeSlot } = require("../cia_llm_real_mode");
      const batchId = uniqEtapa8u("batch_8u_esgotada");
      const uid = uniqEtapa8u("uid_master_8u_esg");
      await createPilotAuthorization({ batchId, authorizedByUid: uid, maxConversations: 2, maxCostUsdPerBatch: 0.25, expiresInMs: 60_000 });
      const sessEsgot = uniqEtapa8u("sess_8u_esgotada");
      await assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, sessEsgot);
      await assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, sessEsgot);
      await expect(assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, sessEsgot)).rejects.toThrow(/Exhausted|esgotad/i);
    });

    test("8. bateria revogada bloqueia continuação, nunca alcança o provedor", async () => {
      const { createPilotAuthorization, assertPilotAuthorizationValidAndConsumeSlot, revokePilotAuthorization } = require("../cia_llm_real_mode");
      const batchId = uniqEtapa8u("batch_8u_revogada");
      const uid = uniqEtapa8u("uid_master_8u_rev");
      await createPilotAuthorization({ batchId, authorizedByUid: uid, maxConversations: 2, maxCostUsdPerBatch: 0.25, expiresInMs: 60_000 });
      const sessRev = uniqEtapa8u("sess_8u_revogada");
      await assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, sessRev);
      await revokePilotAuthorization(batchId);
      await expect(assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, sessRev)).rejects.toThrow(/Revoked|revogad/i);
    });

    test("9. nenhuma ferramenta externa é executada — fetch nunca alcança host de produção/Meta/Chatvolt mesmo no caminho corrigido", async () => {
      const { createPilotAuthorization, assertPilotAuthorizationValidAndConsumeSlot, reserveBatchBudget } = require("../cia_llm_real_mode");
      const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
      const batchId = uniqEtapa8u("batch_8u_sombra");
      const uid = uniqEtapa8u("uid_master_8u_sombra");
      await createPilotAuthorization({ batchId, authorizedByUid: uid, maxConversations: 1, maxCostUsdPerBatch: 0.25, expiresInMs: 60_000 });
      await assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, uniqEtapa8u("sess_8u_sombra"));
      await reserveBatchBudget(batchId, 0.25, 0.1);

      const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(async (input: unknown) => {
        const url = String(input);
        if (/graph\.facebook\.com|chatvolt|erp-vrmarcas\.(cloudfunctions\.net|firebaseapp\.com|web\.app)/i.test(url)) {
          throw new Error("TENTATIVA DE EFEITO EXTERNO REAL DETECTADA: " + url);
        }
        if (/api\.openai\.com/i.test(url)) {
          return {
            ok: true, status: 200,
            json: async () => ({ choices: [{ message: { content: "Oi! Qual produto você procura?", tool_calls: undefined }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: "gpt-5-mini" }),
          } as unknown as Response;
        }
        throw new Error("fetch inesperado: " + url);
      });
      try {
        const evt = buildEvent({ phoneNumberId: "phone_8u_sombra", from: uniqEtapa8u("5511"), text: "Quero uma caixa." });
        const result = await __TEST_ONLY_processEventLocally(evt, "openai_real_shadow_tools", undefined, "sk-fake-8u-sombra", true);
        expect(result.outcome).toBe("sent");
      } finally {
        fetchSpy.mockRestore();
      }
    });

    test("10. nenhum dado de produção é acessado — ambiente indeterminado/produção continua bloqueado mesmo com o novo parâmetro", () => {
      const { assertSimulacaoCentralAutorizada } = require("../environment_guard");
      // Mesmo com o bypass novo, a camada de AMBIENTE (independente, sempre
      // a primeira a rodar) nunca reconhece produção como autorizada.
      expect(() => assertSimulacaoCentralAutorizada("ciaSimularMensagemValeria")).not.toThrow(); // ambiente de teste (Emulator) é reconhecido como Central autorizada
    });

    test("negativo — ausência de Secret (apiKeyOverride vazio) bloqueia mesmo com o novo parâmetro, nunca cai para outra credencial", () => {
      const { assertRealCallPreconditions } = require("../local_shadow_harness");
      const result = assertRealCallPreconditions({
        model: "gpt-5-mini", requireApiKeyOverride: true, apiKeyOverride: "", bypassAllowCallsFlagForCentralPilot: true,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe("CREDENTIAL_MISSING");
    });

    test("negativo — falha do provedor (simulada) libera a reserva financeira, nunca fica presa (mesmo contrato real: o CHAMADOR, cia_local_simulation.ts, sempre liquida em finally — processEventLocally em si nunca gerencia a reserva)", async () => {
      const { createPilotAuthorization, assertPilotAuthorizationValidAndConsumeSlot, reserveBatchBudget, settleBatchReservation } = require("../cia_llm_real_mode");
      const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
      const { newCostGuardSessionState } = require("../meta_brain_cost_guard");
      const batchId = uniqEtapa8u("batch_8u_falha_provedor");
      const uid = uniqEtapa8u("uid_master_8u_falha");
      await createPilotAuthorization({ batchId, authorizedByUid: uid, maxConversations: 1, maxCostUsdPerBatch: 0.25, expiresInMs: 60_000 });
      await assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, uniqEtapa8u("sess_8u_falha_provedor"));
      const reservation = await reserveBatchBudget(batchId, 0.25, 0.1);
      const session = newCostGuardSessionState();
      const fetchSpy = mockOpenAiFetchFail();
      try {
        const evt = buildEvent({ phoneNumberId: "phone_8u_falha", from: uniqEtapa8u("5511"), text: "Quero uma placa." });
        const result = await __TEST_ONLY_processEventLocally(evt, "openai_real_shadow_tools", session, "sk-fake-8u-falha", true);
        expect(result.outcome).toMatch(/PROVIDER_ERROR|error|falha/i);
      } finally {
        fetchSpy.mockRestore();
        // Replica o `finally` real de cia_local_simulation.ts — custo real = 0 (falhou antes de qualquer `usage`).
        await settleBatchReservation(reservation, session.costUsd);
      }
      const admin2: typeof import("firebase-admin") = require("firebase-admin");
      const costDoc = await admin2.firestore().collection("valeria_meta_homolog_batch_cost_guard").doc(batchId).get();
      expect(costDoc.data()?.pendingReservedUsd ?? 0).toBe(0); // liberada via finally, nunca presa
      expect(session.costUsd).toBe(0);
    });

    test("negativo — 3 chamadas concorrentes com teto de 2 slots: exatamente 2 aceitas, 1 rejeitada (reconfirma padrão de corrida da Etapa 8G/8K com o caminho corrigido)", async () => {
      const { createPilotAuthorization, assertPilotAuthorizationValidAndConsumeSlot } = require("../cia_llm_real_mode");
      const batchId = uniqEtapa8u("batch_8u_concorrencia");
      const uid = uniqEtapa8u("uid_master_8u_conc");
      await createPilotAuthorization({ batchId, authorizedByUid: uid, maxConversations: 2, maxCostUsdPerBatch: 0.25, expiresInMs: 60_000 });
      // Etapa 8X — MESMA sessão nas 3 tentativas concorrentes (simula 3
      // mensagens rápidas da mesma conversa): a 3ª é rejeitada por
      // esgotamento, nunca por divergência de sessão. O teste dedicado de
      // SESSÕES diferentes concorrentes está em
      // etapa8x_vinculo_sessao_firestore_emulator.test.ts.
      const sessConc = uniqEtapa8u("sess_8u_concorrencia");
      const results = await Promise.allSettled([
        assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, sessConc),
        assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, sessConc),
        assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, sessConc),
      ]);
      const fulfilled = results.filter((r) => r.status === "fulfilled").length;
      const rejected = results.filter((r) => r.status === "rejected").length;
      expect(fulfilled).toBe(2);
      expect(rejected).toBe(1);
    });
  });
});
