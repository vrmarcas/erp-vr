/**
 * etapa8r_bypass_central_pilot_firestore_emulator.test.ts — Etapa 8R
 * (2026-10-27).
 *
 * Corrige o achado real da Etapa 8Q: a 1ª mensagem do primeiro piloto
 * real falhou (`functions/internal`, 500) porque `assertRealCallPreconditions`
 * (local_shadow_harness.ts) exigia incondicionalmente `VALERIA_ALLOW_REAL_LLM_CALLS=true`
 * — uma checagem pensada para um OPERADOR HUMANO rodando um CLI local
 * (Fase 3.5), nunca setada no ambiente de deploy da Central. Esta suíte
 * prova, com Firestore Emulator real (nunca apenas leitura de código):
 *
 *  1. Reproduz EXATAMENTE o `FLAG_NOT_SET` da Etapa 8Q (env var ausente,
 *     nenhuma correção aplicada) — prova negativa, confirma o bug era real.
 *  2. COM a correção (centralPilotAuthorizedCall:true, propagado desde
 *     `cia_local_simulation.ts`), o MESMO cenário (env var ausente) NÃO
 *     fica mais bloqueado — alcança o cliente OpenAI mockado.
 *  3. O harness CLI genérico (`local_shadow_harness.ts::assertRealCallPreconditions`
 *     chamado sem o novo parâmetro, exatamente como os 3 CLIs de pilotos
 *     pagos sempre chamam) CONTINUA exigindo a env var — nenhuma
 *     regressão para o caminho de operador humano.
 *  4. Pré-voo ponta a ponta: PilotAuthorization válida → slot consumido →
 *     reserva preventiva de orçamento → cliente OpenAI mockado → resposta
 *     → liquidação da reserva com o custo real do mock — sequência real
 *     de funções de produção, Firestore Emulator real, nunca apenas
 *     compilação ou presença de constante.
 *
 * Nenhuma chamada real à OpenAI em nenhum teste (fetch sempre mockado).
 */
import { VALERIA_META_ORGANIZATION_ID } from "../meta_brain_execution_context";

const ORG_ID_ETAPA8R = VALERIA_META_ORGANIZATION_ID;
const EMULATOR_HOST_ETAPA8R = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA8R = !!EMULATOR_HOST_ETAPA8R;
const dEtapa8r = RUN_REAL_ETAPA8R ? describe : describe.skip;

