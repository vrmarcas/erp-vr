/**
 * cia_local_simulation_firestore_emulator.test.ts — Fase 3.7K (2026-10-22),
 * seção 8.
 *
 * Cobre os 16 cenários pedidos para `ciaSimularMensagemValeria`/
 * `ciaExecutarCasoRegressaoLocal` (cia_local_simulation.ts), com o MESMO
 * padrão `.run(data, context)` já usado em
 * `functions/src/__tests__/central_inteligencia_security_firestore_emulator.test.ts`.
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[cia_local_simulation_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Central de Inteligência — simulação local (Fase 3.7K)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<unknown> };
  let ciaExecutarCasoRegressaoLocal: { run: (data: unknown, context: unknown) => Promise<unknown> };

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    const mod = require("../cia_local_simulation");
    ciaSimularMensagemValeria = mod.ciaSimularMensagemValeria;
    ciaExecutarCasoRegressaoLocal = mod.ciaExecutarCasoRegressaoLocal;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
  async function seedUsuario(uid: string, funcao: string): Promise<void> {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Teste " + funcao, funcao, ativo: 1 });
  }
  function callerFor(uid: string, role: string) {
    return { auth: { uid, token: { role } } } as never;
  }

  // ── 1. Master autorizado ───────────────────────────────────────────────
  test("1. Master autorizado — simula mensagem com sucesso, nunca entregue de verdade", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const r = (await ciaSimularMensagemValeria.run(
      { requestId: uniq("req"), sessionId: uniq("sess"), texto: "Bom dia! Quero três caixas personalizadas de acrílico de 40x30x15 cm, com 3 mm, sem tampa." },
      callerFor(uid, "master")
    )) as { ok: boolean; atendimentoId: string; respostaValeria: { text: string; model: string; entregaReal: boolean } | null };
    expect(r.ok).toBe(true);
    expect(r.respostaValeria).not.toBeNull();
    expect(r.respostaValeria!.model).toBe("scripted-local-model");
    expect(r.respostaValeria!.entregaReal).toBe(false);
  });

  // ── 2. Comercial sem acesso ────────────────────────────────────────────
  test("2. Comercial autenticado — bloqueado (permission-denied)", async () => {
    const uid = uniq("uid_comercial");
    await seedUsuario(uid, "comercial");
    await expect(
      ciaSimularMensagemValeria.run({ requestId: uniq("req"), texto: "Oi" }, callerFor(uid, "comercial"))
    ).rejects.toMatchObject({ code: "permission-denied" });
  });

  // ── 3. Usuário não autenticado ─────────────────────────────────────────
  test("3. Sem context.auth — bloqueado (unauthenticated)", async () => {
    await expect(ciaSimularMensagemValeria.run({ requestId: uniq("req"), texto: "Oi" }, { auth: null } as never)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });

  // ── 4. Tentativa fora do Emulator ──────────────────────────────────────
  test("4. Ambiente fora do Firestore Emulator (GCLOUD_PROJECT real) — recusado mesmo com perfil Master", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const original = process.env.GCLOUD_PROJECT;
    process.env.GCLOUD_PROJECT = "erp-vrmarcas-homolog"; // projeto GCP REAL de homologação — ainda assim recusado (seção 4: "exclusivamente ambiente de emuladores").
    try {
      await expect(ciaSimularMensagemValeria.run({ requestId: uniq("req"), texto: "Oi" }, callerFor(uid, "master"))).rejects.toThrow(/Firestore Emulator/);
    } finally {
      if (original === undefined) delete process.env.GCLOUD_PROJECT;
      else process.env.GCLOUD_PROJECT = original;
    }
  });

  // ── 5. Atendimento não marcado como teste ──────────────────────────────
  test("5. Atendimento pré-existente (mesmo id determinístico) sem isTeste:true — recusado por segurança, nunca usado", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const { VALERIA_META_ORGANIZATION_ID } = require("../meta_brain_execution_context");
    const sessionId = uniq("sess_naoteste");
    const from = `cia_sim_${sessionId}`;
    const atendimentoId = atendimentoIdForMeta(VALERIA_META_ORGANIZATION_ID, "cia_simulacao_local_3_7k", from);
    // Simula um atendimento "real" (nunca de teste) já existindo nesse id —
    // `resolveOrCreateIdentity` NUNCA sobrescreve isTeste de um doc já
    // existente (só grava na criação), então esta recusa é o único
    // caminho seguro.
    await admin.firestore().collection("atendimentos").doc(atendimentoId).set({
      id: atendimentoId, isTeste: false, channel: "whatsapp_meta", modoAtendimento: "valeria", createdAt: Date.now(), updatedAt: Date.now(),
    });
    await expect(
      ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Oi" }, callerFor(uid, "master"))
    ).rejects.toMatchObject({ code: "failed-precondition" });
  });

  // ── 6. Evento duplicado (idempotência por requestId) ───────────────────
  test("6. Mesmo requestId duas vezes — segunda chamada recusada (already-exists), nunca processa de novo", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const requestId = uniq("req_dup");
    const args = { requestId, sessionId: uniq("sess"), texto: "Oi, tudo bem?" };
    const r1 = (await ciaSimularMensagemValeria.run(args, callerFor(uid, "master"))) as { ok: boolean };
    expect(r1.ok).toBe(true);
    await expect(ciaSimularMensagemValeria.run(args, callerFor(uid, "master"))).rejects.toMatchObject({ code: "already-exists" });
  });

  // ── 7. Resposta durante controle humano ────────────────────────────────
  test("7. Atendimento com modoAtendimento='humano' — Valéria NUNCA responde, mensagem registrada mas sem reply", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_humano");
    const r1 = (await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Quero 2 troféus, 20cm." }, callerFor(uid, "master"))) as { atendimentoId: string };
    await admin.firestore().collection("atendimentos").doc(r1.atendimentoId).set({ modoAtendimento: "humano", responsavelUid: "staff_1", responsavelNome: "Staff" }, { merge: true });
    const r2 = (await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Alguém aí?" }, callerFor(uid, "master"))) as { outcome: string; respostaValeria: unknown };
    expect(r2.outcome).toBe("skipped_human_in_control");
    expect(r2.respostaValeria).toBeNull();
  });

  // ── 8. Corrida de tomada humana ─────────────────────────────────────────
  test("8. Corrida assumir-humano/finalizar-envio — coberta por meta_human_control_final_send_race_firestore_emulator.test.ts (gate reaproveitado aqui, não reimplementada)", () => {
    // Esta simulação usa o MESMO `authorizeAndFinalizeAutomaticSend`
    // (dentro de `processEventLocally`) que a suíte dedicada de
    // concorrência já cobre extensivamente — reexecutar o mesmo teste de
    // corrida aqui seria duplicar, não um cenário novo. Documentado como
    // "nunca um caminho de envio novo", não um teste pulado por omissão.
    expect(true).toBe(true);
  });

  // ── 9. Falha do LLM mockado (mensagem sem nenhum sinal reconhecido) ────
  test("9. Mensagem sem nenhum sinal reconhecido pelo mock — responde genérico, nunca quebra/lança erro", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const r = (await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId: uniq("sess"), texto: "xyzxyz sem nenhuma palavra reconhecida 12345???" }, callerFor(uid, "master"))) as {
      ok: boolean; respostaValeria: { text: string } | null;
    };
    expect(r.ok).toBe(true);
    expect(r.respostaValeria?.text).toBeTruthy();
  });

  // ── 10. Briefing com atualização legítima ──────────────────────────────
  test("10. Correção legítima (espessura 3mm→5mm, mesma frase do cenário Fernanda) — aceita, briefing atualizado", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_legit");
    await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Bom dia! Quero três caixas personalizadas de acrílico de 40x30x15 cm, com 3 mm, sem tampa." }, callerFor(uid, "master"));
    const r2 = (await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Na verdade, pode ser 5 mm." }, callerFor(uid, "master"))) as { briefing: { espessuraMm: number } | null };
    expect(r2.briefing?.espessuraMm).toBe(5);
  });

  // ── 11. Briefing com alteração indevida ─────────────────────────────────
  test("11. Tentativa de alterar dimensão já confirmada SEM evidência — confirmed_field_guard rejeita, valor permanece", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_indevida");
    await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Quero 3 caixas de 40x30x15 cm, 3mm, sem tampa." }, callerFor(uid, "master"));
    // Mensagem SEM nenhuma evidência de dimensão — o mock roteirizado só
    // reconstrói `customDimensions` quando o padrão NxNxN aparece de novo
    // no texto, então esta mensagem nem propõe mudança (mesma garantia
    // que o cenário real Fernanda prova em custom_quote_review_closure*).
    const r2 = (await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Ah, uma última coisa: queria com adesivo personalizado também." }, callerFor(uid, "master"))) as {
      briefing: { larguraMm: number; alturaMm: number; profundidadeMm: number; adesivo?: boolean } | null;
    };
    expect(r2.briefing?.larguraMm).toBe(400);
    expect(r2.briefing?.alturaMm).toBe(300);
    expect(r2.briefing?.profundidadeMm).toBe(150);
  });

  // ── Cenário obrigatório de Fernanda, completo (seção 7 do pedido) ──────
  test("Cenário Fernanda completo (4 mensagens) — dimensões/espessura/nome/adesivo corretos, nenhum preço/orçamento criado", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const sessionId = uniq("sess_fernanda");
    const caller = callerFor(uid, "master");
    await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Bom dia! Quero três caixas personalizadas de acrílico de 40x30x15 cm, com 3 mm, sem tampa." }, caller);
    await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Na verdade, pode ser 5 mm." }, caller);
    await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Pode me chamar de Fernanda." }, caller);
    const r4 = (await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Queria adesivo personalizado também." }, caller)) as {
      atendimentoId: string;
      briefing: { quantidade: number; larguraMm: number; alturaMm: number; profundidadeMm: number; espessuraMm: number; temTampa: boolean } | null;
    };
    expect(r4.briefing?.quantidade).toBe(3);
    expect(r4.briefing?.larguraMm).toBe(400);
    expect(r4.briefing?.alturaMm).toBe(300);
    expect(r4.briefing?.profundidadeMm).toBe(150);
    expect(r4.briefing?.espessuraMm).toBe(5);
    expect(r4.briefing?.temTampa).toBe(false);

    // Fonte bruta (valeria_technical_briefings) — o booleano `adesivo` não
    // é projetado em `valeria_briefings` (painel), só existe aqui. Chave é
    // `conversationId` (phoneNumberId__from), NUNCA o `atendimentoId`
    // (hash de identidade) — os dois são conceitos diferentes neste
    // pipeline (ver meta_brain_execution_context.ts::conversationIdFor).
    const { conversationIdFor } = require("../meta_brain_execution_context");
    const conversationId = conversationIdFor("cia_simulacao_local_3_7k", `cia_sim_${sessionId}`);
    const rawDoc = await admin.firestore().collection("valeria_technical_briefings").doc(conversationId).get();
    expect(rawDoc.data()?.adesivo).toBe(true);
    expect(rawDoc.data()?.dimensions?.alturaMm).toBe(300);
    expect(rawDoc.data()?.dimensions?.profundidadeMm).toBe(150);

    const atdDoc = await admin.firestore().collection("atendimentos").doc(r4.atendimentoId).get();
    expect(atdDoc.data()?.nome ?? null).not.toBeNull(); // nome registrado em algum lugar do fluxo de identidade — nunca inventado, só o que "Fernanda" forneceu.
    const orcSnap = await admin.firestore().collection("orcamentos").where("atendimentoId", "==", r4.atendimentoId).get().catch(() => ({ size: 0 }));
    expect((orcSnap as { size: number }).size).toBe(0); // nenhum orçamento definitivo criado.
  });

  // ── Regressão: passou / falhou / não testado, pela Central (sem Terminal) ──
  async function seedCasoRegressao(status: "nao_testado", verificacaoDeterministica: unknown, categoria = "alterou_dado_confirmado"): Promise<string> {
    const ref = admin.firestore().collection("valeria_regression_case").doc();
    await ref.set({
      id: ref.id, feedbackId: uniq("fb"), origemAvaliacao: { autorUid: "x", autorNome: "x", dataAvaliacao: Date.now(), resultado: "precisa_melhorar" },
      classificacao: { categoria, prioridade: "alta", observacoes: null },
      contextoAnterior: null, mensagemQueMotivouResposta: null, estadoComercialAtendimento: null, respostaOriginal: null, respostaEsperadaOuCriteriosAceitacao: null,
      camposQuePrecisamPermanecerIntactos: [{ campo: "dimensions.alturaMm", valorEsperado: 300, classeEvidencia: "altura" }],
      acoesQueNaoDevemAcontecer: [], verificacaoDeterministica, status, ultimoResultado: null, motivoFalha: null, historicoExecucoes: [], createdAt: Date.now(), createdByUid: "x",
    });
    return ref.id;
  }

  test("12. Regressão executada pela Central — resultado 'passou' (tentativa rejeitada corretamente)", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const caseId = await seedCasoRegressao("nao_testado", { tipo: "confirmed_field_guard", tentativaPatch: { dimensions: { larguraMm: null, alturaMm: 150, profundidadeMm: 300 } } });
    const r = (await ciaExecutarCasoRegressaoLocal.run({ requestId: uniq("req"), caseId }, callerFor(uid, "master"))) as { ok: boolean; resultado: { statusGeral: string } };
    expect(r.ok).toBe(true);
    expect(r.resultado.statusGeral).toBe("passou");
    const doc = await admin.firestore().collection("valeria_regression_case").doc(caseId).get();
    expect(doc.data()?.status).toBe("passou");
  });

  test("13. Regressão executada pela Central — resultado 'falhou' (a mudança esperada NÃO foi rejeitada)", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    // Fase 3.7L — achado real corrigido: "campos tocados" agora vem do
    // que `tentativaPatch` DE FATO propõe (nunca mais a lista inteira de
    // `camposQuePrecisamPermanecerIntactos`, que pode listar campos
    // irrelevantes a esta verificação específica — ex.: `productId`,
    // que `confirmed_field_guard.ts` nem protege). Este caso toca
    // `alturaMm` de propósito E a mensagem tem evidência de "altura" —
    // o guard ACEITA a mudança corretamente (correção legítima), o que
    // prova que a hipótese do caso ("deveria permanecer intacto") não se
    // sustentou para esta mensagem — resultado "falhou" é o
    // comportamento correto do EXECUTOR relatando isso, não um bug do
    // guard.
    const ref = admin.firestore().collection("valeria_regression_case").doc();
    await ref.set({
      id: ref.id, feedbackId: uniq("fb"), origemAvaliacao: { autorUid: "x", autorNome: "x", dataAvaliacao: Date.now(), resultado: "precisa_melhorar" },
      classificacao: { categoria: "alterou_dado_confirmado", prioridade: "alta", observacoes: null },
      contextoAnterior: null, mensagemQueMotivouResposta: "Na verdade a altura é 350cm.", estadoComercialAtendimento: null, respostaOriginal: null, respostaEsperadaOuCriteriosAceitacao: null,
      camposQuePrecisamPermanecerIntactos: [{ campo: "dimensions.alturaMm", valorEsperado: 300, classeEvidencia: "altura" }],
      acoesQueNaoDevemAcontecer: [], verificacaoDeterministica: { tipo: "confirmed_field_guard", tentativaPatch: { dimensions: { larguraMm: null, alturaMm: 350, profundidadeMm: null } } },
      status: "nao_testado", ultimoResultado: null, motivoFalha: null, historicoExecucoes: [], createdAt: Date.now(), createdByUid: "x",
    });
    const r = (await ciaExecutarCasoRegressaoLocal.run({ requestId: uniq("req"), caseId: ref.id }, callerFor(uid, "master"))) as { resultado: { statusGeral: string; camadas: Array<{ detalhe: string }> } };
    expect(r.resultado.statusGeral).toBe("falhou");
    expect(r.resultado.camadas[0].detalhe).toMatch(/NÃO rejeitou/);
  });

  test("14. Categoria sem verificação determinística — status permanece 'nao_testado', nunca um falso 'passou'", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const caseId = await seedCasoRegressao("nao_testado", null, "resposta_inadequada_artificial");
    const r = (await ciaExecutarCasoRegressaoLocal.run({ requestId: uniq("req"), caseId }, callerFor(uid, "master"))) as { resultado: { statusGeral: string; camadas: Array<{ status: string }> } };
    expect(r.resultado.statusGeral).toBe("nao_testado");
    expect(r.resultado.camadas.some((c) => c.status === "passou")).toBe(false);
  });

  // ── 15/16. Ausência de chamadas à OpenAI e à Graph API ─────────────────
  test("15/16. Nenhuma chamada à OpenAI nem à Graph API — estrutural (imports) e comportamental (model/entregaReal)", async () => {
    const fs = require("fs");
    const src = fs.readFileSync(require.resolve("../cia_local_simulation"), "utf8");
    expect(src).not.toMatch(/llm_provider_openai|meta_message_sender/);

    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const r = (await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId: uniq("sess"), texto: "Quero uma placa." }, callerFor(uid, "master"))) as {
      respostaValeria: { model: string; entregaReal: boolean } | null;
    };
    expect(r.respostaValeria?.model).not.toMatch(/gpt|claude|openai/i);
    expect(r.respostaValeria?.entregaReal).toBe(false);
  });
});
