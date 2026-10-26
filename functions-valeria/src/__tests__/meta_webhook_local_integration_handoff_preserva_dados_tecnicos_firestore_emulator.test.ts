/**
 * meta_webhook_local_integration_handoff_preserva_dados_tecnicos_firestore_emulator.test.ts
 * — Implantação Controlada, Etapa 7B (2026-10-26).
 *
 * ACHADO REAL (Etapa 7A, cenário B8): quando a mesma mensagem do cliente
 * trazia um sinal de produto válido (ex.: dimensões) E um motivo de
 * handoff (ex.: pergunta sobre desconto), `buildScriptedLlmToolCallingClient`
 * só emitia a chamada de `transferir_para_humano` — `atualizar_qualificacao`
 * nunca era chamada, e o dado técnico era silenciosamente perdido.
 *
 * CAUSA RAIZ CONFIRMADA (Etapa 7B): a limitação era exclusiva do mock —
 * `ValeriaLlmBrain` (`meta_brain_llm.ts`, `maxToolCallsPerResponse: 3`)
 * já suporta múltiplas chamadas de ferramenta numa única resposta, e
 * `executeTool` (`meta_brain_tools.ts`) nunca aborta o laço de execução
 * em caso de falha de uma chamada (cada `ToolExecutionResult` é isolado,
 * nunca lança). Corrigido em `meta_webhook_local_integration.ts`: quando
 * handoff E sinal de produto coexistem na mesma mensagem, o mock agora
 * emite as DUAS chamadas (dado técnico primeiro, handoff depois).
 *
 * `DISCOUNT_PATTERNS` em `handoff_detector.ts` (a causa do handoff em B8)
 * é uma regra comercial DOCUMENTADA e INTENCIONAL — "a IA nunca negocia
 * preço/desconto, handoff sempre que o cliente mencionar desconto" — não
 * foi alterada nem enfraquecida nesta etapa.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_webhook_local_integration_handoff_preserva_dados_tecnicos_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Etapa 7B — handoff humano preserva dados técnicos da mesma mensagem", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");
  let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<any> };

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    ciaSimularMensagemValeria = require("../cia_local_simulation").ciaSimularMensagemValeria;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
  function callerFor(uid: string, role: string) {
    return { auth: { uid, token: { role } } } as never;
  }
  async function seedUsuario(uid: string, funcao: string): Promise<void> {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Teste " + funcao, funcao, ativo: 1 });
  }
  function atendimentoIdFor(sessionId: string): string {
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { VALERIA_META_ORGANIZATION_ID } = require("../meta_brain_execution_context");
    return atendimentoIdForMeta(VALERIA_META_ORGANIZATION_ID, "cia_simulacao_local_3_7k", `cia_sim_${sessionId}`);
  }

  // ── 1. Dados técnicos + pedido EXPLÍCITO de humano na mesma mensagem ──
  test("1. Dimensões + 'quero falar com atendente humano' na mesma mensagem: handoff vence a resposta final, mas o dado técnico é preservado", async () => {
    const uid = uniq("uid_7b_1");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_7b_1");

    const r = await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura, quero falar com um atendente humano." },
      callerFor(uid, "master")
    );
    expect(r.ok).toBe(true);
    expect(r.respostaValeria.text).toMatch(/transferir|atendente/i);
    expect(r.modoAtendimento).toBe("humano");
    expect(r.handoffHumanoSimulado.aplicado).toBe(true);
    expect(r.handoffHumanoSimulado.motivo).toBe("CUSTOMER_REQUEST");
    expect(r.briefing.larguraMm).toBe(800); // preservado — nunca perdido.
    expect(r.briefing.alturaMm).toBe(500);
  });

  // ── 2. Dados técnicos + pergunta sobre desconto (o próprio B8 corrigido) ──
  test("2. Dimensões + pergunta sobre desconto (cenário B8 original): handoff por DISCOUNT_REQUEST, dado técnico agora preservado", async () => {
    const uid = uniq("uid_7b_2");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_7b_2");

    await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Quero uma placa de acrílico." }, callerFor(uid, "master"));
    const r = await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "80 cm de largura por 50 cm de altura, e já de quebra queria saber se tem desconto para pagamento à vista." },
      callerFor(uid, "master")
    );
    expect(r.handoffHumanoSimulado.aplicado).toBe(true);
    expect(r.handoffHumanoSimulado.motivo).toBe("DISCOUNT_REQUEST");
    // O ACHADO DA ETAPA 7A: antes da correção, os dois campos abaixo
    // ficavam `null` — agora preservados.
    expect(r.briefing.larguraMm).toBe(800);
    expect(r.briefing.alturaMm).toBe(500);
  });

  // ── 3. Pedido simples de desconto SEM dados técnicos ──
  test("3. Só pergunta sobre desconto, sem nenhum dado técnico: handoff dispara mesmo assim (regra comercial legítima, documentada em handoff_detector.ts — não alterada), nunca inventa dado nenhum", async () => {
    const uid = uniq("uid_7b_3");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_7b_3");

    const r = await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "Vocês dão desconto?" },
      callerFor(uid, "master")
    );
    expect(r.handoffHumanoSimulado.aplicado).toBe(true);
    expect(r.handoffHumanoSimulado.motivo).toBe("DISCOUNT_REQUEST");
    // Nenhum dado técnico — nada para preservar, nada inventado.
    expect(r.briefing).toBeNull();
  });

  // ── 4. Handoff explícito sem dados técnicos (nunca regredir) ──
  test("4. Só 'quero falar com atendente humano', sem nenhum dado técnico: comportamento idêntico ao de antes da correção", async () => {
    const uid = uniq("uid_7b_4");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_7b_4");

    const r = await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "Quero falar com um atendente humano." },
      callerFor(uid, "master")
    );
    expect(r.handoffHumanoSimulado.aplicado).toBe(true);
    expect(r.handoffHumanoSimulado.motivo).toBe("CUSTOMER_REQUEST");
    expect(r.respostaValeria.text).toMatch(/transferir|atendente/i);
  });

  // ── 5. Dados técnicos INCOMPLETOS + handoff ──
  test("5. Só largura/altura (sem espessura/quantidade) + pedido de humano: o que foi informado é preservado, nada inventado para o que falta", async () => {
    const uid = uniq("uid_7b_5");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_7b_5");

    const r = await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura, mas quero falar com um atendente humano primeiro." },
      callerFor(uid, "master")
    );
    expect(r.handoffHumanoSimulado.aplicado).toBe(true);
    expect(r.briefing.larguraMm).toBe(800);
    expect(r.briefing.alturaMm).toBe(500);
    expect(r.briefing.espessuraMm).toBeNull(); // nunca inventado.
    expect(r.briefing.quantidade).toBeNull(); // nunca inventado.
  });

  // ── 6. Medidas corrigidas antes da transferência ──
  test("6. Cliente corrige a largura e, na mesma mensagem, pede humano: a correção (quando reconhecível) é aplicada antes do handoff, nunca descartada por causa dele", async () => {
    const uid = uniq("uid_7b_6");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_7b_6");

    await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura." },
      callerFor(uid, "master")
    );
    const r = await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "90 cm de largura por 50 cm de altura, e quero falar com um atendente humano." },
      callerFor(uid, "master")
    );
    expect(r.handoffHumanoSimulado.aplicado).toBe(true);
    expect(r.briefing.larguraMm).toBe(900); // correção aplicada, nunca perdida pelo handoff.
    expect(r.briefing.alturaMm).toBe(500);
  });

  // ── 7. Falha de persistência antes do handoff: o handoff prossegue mesmo assim ──
  test("7. Falha de execução de atualizar_qualificacao (VALIDATION_ERROR legítimo) não impede transferir_para_humano de rodar depois, na mesma passagem de executeTool — nunca aborta o laço", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { buildTrustedExecutionContext } = require("../meta_brain_execution_context");
    const uid = uniq("uid_7b_7");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_7b_7");
    const from = `cia_sim_${sessionId}`;
    const context = await buildTrustedExecutionContext("cia_simulacao_local_3_7k", from, null);

    // Entrada deliberadamente malformada (igual à que um LLM real com bug
    // poderia emitir): customDimensions com só larguraCm, sem alturaCm —
    // o próprio validador real rejeita isso (VALIDATION_ERROR), nunca
    // simulado/forçado por fora.
    const falha = await executeTool("atualizar_qualificacao", { customDimensions: { larguraCm: 80 } }, context);
    expect(falha.ok).toBe(false);
    expect(falha.errorCode).toBe("VALIDATION_ERROR");

    // A MESMA chamada de executeTool para transferir_para_humano, logo
    // depois, roda normalmente — nunca abortada pela falha anterior
    // (arquitetura real: cada ToolExecutionResult é isolado, nunca lança
    // para fora de executeTool, exatamente como meta_brain_llm.ts's
    // `for (const call of toolCalls)` já pressupõe).
    const handoff = await executeTool("transferir_para_humano", { textoCliente: "Quero falar com um atendente humano." }, context);
    expect(handoff.ok).toBe(true);
    expect((handoff.data as { requiresHuman: boolean }).requiresHuman).toBe(true);
  });

  // ── 8. Mensagem enviada DEPOIS de já estar sob controle humano ──
  test("8. Mensagem após handoff: bloqueio automático se mantém (nunca regride E19/E20 da Etapa 7A)", async () => {
    const uid = uniq("uid_7b_8");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_7b_8");

    await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura." },
      callerFor(uid, "master")
    );
    await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "Quero falar com um atendente humano." },
      callerFor(uid, "master")
    );
    const r3 = await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId, texto: "Alô? Alguém aí?" },
      callerFor(uid, "master")
    );
    expect(r3.outcome).toBe("skipped_human_in_control");
    expect(r3.respostaValeria).toBeNull(); // nenhuma resposta automática.
    expect(r3.modoAtendimento).toBe("humano");
  });

  // ── 9. Caller não-Master ──
  test("9. Usuário não-Master é rejeitado antes de qualquer escrita (permission-denied)", async () => {
    const uid = uniq("uid_7b_9");
    await seedUsuario(uid, "comercial");
    const sessionId = uniq("sess_7b_9");
    await expect(
      ciaSimularMensagemValeria.run(
        { requestId: uniq("req"), sessionId, texto: "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura, quero falar com humano." },
        callerFor(uid, "comercial")
      )
    ).rejects.toMatchObject({ code: "permission-denied" });
  });

  // ── 10. Atendimento sem isTeste:true ──
  test("10. Atendimento pré-existente sem isTeste:true é recusado (failed-precondition)", async () => {
    const uid = uniq("uid_7b_10");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_7b_10");
    const atendimentoId = atendimentoIdFor(sessionId);
    const { ATENDIMENTOS_COL } = require("../meta_identity_bridge");
    await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).set({
      id: atendimentoId, isTeste: false, channel: "whatsapp_meta", modoAtendimento: "valeria", createdAt: Date.now(), updatedAt: Date.now(),
    });
    await expect(
      ciaSimularMensagemValeria.run(
        { requestId: uniq("req"), sessionId, texto: "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura." },
        callerFor(uid, "master")
      )
    ).rejects.toMatchObject({ code: "failed-precondition" });
  });

  // ── 11. Projeto de produção bloqueado ──
  test("11. Tentativa a partir de GCLOUD_PROJECT=erp-vrmarcas (produção) é bloqueada pela guarda de ambiente, nada é escrito", async () => {
    const uid = uniq("uid_7b_11");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_7b_11");
    const atendimentoId = atendimentoIdFor(sessionId);
    const original = process.env.GCLOUD_PROJECT;
    process.env.GCLOUD_PROJECT = "erp-vrmarcas";
    try {
      await expect(
        ciaSimularMensagemValeria.run(
          { requestId: uniq("req"), sessionId, texto: "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura." },
          callerFor(uid, "master")
        )
      ).rejects.toThrow(/Firestore Emulator/);
    } finally {
      if (original === undefined) delete process.env.GCLOUD_PROJECT;
      else process.env.GCLOUD_PROJECT = original;
    }
    const atd = await admin.firestore().collection(require("../meta_identity_bridge").ATENDIMENTOS_COL).doc(atendimentoId).get();
    expect(atd.exists).toBe(false);
  });

  // ── 12. Nenhuma chamada real a Meta/OpenAI/Chatvolt nesta bateria ──
  test("12. buildScriptedLlmToolCallingClient e o caminho de handoff simulado nunca importam cliente OpenAI real nem Graph API — confirmado por inspeção estática do módulo corrigido", () => {
    const fs = require("fs");
    const path = require("path");
    const src = fs.readFileSync(path.resolve(__dirname, "../meta_webhook_local_integration.ts"), "utf8") as string;
    // O módulo PODE importar OpenAiToolCallingClient (opt-in explícito,
    // nunca usado pela Central — ver cia_local_simulation.ts, que recusa
    // rodar se VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER=openai_real) — o
    // que nunca pode existir é uma chamada à Graph API real (fetch para
    // graph.facebook.com) em qualquer caminho deste arquivo.
    expect(src).not.toMatch(/graph\.facebook\.com/);
    expect(src).not.toMatch(/chatvolt/i);
    // A função corrigida (`buildScriptedLlmToolCallingClient`) nunca
    // chama `fetch`/HTTP — só monta objetos locais determinísticos.
    const inicioFn = src.indexOf("export function buildScriptedLlmToolCallingClient");
    const fimFn = src.indexOf("\n}\n", inicioFn) + 3;
    const corpoFn = src.slice(inicioFn, fimFn);
    expect(corpoFn).not.toMatch(/fetch\(/);
    expect(corpoFn).not.toMatch(/openai/i);
  });
});
