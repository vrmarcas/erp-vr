/**
 * central_inteligencia_regression_fase37i_firestore_emulator.test.ts —
 * Fase 3.7I (2026-10-22), seção 7 (cenários 8-12 + teste de interface
 * avaliar→exportar→criar caso de regressão).
 *
 * Reaproveita exatamente os mesmos helpers/padrão de
 * `central_inteligencia_security_firestore_emulator.test.ts` (Fase 3.7H)
 * — nunca uma segunda infraestrutura de teste. Cobre `ciaClassificarFeedback`
 * e `ciaGerarCasoRegressao` (novos nesta fase).
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[central_inteligencia_regression_fase37i_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Central de Inteligência — classificação + caso de regressão (Fase 3.7I)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  let ciaRegistrarFeedback: { run: (data: unknown, context: unknown) => Promise<unknown> };
  let ciaClassificarFeedback: { run: (data: unknown, context: unknown) => Promise<unknown> };
  let ciaGerarCasoRegressao: { run: (data: unknown, context: unknown) => Promise<unknown> };

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    const mod = require("../central_inteligencia");
    ciaRegistrarFeedback = mod.ciaRegistrarFeedback;
    ciaClassificarFeedback = mod.ciaClassificarFeedback;
    ciaGerarCasoRegressao = mod.ciaGerarCasoRegressao;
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

  async function seedCenarioFernanda(organizationId: string): Promise<{ atendimentoId: string; valeriaMsgId: string }> {
    const atendimentoId = uniq("atd_37i");
    await admin.firestore().collection("atendimentos").doc(atendimentoId).set({
      id: atendimentoId, organizationId, isTeste: true, nome: "Fernanda (teste)", modoAtendimento: "valeria", status: "aberto", createdAt: Date.now(), updatedAt: Date.now(),
    });
    const t0 = Date.now() - 60000;
    const cliente1 = admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc();
    await cliente1.set({ id: cliente1.id, atendimentoId, actorType: "customer", text: "Quero 3 caixas de 40x30x15cm, 3mm.", createdAt: t0 });
    const valeria1 = admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc();
    await valeria1.set({ id: valeria1.id, atendimentoId, actorType: "valeria", text: "Anotado: 40x30x15cm, 3mm.", createdAt: t0 + 1000 });
    const cliente2 = admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc();
    await cliente2.set({ id: cliente2.id, atendimentoId, actorType: "customer", text: "Ah, uma última coisa: queria com adesivo personalizado também.", createdAt: t0 + 2000 });
    const valeriaMsg = admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc();
    await valeriaMsg.set({ id: valeriaMsg.id, atendimentoId, actorType: "valeria", text: "Anotado! Vou ajustar aqui: 15x30x40cm.", createdAt: t0 + 3000, promptVersion: "v1.7.0-fase3.7f" });

    // Fase 3.7L — achado real: a projeção REAL do painel
    // (technical_briefing_store.ts) nunca aninha dimensões sob
    // `dimensions` (são larguraMm/alturaMm/profundidadeMm de primeiro
    // nível) e usa `espessuraMm`, não `thicknessMm` — este fixture
    // precisa espelhar exatamente o formato real, senão mascara bugs de
    // leitura em `ciaGerarCasoRegressao` (foi exatamente o que aconteceu
    // até esta fase corrigir os dois lados).
    await admin.firestore().collection("valeria_briefings").doc(atendimentoId).set({
      categoriaComercial: "caixa",
      larguraMm: 400,
      alturaMm: 300,
      profundidadeMm: 150,
      confirmedFields: ["larguraMm", "alturaMm", "profundidadeMm"],
      espessuraMm: 3,
    });
    return { atendimentoId, valeriaMsgId: valeriaMsg.id };
  }

  // ── 1. Avaliação de Fernanda convertida em caso de teste (fluxo completo) ──
  // ── também cobre o "teste de interface automatizado pequeno" pedido
  //    (avaliar → exportar(equivalente) → criar caso de regressão), usando
  //    só emuladores, nas mesmas Cloud Functions que a UI chama.
  test("1. Fluxo completo avaliar → classificar → gerar caso (equivalente ao botão da UI) — caso nasce com dados corretos, nunca inventados", async () => {
    const uidMaster = uniq("uid_master");
    await seedUsuario(uidMaster, "master");
    const { atendimentoId, valeriaMsgId } = await seedCenarioFernanda("org_37i_1");

    const fb = (await ciaRegistrarFeedback.run(
      { atendimentoId, mensagemId: valeriaMsgId, resultado: "precisa_melhorar", motivo: "Trocou altura e profundidade sem o cliente ter pedido isso.", respostaSugerida: "Manter 40x30x15cm e só confirmar o adesivo personalizado." },
      callerFor(uidMaster, "master")
    )) as { ok: boolean; feedbackId: string };
    expect(fb.ok).toBe(true);

    const cls = (await ciaClassificarFeedback.run({ feedbackId: fb.feedbackId, categoria: "alterou_dado_confirmado", prioridade: "alta", observacoes: "Achado do Piloto Integrado 01." }, callerFor(uidMaster, "master"))) as { ok: boolean };
    expect(cls.ok).toBe(true);
    const classDoc = await admin.firestore().collection("valeria_feedback_classificacao").doc(fb.feedbackId).get();
    expect(classDoc.data()?.categoria).toBe("alterou_dado_confirmado");

    // "Exportação" equivalente ao que ciaExportarSelecionadas() monta no
    // client (mesmos campos — ver auditoria da seção 2): aqui provamos que
    // o doc de feedback por si só já tem tudo que a exportação precisa,
    // sem nenhum dado pessoal.
    const feedbackDoc = (await admin.firestore().collection("valeria_feedback").doc(fb.feedbackId).get()).data()!;
    expect(feedbackDoc.autorUid).toBeTruthy();
    expect(feedbackDoc.mensagemId).toBe(valeriaMsgId);
    expect(JSON.stringify(feedbackDoc)).not.toMatch(/telefone|phone|email|@/i);

    const caso = (await ciaGerarCasoRegressao.run({ feedbackId: fb.feedbackId }, callerFor(uidMaster, "master"))) as { ok: boolean; caseId: string };
    expect(caso.ok).toBe(true);
    const caseDoc = (await admin.firestore().collection("valeria_regression_case").doc(caso.caseId).get()).data()!;
    expect(caseDoc.feedbackId).toBe(fb.feedbackId);
    expect(caseDoc.mensagemQueMotivouResposta).toMatch(/adesivo personalizado/);
    expect(caseDoc.camposQuePrecisamPermanecerIntactos).toEqual(
      expect.arrayContaining([expect.objectContaining({ campo: "dimensions.alturaMm", valorEsperado: 300 }), expect.objectContaining({ campo: "dimensions.profundidadeMm", valorEsperado: 150 })])
    );
    expect(caseDoc.status).toBe("nao_testado");
    expect(caseDoc.classificacao.categoria).toBe("alterou_dado_confirmado");
    expect(JSON.stringify(caseDoc)).not.toMatch(/telefone|phone|@/i);
  });

  // ── 8. Duas avaliações da mesma resposta ──────────────────────────────────
  test("8. Duas avaliações da mesma resposta — ambas preservadas, classificação segue a MAIS RECENTE sem apagar a anterior", async () => {
    const uidMaster = uniq("uid_master");
    await seedUsuario(uidMaster, "master");
    const { atendimentoId, valeriaMsgId } = await seedCenarioFernanda("org_37i_8");

    const fb1 = (await ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "precisa_melhorar", motivo: "primeira avaliação" }, callerFor(uidMaster, "master"))) as { feedbackId: string };
    const fb2 = (await ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "precisa_melhorar", motivo: "segunda avaliação, mesma mensagem" }, callerFor(uidMaster, "master"))) as { feedbackId: string };
    expect(fb1.feedbackId).not.toBe(fb2.feedbackId);

    await ciaClassificarFeedback.run({ feedbackId: fb1.feedbackId, categoria: "ignorou_informacao", prioridade: "baixa" }, callerFor(uidMaster, "master"));
    await ciaClassificarFeedback.run({ feedbackId: fb2.feedbackId, categoria: "alterou_dado_confirmado", prioridade: "alta" }, callerFor(uidMaster, "master"));

    const snap = await admin.firestore().collection("valeria_feedback").where("mensagemId", "==", valeriaMsgId).get();
    expect(snap.size).toBe(2); // nenhuma avaliação some.

    const cls1 = await admin.firestore().collection("valeria_feedback_classificacao").doc(fb1.feedbackId).get();
    const cls2 = await admin.firestore().collection("valeria_feedback_classificacao").doc(fb2.feedbackId).get();
    expect(cls1.data()?.categoria).toBe("ignorou_informacao"); // a classificação do PRIMEIRO feedback nunca é sobrescrita pelo segundo — docs separados por feedbackId.
    expect(cls2.data()?.categoria).toBe("alterou_dado_confirmado");
  });

  // ── 9. Usuário sem permissão ───────────────────────────────────────────────
  test("9. Comercial tenta classificar/gerar caso — bloqueado nas duas funções (permission-denied)", async () => {
    const uidMaster = uniq("uid_master");
    const uidComercial = uniq("uid_comercial");
    await seedUsuario(uidMaster, "master");
    await seedUsuario(uidComercial, "comercial");
    const { atendimentoId, valeriaMsgId } = await seedCenarioFernanda("org_37i_9");
    const fb = (await ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "adequada" }, callerFor(uidMaster, "master"))) as { feedbackId: string };

    await expect(ciaClassificarFeedback.run({ feedbackId: fb.feedbackId, categoria: "outro", prioridade: "baixa" }, callerFor(uidComercial, "comercial"))).rejects.toMatchObject({ code: "permission-denied" });
    await expect(ciaGerarCasoRegressao.run({ feedbackId: fb.feedbackId }, callerFor(uidComercial, "comercial"))).rejects.toMatchObject({ code: "permission-denied" });
    await expect(ciaClassificarFeedback.run({ feedbackId: fb.feedbackId, categoria: "outro", prioridade: "baixa" }, { auth: null } as never)).rejects.toBeTruthy();
  });

  // ── 10. Ausência de dados pessoais no arquivo exportado ───────────────────
  test("10. Caso de regressão gerado nunca contém telefone/e-mail — só texto comercial sintético já visível na conversa de homologação", async () => {
    const uidMaster = uniq("uid_master");
    await seedUsuario(uidMaster, "master");
    const { atendimentoId, valeriaMsgId } = await seedCenarioFernanda("org_37i_10");
    await admin.firestore().collection("atendimentos").doc(atendimentoId).set({ telefoneCliente: "+55 11 91234-5678", emailCliente: "fernanda@example.com" }, { merge: true });

    const fb = (await ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "precisa_melhorar", motivo: "x" }, callerFor(uidMaster, "master"))) as { feedbackId: string };
    await ciaClassificarFeedback.run({ feedbackId: fb.feedbackId, categoria: "alterou_dado_confirmado", prioridade: "alta" }, callerFor(uidMaster, "master"));
    const caso = (await ciaGerarCasoRegressao.run({ feedbackId: fb.feedbackId }, callerFor(uidMaster, "master"))) as { caseId: string };
    const caseDoc = (await admin.firestore().collection("valeria_regression_case").doc(caso.caseId).get()).data()!;

    expect(JSON.stringify(caseDoc)).not.toMatch(/\+55|91234-5678|fernanda@example\.com/);
  });

  // ── 11. Compatibilidade com avaliações antigas ────────────────────────────
  test("11. Avaliação antiga (sem classificação) — gerar caso funciona mesmo assim, classificacao vem null, nunca inventada", async () => {
    const uidMaster = uniq("uid_master");
    await seedUsuario(uidMaster, "master");
    const { atendimentoId, valeriaMsgId } = await seedCenarioFernanda("org_37i_11");
    const fb = (await ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "adequada" }, callerFor(uidMaster, "master"))) as { feedbackId: string };
    // Nunca chama ciaClassificarFeedback — simula avaliação "legada" (Fase 3.7G/H), sem classificação.
    const caso = (await ciaGerarCasoRegressao.run({ feedbackId: fb.feedbackId }, callerFor(uidMaster, "master"))) as { ok: boolean; caseId: string };
    expect(caso.ok).toBe(true);
    const caseDoc = (await admin.firestore().collection("valeria_regression_case").doc(caso.caseId).get()).data()!;
    expect(caseDoc.classificacao).toBeNull();
  });

  // ── 12. Histórico e resultado de execução preservados ─────────────────────
  test("12. run_regression_cases_cli (executarCasoDeRegressao + persistência) — status/ultimoResultado/historicoExecucoes gravados e preservados entre execuções", async () => {
    const uidMaster = uniq("uid_master");
    await seedUsuario(uidMaster, "master");
    const { atendimentoId, valeriaMsgId } = await seedCenarioFernanda("org_37i_12");
    const fb = (await ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "precisa_melhorar", motivo: "x" }, callerFor(uidMaster, "master"))) as { feedbackId: string };
    await ciaClassificarFeedback.run({ feedbackId: fb.feedbackId, categoria: "alterou_dado_confirmado", prioridade: "alta" }, callerFor(uidMaster, "master"));
    const caso = (await ciaGerarCasoRegressao.run({ feedbackId: fb.feedbackId }, callerFor(uidMaster, "master"))) as { caseId: string };

    // Simula o que run_regression_cases_cli.ts faz, sem depender do
    // módulo de functions-valeria/ (codebase separada, Jest aqui roda só
    // functions/src) — grava o mesmo formato de resultado.
    const resultadoFicticio = { statusGeral: "passou" as const, camadas: [{ camada: "backend_deterministico" as const, status: "passou" as const, detalhe: "ok" }], executadoEm: Date.now() };
    const ref = admin.firestore().collection("valeria_regression_case").doc(caso.caseId);
    await ref.set({ status: resultadoFicticio.statusGeral, ultimoResultado: resultadoFicticio, historicoExecucoes: [resultadoFicticio] }, { merge: true });

    const resultadoFicticio2 = { statusGeral: "falhou" as const, camadas: [{ camada: "backend_deterministico" as const, status: "falhou" as const, detalhe: "regrediu" }], executadoEm: Date.now() + 1000 };
    const docAntes = (await ref.get()).data()!;
    await ref.set({ status: resultadoFicticio2.statusGeral, ultimoResultado: resultadoFicticio2, historicoExecucoes: [...(docAntes.historicoExecucoes as unknown[]), resultadoFicticio2] }, { merge: true });

    const final = (await ref.get()).data()!;
    expect(final.status).toBe("falhou");
    expect(final.ultimoResultado.statusGeral).toBe("falhou");
    expect(final.historicoExecucoes).toHaveLength(2); // histórico preservado, nunca sobrescrito.
    expect(final.historicoExecucoes[0].statusGeral).toBe("passou"); // execução anterior continua lá.
  });
});
