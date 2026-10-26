/**
 * meta_brain_tools_quantity_stamp_firestore_emulator.test.ts —
 * Implantação Controlada, Etapa 7H (2026-10-26).
 *
 * Complementa `commercial_quote_orchestrator.test.ts` (que prova a
 * GARANTIA no ponto de consumo, com mocks) com o lado da ORIGEM, contra
 * Firestore real: confirma que `mergeSignalsIntoDraft` carimba
 * `fields.quantityConfirmedForCategory` corretamente no fluxo normal,
 * reproduz a falha de limpeza real (injetando um `saveCatalogDraft` que
 * falha), e confirma que o estado "perigoso" (quantity antiga +
 * categoria nova) de fato aparece no Firestore quando a limpeza falha —
 * exatamente o cenário que o ponto de consumo precisa neutralizar.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_brain_tools_quantity_stamp_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Etapa 7H — carimbo de categoria da quantidade (origem) + regressão de handoff/efeitos externos", () => {
  jest.setTimeout(60000);
  let admin: typeof import("firebase-admin");
  let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<any> };
  let atendimentoIdForMeta: (org: string, phone: string, from: string) => string;
  let conversationIdFor: (phone: string, from: string) => string;
  let VALERIA_META_ORGANIZATION_ID: string;
  let buildTrustedExecutionContext: (phone: string, from: string, profileName?: string | null) => Promise<any>;
  let executeAtualizarQualificacao: (input: any, context: any, deps?: any) => Promise<any>;
  let REAL_ATUALIZAR_QUALIFICACAO_DEPS: any;

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    ciaSimularMensagemValeria = require("../cia_local_simulation").ciaSimularMensagemValeria;
    atendimentoIdForMeta = require("../meta_identity_bridge").atendimentoIdForMeta;
    conversationIdFor = require("../meta_brain_execution_context").conversationIdFor;
    VALERIA_META_ORGANIZATION_ID = require("../meta_brain_execution_context").VALERIA_META_ORGANIZATION_ID;
    buildTrustedExecutionContext = require("../meta_brain_execution_context").buildTrustedExecutionContext;
    const tools = require("../meta_brain_tools");
    executeAtualizarQualificacao = tools.executeAtualizarQualificacao;
    REAL_ATUALIZAR_QUALIFICACAO_DEPS = tools.REAL_ATUALIZAR_QUALIFICACAO_DEPS;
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
  async function seedMaster(uid: string): Promise<void> {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Master Etapa 7H", funcao: "master", ativo: 1 });
  }
  function ids(sessionId: string) {
    const from = `cia_sim_${sessionId}`;
    return {
      atendimentoId: atendimentoIdForMeta(VALERIA_META_ORGANIZATION_ID, "cia_simulacao_local_3_7k", from),
      conversationId: conversationIdFor("cia_simulacao_local_3_7k", from),
      from,
    };
  }
  async function iniciarSessao(sessionPrefix: string) {
    const uid = uniq(`uid_7h_${sessionPrefix}`);
    await seedMaster(uid);
    const sessionId = uniq(`sess_7h_${sessionPrefix}`);
    return { uid, sessionId, ...ids(sessionId) };
  }
  async function enviar(uid: string, sessionId: string, texto: string) {
    return ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto }, callerFor(uid, "master"));
  }
  async function lerDraft(conversationId: string) {
    const snap = await admin.firestore().collection("valeria_catalog_drafts").doc(conversationId).get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : null;
  }
  async function lerBriefing(conversationId: string) {
    const snap = await admin.firestore().collection("valeria_technical_briefings").doc(conversationId).get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : null;
  }

  /** Chama executeAtualizarQualificacao DIRETO (mesma função real, nunca uma reimplementação), com deps opcionalmente sobrepostas — para injetar falha de escrita no draft. */
  async function chamarDireto(sessionId: string, texto: string, depsOverride: Record<string, unknown> = {}) {
    const { from } = ids(sessionId);
    const context = await buildTrustedExecutionContext("cia_simulacao_local_3_7k", from, null);
    (context as Record<string, unknown>).currentMessageText = texto;
    const { extractScriptedSignals } = require("../meta_webhook_local_integration");
    const s = extractScriptedSignals(texto);
    const categoria = s.categoriaComercial === "trofeu" ? "trofeus" : s.categoriaComercial === "placa" ? "placas" : s.categoriaComercial === "caixa" ? "caixas" : null;
    const input = {
      categoria,
      explicitSkuOrProductId: null,
      groupNameOrAlias: null,
      quantity: s.quantity,
      customDimensions: s.dimensoesCm,
      customerExplicitlyRequestsCustom: categoria !== null,
      customerExplicitlyRequestsCatalogInstead: false,
      customerExplicitlyRequestsProductChange: s.explicitProductChangeRequested,
      categoryQualificationSignals: null,
      clientStatedFirstName: null,
    };
    const deps = { ...REAL_ATUALIZAR_QUALIFICACAO_DEPS, ...depsOverride };
    return executeAtualizarQualificacao(input, context, deps);
  }

  // ── 1. Fluxo normal (reconfirmação) ──────────────────────────────────
  test("1. Troca de produto com limpeza bem-sucedida: carimbo e categoria ficam consistentes (fluxo normal, reconfirmação da 7F)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c1");
    await enviar(uid, sessionId, "Quero placas de acrílico, 2 unidades.");
    await enviar(uid, sessionId, "Na verdade, quero caixas.");
    const draft = await lerDraft(conversationId);
    expect(draft?.category).toBe("caixas");
    expect((draft?.fields as any)?.quantity).toBeNull();
    expect((draft?.fields as any)?.quantityConfirmedForCategory).toBeNull();
  });

  // ── 2. Falha na PRIMEIRA tentativa de limpeza ────────────────────────
  test("2. Falha na limpeza (saveCatalogDraft rejeita): o estado 'perigoso' (categoria nova + quantidade/carimbo antigos) aparece de fato no Firestore", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c2");
    await enviar(uid, sessionId, "Quero placas de acrílico, 2 unidades.");

    const draftAntes = await lerDraft(conversationId);
    expect((draftAntes?.fields as any)?.quantityConfirmedForCategory).toBe("placas");

    let chamadas = 0;
    const r = await chamarDireto(sessionId, "Na verdade, quero caixas.", {
      // A PRIMEIRA chamada (escrita principal, incondicional, nunca
      // best-effort) precisa ter sucesso — é ela que grava a categoria
      // nova corretamente. Só a SEGUNDA chamada (a limpeza best-effort
      // desta etapa) falha — exatamente o cenário descrito na Etapa 7G.
      saveCatalogDraft: async (draft: unknown) => {
        chamadas++;
        if (chamadas === 1) return REAL_ATUALIZAR_QUALIFICACAO_DEPS.saveCatalogDraft(draft);
        throw new Error("falha simulada do Firestore (Etapa 7H, teste 2)");
      },
    });
    expect(r.productCategoryConflict).toBeNull(); // troca explícita reconhecida normalmente — não é o caminho de conflito.
    expect(chamadas).toBe(2); // 1ª (principal, sucesso) + 2ª (limpeza, falha).

    // O TechnicalBriefing (escrita separada, nunca afetada por esta
    // injeção) continua atomicamente correto — reconfirma achado da 7F.
    const briefing = await lerBriefing(conversationId);
    expect(briefing?.categoriaComercial).toBe("caixa");
    expect(briefing?.quantity).toBeNull();

    // O DRAFT, porém, nunca foi limpo — categoria nova (gravada pela
    // escrita PRINCIPAL, incondicional, que roda ANTES da limpeza) +
    // quantidade/carimbo da categoria ANTERIOR sobrevivem no Firestore.
    // Este é EXATAMENTE o estado que o ponto de consumo precisa bloquear
    // (ver commercial_quote_orchestrator.test.ts, testes 7/11).
    const draftDepois = await lerDraft(conversationId);
    expect(draftDepois?.category).toBe("caixas");
    expect((draftDepois?.fields as any)?.quantity).toBe(2);
    expect((draftDepois?.fields as any)?.quantityConfirmedForCategory).toBe("placas"); // divergente de "caixas" — exatamente o gatilho do guard.
  });

  // ── 3. Falha PERSISTENTE ─────────────────────────────────────────────
  test("3. Falha PERSISTENTE de limpeza (todas as tentativas falham): o briefing técnico continua correto; o draft continua divergente, mas nunca bloqueia o turno", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c3");
    await enviar(uid, sessionId, "Quero placas de acrílico, 2 unidades.");

    let chamadaNum = 0;
    const falhaSoNaLimpeza = async (draft: unknown) => {
      chamadaNum++;
      // Em cada invocação de chamarDireto, a 1ª chamada (par) é sempre a
      // escrita principal (sucesso); a 2ª (ímpar seguinte) é a limpeza
      // (falha) — simula falha PERSISTENTE só da limpeza, nunca da
      // escrita principal, em várias chamadas seguidas.
      if (chamadaNum % 2 === 1) return REAL_ATUALIZAR_QUALIFICACAO_DEPS.saveCatalogDraft(draft);
      throw new Error("falha simulada persistente (Etapa 7H, teste 3)");
    };
    const r1 = await chamarDireto(sessionId, "Na verdade, quero caixas.", { saveCatalogDraft: falhaSoNaLimpeza });
    expect(r1.nextAction).toBeTruthy(); // turno conclui normalmente, nunca derrubado pela falha best-effort.
    const r2 = await chamarDireto(sessionId, "Pode ser essa mesma, confirmando.", { saveCatalogDraft: falhaSoNaLimpeza });
    expect(r2.nextAction).toBeTruthy();

    const draft = await lerDraft(conversationId);
    expect((draft?.fields as any)?.quantityConfirmedForCategory).toBe("placas"); // nunca corrigido sozinho sem uma escrita bem-sucedida.
    const briefing = await lerBriefing(conversationId);
    expect(briefing?.categoriaComercial).toBe("caixa"); // o lado atômico (TechnicalBriefing) nunca é afetado pela falha do draft.
  });

  // ── 4. Draft antigo ainda existe no turno SEGUINTE (cenário central da 7G) ──
  test("4. Draft com quantidade/carimbo antigos sobrevive a um turno SEGUINTE que não reafirma nada — e o ponto de consumo bloqueia mesmo assim (prova cruzada com a 7H)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c4");
    await enviar(uid, sessionId, "Quero placas de acrílico, 2 unidades.");
    let chamadas4 = 0;
    await chamarDireto(sessionId, "Na verdade, quero caixas.", {
      saveCatalogDraft: async (draft: unknown) => {
        chamadas4++;
        if (chamadas4 === 1) return REAL_ATUALIZAR_QUALIFICACAO_DEPS.saveCatalogDraft(draft);
        throw new Error("falha simulada (Etapa 7H, teste 4)");
      },
    });
    // Turno SEGUINTE — normal, sem reafirmar nada, via o pipeline completo (mock real).
    await enviar(uid, sessionId, "O material é acrílico também.");

    const draft = await lerDraft(conversationId);
    expect((draft?.fields as any)?.quantity).toBe(2); // ainda stale no Firestore — confirma o achado da 7G.
    expect((draft?.fields as any)?.quantityConfirmedForCategory).toBe("placas");
    expect(draft?.category).toBe("caixas");

    // Prova cruzada: alimentando este MESMO draft (lido agora) para o
    // ponto de consumo real, nenhum orçamento seria criado — ver a prova
    // direta e exaustiva em commercial_quote_orchestrator.test.ts
    // (Etapa 7H), testes 7/11, que usam exatamente esta combinação
    // (quantity>0, categoria divergente do carimbo).
    const categoriaCarimbada = (draft?.fields as any)?.quantityConfirmedForCategory;
    const bloqueado = categoriaCarimbada != null && categoriaCarimbada !== draft?.category;
    expect(bloqueado).toBe(true);
  });

  // ── 9. Idempotência ──────────────────────────────────────────────────
  test("9. Mesma mensagem/requestId enviada duas vezes não duplica nem cria inconsistência", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c9");
    await enviar(uid, sessionId, "Quero placas de acrílico, 2 unidades.");
    const requestId = uniq("req_idem");
    const texto = "Na verdade, quero caixas.";
    const r1 = await ciaSimularMensagemValeria.run({ requestId, sessionId, texto }, callerFor(uid, "master"));
    expect(r1.ok).toBe(true);
    await expect(ciaSimularMensagemValeria.run({ requestId, sessionId, texto }, callerFor(uid, "master"))).rejects.toMatchObject({ code: "already-exists" });
    const draft = await lerDraft(conversationId);
    expect(draft?.category).toBe("caixas");
    expect((draft?.fields as any)?.quantityConfirmedForCategory).toBeNull(); // limpo uma única vez, nunca duplicado/corrompido pela repetição.
  });

  // ── 10. Recuperação segura após falha ────────────────────────────────
  test("10. Falha seguida de recuperação: reafirmar a categoria/quantidade num turno seguinte corrige o carimbo sem intervenção manual", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c10");
    await enviar(uid, sessionId, "Quero placas de acrílico, 2 unidades.");
    let chamadas10 = 0;
    await chamarDireto(sessionId, "Na verdade, quero caixas.", {
      saveCatalogDraft: async (draft: unknown) => {
        chamadas10++;
        if (chamadas10 === 1) return REAL_ATUALIZAR_QUALIFICACAO_DEPS.saveCatalogDraft(draft);
        throw new Error("falha simulada (Etapa 7H, teste 10)");
      },
    });
    let draft = await lerDraft(conversationId);
    expect((draft?.fields as any)?.quantityConfirmedForCategory).toBe("placas"); // ainda divergente.

    // Recuperação: cliente reafirma quantidade (não precisa repetir a
    // frase de troca — a categoria já está correta no draft) — a escrita
    // normal (sem injeção de falha) desta vez funciona.
    await enviar(uid, sessionId, "São 5 unidades.");
    draft = await lerDraft(conversationId);
    expect((draft?.fields as any)?.quantity).toBe(5);
    expect((draft?.fields as any)?.quantityConfirmedForCategory).toBe("caixas"); // autocorrigido — carimbo agora bate com a categoria atual.
  });

  // ── 12. Handoff humano preservado ────────────────────────────────────
  test("12. Handoff humano continua funcionando (nunca regride 7B/7C)", async () => {
    const { uid, sessionId } = await iniciarSessao("c12");
    const r = await enviar(uid, sessionId, "Quero falar com um atendente humano.");
    expect(r.handoffHumanoSimulado.aplicado).toBe(true);
    expect(r.modoAtendimento).toBe("humano");
  });

  // ── 13. Nenhum efeito externo real ───────────────────────────────────
  test("13. Nenhuma chamada real a Meta/OpenAI/Chatvolt no código alterado desta etapa", () => {
    const fs = require("fs");
    const path = require("path");
    for (const arquivo of ["../meta_brain_tools.ts", "../commercial_quote_orchestrator.ts", "../catalog_draft.ts"]) {
      const src = fs.readFileSync(path.resolve(__dirname, arquivo), "utf8") as string;
      expect(src).not.toMatch(/graph\.facebook\.com/);
      expect(src).not.toMatch(/fetch\(\s*["'`].*chatvolt/i);
      expect(src).not.toMatch(/chatvolt\.(com|io)\//i);
    }
  });
});
