/**
 * etapa8g_concorrencia_firestore_emulator.test.ts — Etapa 8G (2026-10-27).
 *
 * ACHADO REAL confirmado por reprodução direta (capturado fora deste
 * arquivo, nunca deixado como teste permanente): a versão anterior de
 * `cia_local_simulation.ts` selecionava o modo "llm_real" mutando
 * `process.env[VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER]` antes de chamar
 * `handleMetaWebhookLocalIntegrationPost` e restaurando em `finally`.
 * Duas invocações concorrentes de `ciaSimularMensagemValeria` (uma
 * "llm_real", outra roteirizada) — disparadas com `Promise.all`, com um
 * atraso artificial na primeira para forçar a janela de corrida —
 * produziram 2 chamadas reais ao provedor (via `fetch`) em vez de 1: a
 * chamada roteirizada herdou o modo da chamada concorrente, através do
 * estado GLOBAL do processo Node. `finally` nunca evitou isso — só
 * restaurou o valor DEPOIS que a janela de corrida já tinha sido
 * observada por outra invocação.
 *
 * Correção: `providerModeOverride` passado por PARÂMETRO explícito
 * (`handleMetaWebhookLocalIntegrationPost` → `processEventLocally` →
 * `buildLocalIntegrationBrain`), decidido pelo backend a partir de
 * `modo` — nunca por `process.env`. Cada invocação concorrente carrega
 * sua própria configuração, do início ao fim, sem nenhum estado mutável
 * compartilhado.
 *
 * Os 5 cenários de concorrência pedidos (seção 3 da Etapa 8G), todos com
 * chamadas disparadas de fato concorrentemente — nenhum apenas
 * sequencial disfarçado de concorrente.
 *
 * Nota técnica (achado desta própria suíte): `jest.doMock` combinado com
 * `delete require.cache[...]` NÃO aplica de forma confiável a um módulo
 * alcançado transitivamente através de `ciaSimularMensagemValeria.run()`
 * neste projeto (confirmado por sonda isolada — o `require.cache` exposto
 * ao código de teste não reflete de forma confiável o registro interno
 * do `jest-runtime`). Por isso usamos `jest.spyOn` diretamente sobre o
 * objeto do módulo `cia_llm_real_mode` real (import de namespace) —
 * `cia_local_simulation.ts`, compilado para CommonJS, lê essas funções
 * como propriedades do MESMO objeto de módulo a cada chamada (nunca uma
 * cópia desestruturada fixada no load), então o spy é observado
 * corretamente sem precisar de nenhuma manipulação de cache de módulo.
 */
import { VALERIA_META_ORGANIZATION_ID } from "../meta_brain_execution_context";
import * as ciaLlmRealMode from "../cia_llm_real_mode";

const ORG_ID_ETAPA8G = VALERIA_META_ORGANIZATION_ID;
const EMULATOR_HOST_ETAPA8G = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA8G = !!EMULATOR_HOST_ETAPA8G;
const dEtapa8g = RUN_REAL_ETAPA8G ? describe : describe.skip;