if (!RUN_REAL_ETAPA8R) {
  // eslint-disable-next-line no-console
  console.warn("[etapa8r_bypass_central_pilot_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}
void ORG_ID_ETAPA8R;

function uniqEtapa8r(prefix: string): string {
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

function buildEvent(overrides: { phoneNumberId: string; from: string; text: string }) {
  return {
    kind: "inbound_message", provider: "meta_whatsapp", phoneNumberId: overrides.phoneNumberId, wabaId: "waba",
    externalMessageId: uniqEtapa8r("wamid"), from: overrides.from, timestampMs: Date.now(), direction: "inbound",
    type: "text", text: overrides.text, mediaRef: null, contextMessageId: null, profileName: null, dedupeKey: uniqEtapa8r("dk"), raw: {},
  } as const;
}

dEtapa8r("Etapa 8R — bypass estruturado de VALERIA_ALLOW_REAL_LLM_CALLS para o caminho autorizado da Central", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  describe("1-3. reprodução do FLAG_NOT_SET e prova da correção (nível de wiring)", () => {
    let originalAllowFlag: string | undefined;

    beforeEach(() => {
      originalAllowFlag = process.env.VALERIA_ALLOW_REAL_LLM_CALLS;
      delete process.env.VALERIA_ALLOW_REAL_LLM_CALLS; // ambiente de deploy real da Central — nunca setada
      delete require.cache[require.resolve("../meta_webhook_local_integration")];
      delete require.cache[require.resolve("../local_shadow_harness")];
    });
    afterEach(() => {
      if (originalAllowFlag === undefined) delete process.env.VALERIA_ALLOW_REAL_LLM_CALLS;
      else process.env.VALERIA_ALLOW_REAL_LLM_CALLS = originalAllowFlag;
      delete require.cache[require.resolve("../meta_webhook_local_integration")];
      delete require.cache[require.resolve("../local_shadow_harness")];
    });

    test("1. SEM a correção (centralPilotAuthorizedCall ausente) — reproduz o FLAG_NOT_SET exato da Etapa 8Q, fetch nunca chamado", async () => {
      const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
      const fetchSpy = jest.spyOn(global, "fetch");
      try {
        const evt = buildEvent({ phoneNumberId: "phone_8r_flag", from: uniqEtapa8r("5511"), text: "Quero uma placa." });
        await expect(
          __TEST_ONLY_processEventLocally(evt, "openai_real_shadow_tools", undefined, "sk-fake-8r" /* centralPilotAuthorizedCall AUSENTE */)
        ).rejects.toThrow(/FLAG_NOT_SET/);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });

    test("2. COM a correção (centralPilotAuthorizedCall:true) — o MESMO cenário (env var ausente) NÃO fica mais bloqueado, alcança o cliente mockado", async () => {
      const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");
      const fetchSpy = mockOpenAiFetchOnce("Pode me passar a largura e a altura?");
      try {
        const evt = buildEvent({ phoneNumberId: "phone_8r_fix", from: uniqEtapa8r("5511"), text: "Quero uma placa." });
        const result = await __TEST_ONLY_processEventLocally(evt, "openai_real_shadow_tools", undefined, "sk-fake-8r", true /* centralPilotAuthorizedCall */);
        expect(result.outcome).toBe("sent");
        expect(fetchSpy).toHaveBeenCalled();
        expect(String(fetchSpy.mock.calls[0][0])).toMatch(/api\.openai\.com/);
      } finally {
        fetchSpy.mockRestore();
      }
    });

    test("3. harness CLI genérico (assertRealCallPreconditions sem o novo parâmetro) CONTINUA exigindo VALERIA_ALLOW_REAL_LLM_CALLS — nenhuma regressão para o operador humano", () => {
      const { assertRealCallPreconditions } = require("../local_shadow_harness");
      const result = assertRealCallPreconditions({ model: "gpt-5-mini", requireEmulatorOnly: true });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe("FLAG_NOT_SET");
      }
    });

    test("3b. harness CLI genérico — mesmo passando bypassAllowCallsFlagForCentralPilot:false explicitamente, continua bloqueado (só true dispensa)", () => {
      const { assertRealCallPreconditions } = require("../local_shadow_harness");
      const result = assertRealCallPreconditions({ model: "gpt-5-mini", requireEmulatorOnly: true, bypassAllowCallsFlagForCentralPilot: false });
      expect(result.ok).toBe(false);
    });
  });

  describe("4. pré-voo ponta a ponta — autorização → bateria → reserva → LLM mockado → resposta → liquidação", () => {
    test("fluxo completo com funções reais de produção e Firestore Emulator real (nunca apenas compilação)", async () => {
      const { createPilotAuthorization, assertPilotAuthorizationValidAndConsumeSlot, reserveBatchBudget, settleBatchReservation } = require("../cia_llm_real_mode");
      const { __TEST_ONLY_processEventLocally } = require("../meta_webhook_local_integration");

      const batchId = uniqEtapa8r("batch_etapa8r_prevoo");
      const uid = uniqEtapa8r("uid_master_8r");

      // 1) Autorização de piloto — criada e válida.
      const auth = await createPilotAuthorization({
        batchId,
        authorizedByUid: uid,
        maxConversations: 1,
        maxCostUsdPerBatch: 0.25,
        expiresInMs: 60_000,
      });
      expect(auth.active).toBe(true);
      expect(auth.conversationsUsed).toBe(0);

      // 2) Bateria — slot consumido (transacional, mesma função usada por ciaSimularMensagemValeria).
      // Etapa 8X — terceiro parâmetro (sessionId) agora obrigatório.
      await assertPilotAuthorizationValidAndConsumeSlot(batchId, uid, uniqEtapa8r("sess_8r_prevoo"));

      // 3) Reserva preventiva de orçamento ANTES de qualquer chamada.
      const reservation = await reserveBatchBudget(batchId, 0.25, 0.1);
      expect(reservation).toBeTruthy();

      // 4) Cliente LLM mockado (nunca a rede real) — resposta de sucesso.
      const fetchSpy = mockOpenAiFetchOnce("Anotado! Você já tem arte pronta?");
      try {
        const evt = buildEvent({ phoneNumberId: "phone_8r_prevoo", from: uniqEtapa8r("5511"), text: "Quero uma placa de 30x40, 3mm, 2 unidades." });
        const { newCostGuardSessionState } = require("../meta_brain_cost_guard");
        const costGuardState = newCostGuardSessionState();

        // 5) Resposta — chamada real através do caminho de produção, ferramentas sombra, credencial dedicada mockada.
        const result = await __TEST_ONLY_processEventLocally(evt, "openai_real_shadow_tools", costGuardState, "sk-fake-8r-prevoo", true);
        expect(result.outcome).toBe("sent");
        expect(fetchSpy).toHaveBeenCalledTimes(1);

        // 6) Liquidação da reserva com o custo real do mock (nunca o pior caso).
        const settled = await settleBatchReservation(reservation, costGuardState.costUsd);
        expect(settled.pendingReservedUsd).toBe(0);
        expect(settled.costUsdAccumulated).toBeCloseTo(costGuardState.costUsd, 6);
        expect(settled.costUsdAccumulated).toBeLessThan(0.1); // custo real do mock é ínfimo, nunca o pior caso reservado
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });
});
