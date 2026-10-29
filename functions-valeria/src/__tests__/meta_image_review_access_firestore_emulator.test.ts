/**
 * meta_image_review_access_firestore_emulator.test.ts — rodada "resolver
 * bloqueadores da visão e revisão humana" (2026-10-28), seção 6.
 *
 * Cobre `meta_image_review_access.ts` com o MESMO padrão `.run(data,
 * context)` já usado em `cia_local_simulation_firestore_emulator.test.ts`.
 * `signPrivateMediaUrl` (meta_media_client.ts) é mockado — esta suíte
 * prova a AUTORIZAÇÃO/VALIDAÇÃO DE VÍNCULO, nunca a geração real de uma
 * signed URL (que depende de IAM real do bucket, fora do escopo do
 * Firestore Emulator). Pula automaticamente se FIRESTORE_EMULATOR_HOST
 * não estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_image_review_access_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

let fakeObjectExists = true;

jest.mock("../meta_media_client", () => ({
  signPrivateMediaUrl: jest.fn(async (storagePath: string, ttlMs: number) => `https://storage.googleapis.com/FAKE-SIGNED/${encodeURIComponent(storagePath)}?ttl=${ttlMs}`),
  valeriaImagesBucket: () => ({
    file: () => ({
      exists: async () => [fakeObjectExists],
    }),
  }),
}));

d("Revisão humana — acesso autenticado à fotografia original (rodada visão)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  let vendedorVisualizarFotoAtendimento: { run: (data: unknown, context: unknown) => Promise<unknown> };
  let vendedorListarFotosAtendimento: { run: (data: unknown, context: unknown) => Promise<unknown> };
  let signPrivateMediaUrlMock: jest.Mock;

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    const mod = require("../meta_image_review_access");
    vendedorVisualizarFotoAtendimento = mod.vendedorVisualizarFotoAtendimento;
    vendedorListarFotosAtendimento = mod.vendedorListarFotosAtendimento;
    signPrivateMediaUrlMock = require("../meta_media_client").signPrivateMediaUrl;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  beforeEach(() => {
    signPrivateMediaUrlMock.mockClear();
    fakeObjectExists = true;
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
  async function seedUsuario(uid: string, funcao: string, ativo: boolean | number = 1): Promise<void> {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Teste " + funcao, funcao, ativo });
  }
  function callerFor(uid: string, role: string) {
    return { auth: { uid, token: { role } } } as never;
  }
  function anonCaller() {
    return {} as never;
  }
  const ORG = "cmmmk6oqi02hmlcxugbddv62q"; // VALERIA_META_ORGANIZATION_ID — mesma constante real, nunca inventada aqui.

  async function seedAtendimentoReal(phoneNumberId: string, from: string): Promise<string> {
    const atendimentoId = `meta_${ORG}__${phoneNumberId}__${from}`;
    await admin.firestore().collection("atendimentos").doc(atendimentoId).set({
      id: atendimentoId,
      channel: "whatsapp_meta",
      providerConversationId: `${phoneNumberId}__${from}`,
    });
    return atendimentoId;
  }

  async function seedImagemIntake(externalMessageId: string, conversationId: string, overrides: Record<string, unknown> = {}): Promise<void> {
    await admin.firestore().collection("valeria_meta_image_intake").doc(externalMessageId).set({
      externalMessageId,
      conversationId,
      status: "stored",
      storagePath: `valeria_meta_images_private/${conversationId}/${externalMessageId}.jpg`,
      caption: "foto do ambiente",
      receivedAt: Date.now(),
      ...overrides,
    });
  }

  // ── Autenticação/autorização ──────────────────────────────────────────
  test("1. Sem autenticação — rejeitado (unauthenticated)", async () => {
    await expect(vendedorVisualizarFotoAtendimento.run({ externalMessageId: "x" }, anonCaller())).rejects.toMatchObject({ code: "unauthenticated" });
  });

  test("2. Usuário sem permissão (role 'producao') — rejeitado (permission-denied)", async () => {
    const uid = uniq("uid_producao");
    await seedUsuario(uid, "producao");
    await expect(vendedorVisualizarFotoAtendimento.run({ externalMessageId: "x" }, callerFor(uid, "producao"))).rejects.toMatchObject({ code: "permission-denied" });
    expect(signPrivateMediaUrlMock).not.toHaveBeenCalled();
  });

  test("3. Role da sessão diverge do cadastro real (tentativa de elevar privilégio) — rejeitado", async () => {
    const uid = uniq("uid_divergente");
    await seedUsuario(uid, "comercial"); // cadastro real: comercial
    await expect(vendedorVisualizarFotoAtendimento.run({ externalMessageId: "x" }, callerFor(uid, "master"))).rejects.toMatchObject({ code: "permission-denied" }); // claim: master
  });

  test("4. Conta desativada — rejeitada mesmo com role válida", async () => {
    const uid = uniq("uid_desativado");
    await seedUsuario(uid, "comercial", false);
    await expect(vendedorVisualizarFotoAtendimento.run({ externalMessageId: "x" }, callerFor(uid, "comercial"))).rejects.toMatchObject({ code: "permission-denied" });
  });

  test("5. Conta sem cadastro em erp_vr_usuarios — rejeitada mesmo com claim válida", async () => {
    const uid = uniq("uid_sem_cadastro");
    await expect(vendedorVisualizarFotoAtendimento.run({ externalMessageId: "x" }, callerFor(uid, "comercial"))).rejects.toMatchObject({ code: "permission-denied" });
  });

  // ── Vínculo com atendimento / storagePath nunca aceito do cliente ────
  test("6. externalMessageId inexistente — not-found (nunca aceita storagePath arbitrário do cliente)", async () => {
    const uid = uniq("uid_comercial_ok");
    await seedUsuario(uid, "comercial");
    await expect(
      vendedorVisualizarFotoAtendimento.run({ externalMessageId: "este_id_nao_existe_" + uniq("x") }, callerFor(uid, "comercial"))
    ).rejects.toMatchObject({ code: "not-found" });
  });

  test("7. Manipulação de identificador — passar um storagePath no lugar de externalMessageId também vira not-found (nunca é interpretado como caminho)", async () => {
    const uid = uniq("uid_comercial_ok2");
    await seedUsuario(uid, "comercial");
    await expect(
      vendedorVisualizarFotoAtendimento.run({ externalMessageId: "valeria_meta_images_private/1/outra_coisa.jpg" }, callerFor(uid, "comercial"))
    ).rejects.toMatchObject({ code: "not-found" });
    expect(signPrivateMediaUrlMock).not.toHaveBeenCalled();
  });

  test("8. Imagem registrada mas rejeitada/falhou no intake (status != stored) — failed-precondition, nunca gera URL", async () => {
    const uid = uniq("uid_comercial_ok3");
    await seedUsuario(uid, "comercial");
    const externalMessageId = uniq("wamid_rejeitada");
    await seedImagemIntake(externalMessageId, `99__556299000000_${uniq("c")}`, { status: "rejected", storagePath: null });
    await expect(vendedorVisualizarFotoAtendimento.run({ externalMessageId }, callerFor(uid, "comercial"))).rejects.toMatchObject({ code: "failed-precondition" });
    expect(signPrivateMediaUrlMock).not.toHaveBeenCalled();
  });

  test("9. Imagem armazenada, mas NENHUM atendimento real vinculado ainda — bloqueado, nunca inventa a permissão", async () => {
    const uid = uniq("uid_comercial_ok4");
    await seedUsuario(uid, "comercial");
    const from = uniq("556299111111");
    const externalMessageId = uniq("wamid_sem_atendimento");
    await seedImagemIntake(externalMessageId, `1__${from}`); // nenhum doc em atendimentos/ criado para esta conversa.
    await expect(vendedorVisualizarFotoAtendimento.run({ externalMessageId }, callerFor(uid, "comercial"))).rejects.toMatchObject({ code: "failed-precondition" });
    expect(signPrivateMediaUrlMock).not.toHaveBeenCalled();
  });

  test("10. Imagem armazenada + atendimento real vinculado — comercial autorizado recebe URL assinada de 60s, nunca o storagePath/dataUrl cru", async () => {
    const uid = uniq("uid_comercial_sucesso");
    await seedUsuario(uid, "comercial");
    const phoneNumberId = "1";
    const from = uniq("556299222222");
    await seedAtendimentoReal(phoneNumberId, from);
    const externalMessageId = uniq("wamid_sucesso");
    await seedImagemIntake(externalMessageId, `${phoneNumberId}__${from}`, { caption: "caixa de madeira 40x30" });

    const r = (await vendedorVisualizarFotoAtendimento.run({ externalMessageId }, callerFor(uid, "comercial"))) as {
      ok: boolean; signedUrl: string; expiresInSeconds: number; caption: string | null;
    };
    expect(r.ok).toBe(true);
    expect(r.expiresInSeconds).toBe(60);
    expect(r.caption).toBe("caixa de madeira 40x30");
    expect(r.signedUrl).toMatch(/^https:\/\//);
    expect((r as unknown as { storagePath?: unknown }).storagePath).toBeUndefined(); // nunca devolve o caminho interno cru.
    expect(signPrivateMediaUrlMock).toHaveBeenCalledTimes(1);
    expect(signPrivateMediaUrlMock).toHaveBeenCalledWith(expect.stringContaining("valeria_meta_images_private/"), 60_000); // TTL explícito de 60s.
  });

  test("11. Master também é autorizado (mesmo padrão de vendedorAssumirRevisaoPreOrcamento: master sempre passa)", async () => {
    const uid = uniq("uid_master_sucesso");
    await seedUsuario(uid, "master");
    const phoneNumberId = "1";
    const from = uniq("556299333333");
    await seedAtendimentoReal(phoneNumberId, from);
    const externalMessageId = uniq("wamid_master_ok");
    await seedImagemIntake(externalMessageId, `${phoneNumberId}__${from}`);
    const r = (await vendedorVisualizarFotoAtendimento.run({ externalMessageId }, callerFor(uid, "master"))) as { ok: boolean };
    expect(r.ok).toBe(true);
  });

  test("12. Auditoria registrada nunca contém storagePath/signedUrl — só identificadores opacos", async () => {
    const uid = uniq("uid_comercial_audit");
    await seedUsuario(uid, "comercial");
    const phoneNumberId = "1";
    const from = uniq("556299444444");
    const atendimentoId = await seedAtendimentoReal(phoneNumberId, from);
    const externalMessageId = uniq("wamid_audit");
    await seedImagemIntake(externalMessageId, `${phoneNumberId}__${from}`);
    await vendedorVisualizarFotoAtendimento.run({ externalMessageId }, callerFor(uid, "comercial"));

    const auditSnap = await admin
      .firestore()
      .collection("atendimentos_audit_log")
      .where("callerUid", "==", uid)
      .where("action", "==", "vendedor_visualizar_foto_atendimento")
      .get();
    expect(auditSnap.empty).toBe(false);
    const detail = JSON.stringify(auditSnap.docs[0].data());
    expect(detail).toContain(atendimentoId);
    expect(detail).not.toMatch(/storagePath|signedUrl|dataUrl|googleapis\.com/i);
  });

  test("16. Objeto no Storage não existe mais (retenção/lifecycle já atuou) — nunca gera URL, marca o registro como 'expired'", async () => {
    const uid = uniq("uid_comercial_expirado");
    await seedUsuario(uid, "comercial");
    const phoneNumberId = "1";
    const from = uniq("556299666666");
    await seedAtendimentoReal(phoneNumberId, from);
    const externalMessageId = uniq("wamid_expirado");
    await seedImagemIntake(externalMessageId, `${phoneNumberId}__${from}`);

    fakeObjectExists = false; // simula exclusão assíncrona pelo lifecycle já ter ocorrido.
    await expect(vendedorVisualizarFotoAtendimento.run({ externalMessageId }, callerFor(uid, "comercial"))).rejects.toMatchObject({ code: "failed-precondition" });
    expect(signPrivateMediaUrlMock).not.toHaveBeenCalled();

    const atualizado = await admin.firestore().collection("valeria_meta_image_intake").doc(externalMessageId).get();
    expect(atualizado.data()?.status).toBe("expired"); // nunca mais aparece como "stored"/disponível para a próxima listagem.
  });

  test("17. Listagem nunca apresenta como disponível uma foto mais antiga que o prazo de retenção (90 dias)", async () => {
    const uid = uniq("uid_comercial_list_retencao");
    await seedUsuario(uid, "comercial");
    const phoneNumberId = "1";
    const from = uniq("556299777777");
    const atendimentoId = await seedAtendimentoReal(phoneNumberId, from);
    const antigaId = uniq("wamid_antiga");
    const novaId = uniq("wamid_nova");
    const noventaEUmDiasAtras = Date.now() - 91 * 24 * 60 * 60 * 1000;
    await seedImagemIntake(antigaId, `${phoneNumberId}__${from}`, { receivedAt: noventaEUmDiasAtras });
    await seedImagemIntake(novaId, `${phoneNumberId}__${from}`);

    const r = (await vendedorListarFotosAtendimento.run({ atendimentoId }, callerFor(uid, "comercial"))) as { fotos: Array<{ externalMessageId: string }> };
    const ids = r.fotos.map((f) => f.externalMessageId);
    expect(ids).toContain(novaId);
    expect(ids).not.toContain(antigaId); // mais velha que 90 dias — nunca listada como disponível.
  });

  // ── Listagem por atendimento ───────────────────────────────────────────
  test("13. Listar fotos de atendimento inexistente — not-found", async () => {
    const uid = uniq("uid_comercial_list1");
    await seedUsuario(uid, "comercial");
    await expect(vendedorListarFotosAtendimento.run({ atendimentoId: "nao_existe_" + uniq("x") }, callerFor(uid, "comercial"))).rejects.toMatchObject({ code: "not-found" });
  });

  test("14. Listar fotos — só devolve as com status 'stored', nunca storagePath/dataUrl, nunca mistura outra conversa", async () => {
    const uid = uniq("uid_comercial_list2");
    await seedUsuario(uid, "comercial");
    const phoneNumberId = "1";
    const from = uniq("556299555555");
    const atendimentoId = await seedAtendimentoReal(phoneNumberId, from);
    const okId = uniq("wamid_list_ok");
    const rejId = uniq("wamid_list_rejeitada");
    const outraConversaId = uniq("wamid_outra_conversa");
    await seedImagemIntake(okId, `${phoneNumberId}__${from}`, { caption: "foto 1", visualObservations: ["parece madeira MDF", "acabamento fosco"] });
    await seedImagemIntake(rejId, `${phoneNumberId}__${from}`, { status: "rejected", storagePath: null, caption: "foto 2 rejeitada" });
    await seedImagemIntake(outraConversaId, `${phoneNumberId}__${uniq("outro_numero")}`, { caption: "foto de outro atendimento" });

    const r = (await vendedorListarFotosAtendimento.run({ atendimentoId }, callerFor(uid, "comercial"))) as {
      ok: boolean; fotos: Array<{ externalMessageId: string; caption: string | null; visualObservations: string[] }>;
    };
    expect(r.ok).toBe(true);
    const fotoOk = r.fotos.find((f) => f.externalMessageId === okId);
    expect(fotoOk?.visualObservations).toEqual(["parece madeira MDF", "acabamento fosco"]); // conteúdo real, nunca só um booleano — o vendedor precisa LER a observação.
    const ids = r.fotos.map((f) => f.externalMessageId);
    expect(ids).toContain(okId);
    expect(ids).not.toContain(rejId); // nunca lista a rejeitada.
    expect(ids).not.toContain(outraConversaId); // nunca mistura com outra conversa/atendimento.
    expect(JSON.stringify(r.fotos)).not.toMatch(/storagePath|dataUrl/i);
  });

  test("15. Sem permissão — listagem também bloqueada (mesma regra de visualização)", async () => {
    const uid = uniq("uid_financeiro_list");
    await seedUsuario(uid, "financeiro");
    await expect(vendedorListarFotosAtendimento.run({ atendimentoId: "qualquer" }, callerFor(uid, "financeiro"))).rejects.toMatchObject({ code: "permission-denied" });
  });
});