if (!RUN_REAL_ETAPA8G) {
  // eslint-disable-next-line no-console
  console.warn("[etapa8g_concorrencia_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

function uniqEtapa8g(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function callerForEtapa8g(uid: string) {
  return { auth: { uid, token: { role: "master" } } } as never;
}

dEtapa8g("Etapa 8G — isolamento de concorrência entre execuções (sem process.env global)", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");
  let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<unknown> };

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    ciaSimularMensagemValeria = require("../cia_local_simulation").ciaSimularMensagemValeria;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  async function seedUsuario(uid: string): Promise<void> {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: `Teste 8G ${uid}`, funcao: "master", ativo: 1 });
  }

  describe("1. duas conversas roteirizadas simultâneas — nunca interferem", () => {
    test("cada uma processa seu próprio atendimento, nenhuma chama o provedor real", async () => {
      delete process.env.VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER;
      delete process.env.VALERIA_ALLOW_REAL_LLM_CALLS;
      const fetchSpy = jest.spyOn(global, "fetch");
      try {
        const uidA = uniqEtapa8g("uid_1a");
        const uidB = uniqEtapa8g("uid_1b");
        await seedUsuario(uidA);
        await seedUsuario(uidB);

        const [rA, rB] = await Promise.all([
          ciaSimularMensagemValeria.run({ requestId: uniqEtapa8g("req"), sessionId: uniqEtapa8g("sess"), texto: "Quero uma placa de 30x40 cm." }, callerForEtapa8g(uidA)),
          ciaSimularMensagemValeria.run({ requestId: uniqEtapa8g("req"), sessionId: uniqEtapa8g("sess"), texto: "Quero uma caixa de 20x20x10 cm." }, callerForEtapa8g(uidB)),
        ]);
        expect((rA as { ok: boolean }).ok).toBe(true);
        expect((rB as { ok: boolean }).ok).toBe(true);
        expect((rA as { atendimentoId: string }).atendimentoId).not.toBe((rB as { atendimentoId: string }).atendimentoId);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  describe("2. uma roteirizada e uma llm_real (simulada) simultâneas — nenhuma herda o modo da outra", () => {
    test("a chamada roteirizada NUNCA alcança o provedor real, mesmo concorrente com uma llm_real autorizada (teste)", async () => {
      // TESTE-ONLY: spyOn direto no objeto do módulo real (nunca doMock —
      // ver nota técnica no cabeçalho do arquivo). Bypassa o bloqueio
      // (hoje sempre ativo em produção, LLM_REAL_MODE_AUTHORIZED=false) só
      // para alcançar o caminho "llm_real" com um atraso artificial que
      // FORÇA a janela de corrida a ser observada de forma determinística
      // — nunca uma mudança de comportamento real.
      const authSpy = jest.spyOn(ciaLlmRealMode, "assertLlmRealModeAuthorized").mockImplementation(() => {});
      // Etapa 8K — nova TERCEIRA camada (autorização de piloto); mesmo
      // racional de bypass TESTE-ONLY do authSpy acima, nunca uma mudança
      // de comportamento real: este teste prova concorrência do wiring
      // llm_real (Etapa 8G), não a autorização de piloto (testada à parte
      // em etapa8k_pilot_authorization_firestore_emulator.test.ts).
      const pilotAuthSpy = jest.spyOn(ciaLlmRealMode, "assertPilotAuthorizationValidAndConsumeSlot").mockResolvedValue({
        batchId: "fake", authorizedByUid: "fake", maxConversations: 999, conversationsUsed: 1,
        maxCostUsdPerBatch: 999, createdAt: 0, expiresAt: Date.now() + 999999, active: true, revokedAt: null,
        boundSessionId: "fake_session",
      });
      const reserveSpy = jest.spyOn(ciaLlmRealMode, "reserveBatchBudget").mockImplementation(async (batchId: string, _max: number, reservedUsd: number) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        return { reservationId: `${batchId}_fake`, batchId, reservedUsd, createdAt: Date.now() };
      });
      const settleSpy = jest
        .spyOn(ciaLlmRealMode, "settleBatchReservation")
        .mockResolvedValue({ batchId: "fake", costUsdAccumulated: 0, callsAccumulated: 1, createdAt: 0, updatedAt: 0 });
      process.env.VALERIA_ALLOW_REAL_LLM_CALLS = "true";
      process.env.VALERIA_META_BRAIN_OPENAI_API_KEY = "sk-fake-etapa8g";
      // Etapa 8I — o caminho "openai_real_shadow_tools" (llm_real da Central)
      // agora exige a credencial DEDICADA (requireApiKeyOverride:true, nunca
      // cai para VALERIA_META_BRAIN_OPENAI_API_KEY acima) — necessário para
      // este teste continuar alcançando o caminho real mockado via `cia_local_simulation.ts`.
      process.env.VALERIA_CIA_INTERNA_OPENAI_API_KEY = "sk-fake-dedicada-etapa8g";
      delete process.env.VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER;

      const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: "ok", tool_calls: undefined }, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
          model: "gpt-5-mini",
        }),
      } as unknown as Response);

      try {
        const uidLlm = uniqEtapa8g("uid_2llm");
        const uidScripted = uniqEtapa8g("uid_2sc");
        await seedUsuario(uidLlm);
        await seedUsuario(uidScripted);

        const callLlmReal = ciaSimularMensagemValeria.run(
          { requestId: uniqEtapa8g("req"), sessionId: uniqEtapa8g("sess"), texto: "Quero uma placa.", modo: "llm_real", batchId: uniqEtapa8g("batch"), maxCostUsdPerBatch: 0.25 },
          callerForEtapa8g(uidLlm)
        );
        // Atraso pequeno (bem menor que os 1500ms acima) só para garantir
        // que a chamada llm_real já iniciou antes da roteirizada — a
        // corrida testada é entre as DUAS execuções em andamento, nunca
        // entre os "starts".
        await new Promise((resolve) => setTimeout(resolve, 50));
        const callScripted = ciaSimularMensagemValeria.run(
          { requestId: uniqEtapa8g("req"), sessionId: uniqEtapa8g("sess"), texto: "Oi" },
          callerForEtapa8g(uidScripted)
        );

        const [rLlm, rScripted] = await Promise.all([callLlmReal, callScripted]);
        expect((rLlm as { ok: boolean }).ok).toBe(true);
        expect((rScripted as { ok: boolean }).ok).toBe(true);

        // A PROVA: exatamente 1 chamada ao provedor (só a llm_real) —
        // nunca 2 (que seria a roteirizada tendo herdado o modo da
        // outra, como acontecia no código pré-8G).
        expect(fetchSpy.mock.calls.length).toBe(1);
      } finally {
        fetchSpy.mockRestore();
        authSpy.mockRestore();
        reserveSpy.mockRestore();
        settleSpy.mockRestore();
        pilotAuthSpy.mockRestore();
      }
    });
  });

  describe("3. duas llm_real (simuladas) simultâneas — cada uma usa sua própria configuração/bateria", () => {
    test("ambas alcançam o provedor (2 chamadas), cada uma com seu próprio batchId, nenhum rascunho real criado por nenhuma", async () => {
      const reservas: string[] = [];
      const authSpy = jest.spyOn(ciaLlmRealMode, "assertLlmRealModeAuthorized").mockImplementation(() => {});
      // Etapa 8K — nova TERCEIRA camada (autorização de piloto); mesmo
      // racional de bypass TESTE-ONLY do authSpy acima, nunca uma mudança
      // de comportamento real: este teste prova concorrência do wiring
      // llm_real (Etapa 8G), não a autorização de piloto (testada à parte
      // em etapa8k_pilot_authorization_firestore_emulator.test.ts).
      const pilotAuthSpy = jest.spyOn(ciaLlmRealMode, "assertPilotAuthorizationValidAndConsumeSlot").mockResolvedValue({
        batchId: "fake", authorizedByUid: "fake", maxConversations: 999, conversationsUsed: 1,
        maxCostUsdPerBatch: 999, createdAt: 0, expiresAt: Date.now() + 999999, active: true, revokedAt: null,
        boundSessionId: "fake_session",
      });
      const reserveSpy = jest.spyOn(ciaLlmRealMode, "reserveBatchBudget").mockImplementation(async (batchId: string, _max: number, reservedUsd: number) => {
        reservas.push(batchId);
        await new Promise((resolve) => setTimeout(resolve, 200));
        return { reservationId: `${batchId}_fake`, batchId, reservedUsd, createdAt: Date.now() };
      });
      const settleSpy = jest
        .spyOn(ciaLlmRealMode, "settleBatchReservation")
        .mockResolvedValue({ batchId: "fake", costUsdAccumulated: 0, callsAccumulated: 1, createdAt: 0, updatedAt: 0 });
      process.env.VALERIA_ALLOW_REAL_LLM_CALLS = "true";
      process.env.VALERIA_META_BRAIN_OPENAI_API_KEY = "sk-fake-etapa8g-3";
      process.env.VALERIA_CIA_INTERNA_OPENAI_API_KEY = "sk-fake-dedicada-etapa8g-3"; // Etapa 8I — ver nota no 1º cenário acima.
      delete process.env.VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER;

      const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: "ok", tool_calls: undefined }, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
          model: "gpt-5-mini",
        }),
      } as unknown as Response);

      try {
        const uidA = uniqEtapa8g("uid_3a");
        const uidB = uniqEtapa8g("uid_3b");
        await seedUsuario(uidA);
        await seedUsuario(uidB);
        const batchA = uniqEtapa8g("batch_3a");
        const batchB = uniqEtapa8g("batch_3b");

        const [rA, rB] = await Promise.all([
          ciaSimularMensagemValeria.run({ requestId: uniqEtapa8g("req"), sessionId: uniqEtapa8g("sess"), texto: "Oi A", modo: "llm_real", batchId: batchA, maxCostUsdPerBatch: 0.25 }, callerForEtapa8g(uidA)),
          ciaSimularMensagemValeria.run({ requestId: uniqEtapa8g("req"), sessionId: uniqEtapa8g("sess"), texto: "Oi B", modo: "llm_real", batchId: batchB, maxCostUsdPerBatch: 0.25 }, callerForEtapa8g(uidB)),
        ]);
        expect((rA as { ok: boolean }).ok).toBe(true);
        expect((rB as { ok: boolean }).ok).toBe(true);
        expect(fetchSpy.mock.calls.length).toBe(2);
        expect(reservas.sort()).toEqual([batchA, batchB].sort());

        const realDraftA = await admin.firestore().collection("valeria_catalog_drafts").doc((rA as { atendimentoId: string }).atendimentoId).get();
        const realDraftB = await admin.firestore().collection("valeria_catalog_drafts").doc((rB as { atendimentoId: string }).atendimentoId).get();
        expect(realDraftA.exists).toBe(false);
        expect(realDraftB.exists).toBe(false);
      } finally {
        fetchSpy.mockRestore();
        authSpy.mockRestore();
        reserveSpy.mockRestore();
        settleSpy.mockRestore();
        pilotAuthSpy.mockRestore();
      }
    });
  });

  describe("4. tentativa NÃO autorizada de ativação durante outra execução válida em andamento", () => {
    test("o bloqueio real (LLM_REAL_MODE_AUTHORIZED=false) nunca é afetado por outra execução concorrente em andamento", async () => {
      delete process.env.VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER;
      delete process.env.VALERIA_ALLOW_REAL_LLM_CALLS;
      const fetchSpy = jest.spyOn(global, "fetch");
      try {
        // SEM nenhum spy em cia_llm_real_mode — `assertLlmRealModeAuthorized`
        // REAL, sempre lança (LLM_REAL_MODE_AUTHORIZED=false, sem bypass).
        const uidValida = uniqEtapa8g("uid_4valida");
        const uidAtacante = uniqEtapa8g("uid_4atacante");
        await seedUsuario(uidValida);
        await seedUsuario(uidAtacante);

        const [rValida, rAtacanteResult] = await Promise.allSettled([
          ciaSimularMensagemValeria.run({ requestId: uniqEtapa8g("req"), sessionId: uniqEtapa8g("sess"), texto: "Conversa roteirizada normal, em andamento." }, callerForEtapa8g(uidValida)),
          ciaSimularMensagemValeria.run(
            { requestId: uniqEtapa8g("req"), sessionId: uniqEtapa8g("sess"), texto: "Tentativa de ativar llm_real.", modo: "llm_real", batchId: uniqEtapa8g("batch"), maxCostUsdPerBatch: 0.25 },
            callerForEtapa8g(uidAtacante)
          ),
        ]);
        expect(rValida.status).toBe("fulfilled");
        if (rValida.status === "fulfilled") expect((rValida.value as { ok: boolean }).ok).toBe(true);
        expect(rAtacanteResult.status).toBe("rejected");
        if (rAtacanteResult.status === "rejected") expect((rAtacanteResult.reason as { code?: string }).code).toBe("failed-precondition");
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  describe("5. uma chamada com falha durante outra chamada válida — nenhuma contamina a outra", () => {
    test("a chamada que falha (provedor rejeita) nunca afeta o sucesso nem a contabilidade da chamada válida concorrente", async () => {
      const settled: Array<{ batchId: string; actualCostUsd: number }> = [];
      const authSpy = jest.spyOn(ciaLlmRealMode, "assertLlmRealModeAuthorized").mockImplementation(() => {});
      // Etapa 8K — nova TERCEIRA camada (autorização de piloto); mesmo
      // racional de bypass TESTE-ONLY do authSpy acima, nunca uma mudança
      // de comportamento real: este teste prova concorrência do wiring
      // llm_real (Etapa 8G), não a autorização de piloto (testada à parte
      // em etapa8k_pilot_authorization_firestore_emulator.test.ts).
      const pilotAuthSpy = jest.spyOn(ciaLlmRealMode, "assertPilotAuthorizationValidAndConsumeSlot").mockResolvedValue({
        batchId: "fake", authorizedByUid: "fake", maxConversations: 999, conversationsUsed: 1,
        maxCostUsdPerBatch: 999, createdAt: 0, expiresAt: Date.now() + 999999, active: true, revokedAt: null,
        boundSessionId: "fake_session",
      });
      const reserveSpy = jest
        .spyOn(ciaLlmRealMode, "reserveBatchBudget")
        .mockImplementation(async (batchId: string, _max: number, reservedUsd: number) => ({ reservationId: `${batchId}_fake`, batchId, reservedUsd, createdAt: Date.now() }));
      const settleSpy = jest.spyOn(ciaLlmRealMode, "settleBatchReservation").mockImplementation(async (reservation, actualCostUsd: number) => {
        settled.push({ batchId: reservation.batchId, actualCostUsd });
        return { batchId: reservation.batchId, costUsdAccumulated: actualCostUsd, callsAccumulated: 1, createdAt: 0, updatedAt: 0 };
      });
      process.env.VALERIA_ALLOW_REAL_LLM_CALLS = "true";
      process.env.VALERIA_META_BRAIN_OPENAI_API_KEY = "sk-fake-etapa8g-5";
      process.env.VALERIA_CIA_INTERNA_OPENAI_API_KEY = "sk-fake-dedicada-etapa8g-5"; // Etapa 8I — ver nota no 1º cenário acima.
      delete process.env.VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER;

      let callCount = 0;
      const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(async () => {
        callCount += 1;
        if (callCount === 1) {
          // A PRIMEIRA chamada que chegar ao provedor falha (simula erro
          // de rede/provedor) — não sabemos de antemão se será a do
          // cenário "falho" ou "válido"; o que importa é que QUALQUER uma
          // falhando nunca contamina a outra.
          throw new Error("[teste] falha simulada do provedor");
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: "ok", tool_calls: undefined }, finish_reason: "stop" }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
            model: "gpt-5-mini",
          }),
        } as unknown as Response;
      });

      try {
        const uidFalha = uniqEtapa8g("uid_5falha");
        const uidValida = uniqEtapa8g("uid_5valida");
        await seedUsuario(uidFalha);
        await seedUsuario(uidValida);

        const [rFalha, rValida] = await Promise.allSettled([
          ciaSimularMensagemValeria.run(
            { requestId: uniqEtapa8g("req"), sessionId: uniqEtapa8g("sess"), texto: "Esta vai falhar.", modo: "llm_real", batchId: uniqEtapa8g("batch_falha"), maxCostUsdPerBatch: 0.25 },
            callerForEtapa8g(uidFalha)
          ),
          ciaSimularMensagemValeria.run(
            { requestId: uniqEtapa8g("req"), sessionId: uniqEtapa8g("sess"), texto: "Esta deve ter sucesso.", modo: "llm_real", batchId: uniqEtapa8g("batch_valida"), maxCostUsdPerBatch: 0.25 },
            callerForEtapa8g(uidValida)
          ),
        ]);

        // ACHADO desta própria sonda: um erro do provedor é tratado
        // GRACIOSAMENTE por `ValeriaLlmBrain` (vira `stopReason=PROVIDER_ERROR`,
        // outcome="no_reply_PROVIDER_ERROR") — `ciaSimularMensagemValeria.run()`
        // continua `ok:true` em AMBOS os casos (nunca rejeita por causa de
        // uma falha do provedor). A prova de isolamento está em `outcome`:
        // exatamente UMA execução nunca gerou resposta (a que falhou) e a
        // OUTRA gerou normalmente (a válida) — nenhuma contaminou a outra.
        expect(rFalha.status).toBe("fulfilled");
        expect(rValida.status).toBe("fulfilled");
        const outcomes =
          rFalha.status === "fulfilled" && rValida.status === "fulfilled"
            ? [(rFalha.value as { outcome: string | null }).outcome, (rValida.value as { outcome: string | null }).outcome]
            : [];
        expect(outcomes.filter((o) => o === "sent").length).toBe(1);
        expect(outcomes.filter((o) => o && o.startsWith("no_reply_")).length).toBe(1);

        expect(settled.length).toBe(2); // AMBAS liquidaram sua reserva em `finally` — nenhuma reserva presa.
        const zeroCostEntries = settled.filter((s) => s.actualCostUsd === 0);
        expect(zeroCostEntries.length).toBeGreaterThanOrEqual(1); // a que falhou nunca registra custo real > 0.
      } finally {
        fetchSpy.mockRestore();
        authSpy.mockRestore();
        reserveSpy.mockRestore();
        settleSpy.mockRestore();
        pilotAuthSpy.mockRestore();
      }
    });
  });
});
