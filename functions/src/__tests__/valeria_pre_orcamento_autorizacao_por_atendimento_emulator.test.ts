/**
 * valeria_pre_orcamento_autorizacao_por_atendimento_emulator.test.ts —
 * rodada "corrigir vulnerabilidade de autorização por atendimento nas
 * Functions do vendedor Meta" (2026-12-07).
 *
 * Achado real desta rodada: `vendedorAssumirRevisaoPreOrcamento`,
 * `vendedorConcluirRevisaoPreOrcamento` (valeria_pre_orcamento_revisao.ts)
 * e `vendedorDecidirPreOrcamentoValeria` (valeria_pre_orcamento_aprovacao.ts)
 * — as 3 Functions deployadas em homologação pelo codebase isolado
 * `pontehomolog` (ver functions_ponte_homolog/src/index.ts) — checavam só
 * `role==="comercial"` via Admin SDK (ignora Firestore Rules), sem NUNCA
 * verificar o `atendimentoId`/orçamento contra uma eventual restrição do
 * chamador. A conta de revisão externa da Meta (role "comercial", restrita
 * a `demo_meta_app_review` só na interface e nas Firestore Rules) podia,
 * em tese, chamar estas Functions diretamente com o ID de um atendimento
 * real ou de um orçamento real — inclusive `vendedorDecidirPreOrcamentoValeria`,
 * que pode criar uma Conta a Receber real (`erp_vr/fin_cr`).
 *
 * Prova, contra o Firestore Emulator real (nunca um mock de Firestore),
 * que `requireAtendimentoAuthorized` (auth_helper.ts) agora fecha esse
 * caminho nas 3 Functions, sem alterar o comportamento de uma conta
 * normal (sem `restritoAoAtendimentoId`).
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[valeria_pre_orcamento_autorizacao_por_atendimento_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Autorização por atendimento — revisão e aprovação de pré-orçamento Valéria (Firestore Emulator)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  let revisao: typeof import("../valeria_pre_orcamento_revisao");
  let aprovacao: typeof import("../valeria_pre_orcamento_aprovacao");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-ponte" });
    revisao = require("../valeria_pre_orcamento_revisao");
    aprovacao = require("../valeria_pre_orcamento_aprovacao");
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async function seedUsuario(uid: string, funcao: string, restritoAoAtendimentoId: string | null = null, ativo: boolean | number = 1): Promise<void> {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Teste " + funcao, funcao, ativo, restritoAoAtendimentoId });
  }

  function callerFor(uid: string, role: string) {
    return { auth: { uid, token: { role } } } as never;
  }

  async function seedOrcamentoValeria(orcId: string, atendimentoId: string, overrides: Record<string, unknown> = {}): Promise<void> {
    const orc = {
      id: orcId,
      n: 1,
      nomeCliente: "Cliente Teste",
      total: 500,
      status: "aguardando",
      conversationId: atendimentoId,
      ...overrides,
    };
    await admin.firestore().collection("erp_vr").doc("orcamentos").set({ data: JSON.stringify([orc]), ts: Date.now() });
  }

  async function seedRevisaoConcluida(atendimentoId: string, uid: string): Promise<void> {
    await admin
      .firestore()
      .collection("valeria_pre_orcamentos_revisao")
      .doc(atendimentoId)
      .set({ atendimentoId, status: "REVISADO", assumidoPorUid: uid, assumidoEm: Date.now(), revisadoEm: Date.now(), pendenciaPosRevisao: false, versao: 2, updatedAt: Date.now() });
  }

  // ── vendedorAssumirRevisaoPreOrcamento / vendedorConcluirRevisaoPreOrcamento ──
  test("1. Conta restrita NÃO consegue Assumir a revisão de um atendimento real diferente do autorizado (mesmo com ID correto)", async () => {
    const atendimentoAutorizado = uniq("demo_autorizado");
    const uidRestrito = uniq("uid_restrito_assumir_revisao");
    await seedUsuario(uidRestrito, "comercial", atendimentoAutorizado);
    const atendimentoDeOutroCliente = uniq("atd_real_outro_cliente");

    await expect(
      revisao.vendedorAssumirRevisaoPreOrcamento.run({ atendimentoId: atendimentoDeOutroCliente }, callerFor(uidRestrito, "comercial"))
    ).rejects.toMatchObject({ code: "permission-denied" });

    const doc = await admin.firestore().collection("valeria_pre_orcamentos_revisao").doc(atendimentoDeOutroCliente).get();
    expect(doc.exists).toBe(false); // nunca criou/alterou o lock de outro atendimento.
  });

  test("2. Conta restrita NÃO consegue Concluir a revisão de um atendimento real diferente do autorizado", async () => {
    const atendimentoAutorizado = uniq("demo_autorizado_concluir");
    const uidRestrito = uniq("uid_restrito_concluir_revisao");
    await seedUsuario(uidRestrito, "comercial", atendimentoAutorizado);
    const atendimentoDeOutroCliente = uniq("atd_real_outro_cliente_concluir");
    await admin.firestore().collection("valeria_pre_orcamentos_revisao").doc(atendimentoDeOutroCliente).set({
      atendimentoId: atendimentoDeOutroCliente, status: "EM_REVISAO", assumidoPorUid: "vendedor_real", assumidoEm: Date.now(),
      revisadoEm: null, pendenciaPosRevisao: false, versao: 1, updatedAt: Date.now(),
    });

    await expect(
      revisao.vendedorConcluirRevisaoPreOrcamento.run({ atendimentoId: atendimentoDeOutroCliente }, callerFor(uidRestrito, "comercial"))
    ).rejects.toMatchObject({ code: "permission-denied" });

    const doc = await admin.firestore().collection("valeria_pre_orcamentos_revisao").doc(atendimentoDeOutroCliente).get();
    expect(doc.data()!.status).toBe("EM_REVISAO"); // nunca avançou para REVISADO por conta da tentativa negada.
  });

  test("3. Conta restrita CONSEGUE Assumir/Concluir a revisão do PRÓPRIO atendimento de demonstração autorizado", async () => {
    const atendimentoAutorizado = uniq("demo_autorizado_proprio");
    const uidRestrito = uniq("uid_restrito_proprio_revisao");
    await seedUsuario(uidRestrito, "comercial", atendimentoAutorizado);

    const assumir = (await revisao.vendedorAssumirRevisaoPreOrcamento.run({ atendimentoId: atendimentoAutorizado }, callerFor(uidRestrito, "comercial"))) as { ok: boolean };
    expect(assumir.ok).toBe(true);

    const concluir = (await revisao.vendedorConcluirRevisaoPreOrcamento.run({ atendimentoId: atendimentoAutorizado }, callerFor(uidRestrito, "comercial"))) as { ok: boolean };
    expect(concluir.ok).toBe(true);
  });

  test("4. Vendedor normal (sem restritoAoAtendimentoId) continua operando qualquer atendimento real — comportamento inalterado", async () => {
    const uidNormal = uniq("vend_normal_revisao");
    await seedUsuario(uidNormal, "comercial"); // restritoAoAtendimentoId = null
    const atendimento1 = uniq("atd_normal_1");
    const atendimento2 = uniq("atd_normal_2");

    const r1 = (await revisao.vendedorAssumirRevisaoPreOrcamento.run({ atendimentoId: atendimento1 }, callerFor(uidNormal, "comercial"))) as { ok: boolean };
    expect(r1.ok).toBe(true);
    const r2 = (await revisao.vendedorAssumirRevisaoPreOrcamento.run({ atendimentoId: atendimento2 }, callerFor(uidNormal, "comercial"))) as { ok: boolean };
    expect(r2.ok).toBe(true);
  });

  // ── vendedorDecidirPreOrcamentoValeria ──────────────────────────────────
  test("5. Conta restrita NÃO consegue aprovar/recusar um orçamento real vinculado a OUTRO atendimento (nunca cria Conta a Receber)", async () => {
    const atendimentoAutorizado = uniq("demo_autorizado_aprovacao");
    const uidRestrito = uniq("uid_restrito_aprovacao");
    await seedUsuario(uidRestrito, "comercial", atendimentoAutorizado);

    const atendimentoDeOutroCliente = uniq("atd_real_outro_cliente_aprovacao");
    const orcId = uniq("orc_real");
    await seedOrcamentoValeria(orcId, atendimentoDeOutroCliente);
    await seedRevisaoConcluida(atendimentoDeOutroCliente, "vendedor_real");

    await expect(
      aprovacao.vendedorDecidirPreOrcamentoValeria.run({ orcId, decisao: "aprovado" }, callerFor(uidRestrito, "comercial"))
    ).rejects.toMatchObject({ code: "permission-denied" });

    const crSnap = await admin.firestore().collection("erp_vr").doc("fin_cr").get();
    const crArr: unknown[] = crSnap.exists && typeof crSnap.data()?.data === "string" ? JSON.parse(crSnap.data()!.data as string) : [];
    expect(crArr.some((c) => (c as { orcamentoId?: string }).orcamentoId === orcId)).toBe(false); // nunca criou CR para o orçamento de outro cliente.

    const orcSnap = await admin.firestore().collection("erp_vr").doc("orcamentos").get();
    const orcArr = JSON.parse(orcSnap.data()!.data as string) as Array<{ id: string; status: string }>;
    expect(orcArr.find((o) => o.id === orcId)!.status).toBe("aguardando"); // status nunca alterado pela tentativa negada.
  });

  test("6. Conta restrita CONSEGUE aprovar o orçamento sintético do PRÓPRIO atendimento de demonstração autorizado", async () => {
    const atendimentoAutorizado = uniq("demo_autorizado_aprovacao_propria");
    const uidRestrito = uniq("uid_restrito_aprovacao_propria");
    await seedUsuario(uidRestrito, "comercial", atendimentoAutorizado);

    const orcId = uniq("orc_demo");
    await seedOrcamentoValeria(orcId, atendimentoAutorizado);
    await seedRevisaoConcluida(atendimentoAutorizado, uidRestrito);

    const result = (await aprovacao.vendedorDecidirPreOrcamentoValeria.run({ orcId, decisao: "aprovado" }, callerFor(uidRestrito, "comercial"))) as {
      ok: boolean;
      status: string;
    };
    expect(result.ok).toBe(true);
    expect(result.status).toBe("aprovado");
  });

  test("7. Vendedor normal (sem restritoAoAtendimentoId) continua aprovando qualquer orçamento real — comportamento inalterado", async () => {
    const uidNormal = uniq("vend_normal_aprovacao");
    await seedUsuario(uidNormal, "comercial");
    const atendimentoId = uniq("atd_normal_aprovacao");
    const orcId = uniq("orc_normal");
    await seedOrcamentoValeria(orcId, atendimentoId);
    await seedRevisaoConcluida(atendimentoId, uidNormal);

    const result = (await aprovacao.vendedorDecidirPreOrcamentoValeria.run({ orcId, decisao: "aprovado" }, callerFor(uidNormal, "comercial"))) as { ok: boolean };
    expect(result.ok).toBe(true);
  });
});
