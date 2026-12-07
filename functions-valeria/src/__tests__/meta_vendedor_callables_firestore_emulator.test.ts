/**
 * meta_vendedor_callables_firestore_emulator.test.ts — "Operação Valéria",
 * rodada "concluir a integração do painel Meta com o ERP" (2026-12-04).
 *
 * Prova, contra o Firestore Emulator real (mock só na chamada HTTP à
 * Graph API da Meta), os três callables novos que o painel passa a chamar
 * para atendimentos do canal `whatsapp_meta`: Assumir, Resolver, Enviar.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_vendedor_callables_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const PHONE_NUMBER_ID = "callables_phone";
const ORG_ID = "cmmmk6oqi02hmlcxugbddv62q";

function mockGraphFetch(opts: { ok: boolean; messageId?: string; status?: number; body?: string }) {
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
    if (!opts.ok) return { ok: false, status: opts.status ?? 400, text: async () => opts.body ?? '{"error":{"message":"recusado pela Meta"}}' };
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: opts.messageId ?? "wamid.HUMANO_OUT" }] }) };
  });
}

d("Callables do painel para atendimentos Meta (Firestore Emulator)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  let callables: typeof import("../meta_vendedor_callables");
  let bridge: typeof import("../meta_identity_bridge");
  let adapter: typeof import("../meta_conversation_adapter");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    callables = require("../meta_vendedor_callables");
    bridge = require("../meta_identity_bridge");
    adapter = require("../meta_conversation_adapter");
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.META_ACCESS_TOKEN;
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async function seedVendedor(uid: string, role: "comercial" | "master", ativo = true, restritoAoAtendimentoId: string | null = null): Promise<void> {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: `Vendedor ${uid}`, funcao: role, ativo: ativo ? 1 : 0, restritoAoAtendimentoId });
  }

  /** Cria o atendimento real (via resolveOrCreateIdentity) e devolve seu id — mesmo caminho real do webhook. */
  async function seedAtendimentoMeta(from: string): Promise<string> {
    const context = { conversationId: `${PHONE_NUMBER_ID}__${from}`, organizationId: ORG_ID, phoneNumberId: PHONE_NUMBER_ID, from };
    const resolution = await bridge.resolveOrCreateIdentity(context as never);
    if (!resolution.ok) throw new Error("falha ao semear atendimento de teste");
    return resolution.record.atendimentoId;
  }

  test("1. sem autenticação é rejeitado", async () => {
    await expect(callables.vendedorAssumirAtendimentoMeta.run({ atendimentoId: "x" }, { auth: undefined } as never)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });

  test("2. papel inválido (sem claim) é rejeitado", async () => {
    const uid = uniq("uid_sem_claim");
    await expect(
      callables.vendedorAssumirAtendimentoMeta.run({ atendimentoId: "x" }, { auth: { uid, token: {} } } as never)
    ).rejects.toMatchObject({ code: "permission-denied" });
  });

  test("3. Assumir transiciona a fonte de verdade real e sincroniza a projeção", async () => {
    const uid = uniq("vend_assumir");
    await seedVendedor(uid, "comercial");
    const from = uniq("assumir_from");
    const atendimentoId = await seedAtendimentoMeta(from);

    const result = await callables.vendedorAssumirAtendimentoMeta.run({ atendimentoId }, { auth: { uid, token: { role: "comercial" } } } as never);
    expect(result.ok).toBe(true);

    const realState = await adapter.getHomologConversaState(PHONE_NUMBER_ID, from);
    expect(realState!.modoAtendimento).toBe("humano");

    const atdDoc = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atdDoc.data()!.modoAtendimento).toBe("humano");
    expect(atdDoc.data()!.responsavelUid).toBe(uid);

    const claim = await adapter.claimAutoSendIfIaMode(PHONE_NUMBER_ID, from);
    expect(claim.allowed).toBe(false);
  });

  test("4. Assumir sobre atendimento já humano devolve conflito, nunca sobrescreve", async () => {
    const uid = uniq("vend_conflito");
    await seedVendedor(uid, "comercial");
    const from = uniq("conflito_from");
    const atendimentoId = await seedAtendimentoMeta(from);
    await adapter.assumirAtendimentoHomolog(PHONE_NUMBER_ID, from, { uid: "outro_vendedor", nome: "Outro" });

    await expect(
      callables.vendedorAssumirAtendimentoMeta.run({ atendimentoId }, { auth: { uid, token: { role: "comercial" } } } as never)
    ).rejects.toMatchObject({ code: "already-exists" });

    const realState = await adapter.getHomologConversaState(PHONE_NUMBER_ID, from);
    expect(realState!.assumedBy).toEqual({ uid: "outro_vendedor", nome: "Outro" }); // nunca sobrescrito.
  });

  test("5. Resolver marca resolvido sem nunca tocar modoAtendimento", async () => {
    const uid = uniq("vend_resolver");
    await seedVendedor(uid, "comercial");
    const from = uniq("resolver_from");
    const atendimentoId = await seedAtendimentoMeta(from);
    await adapter.assumirAtendimentoHomolog(PHONE_NUMBER_ID, from, { uid, nome: "Vendedor" });

    const result = await callables.vendedorResolverAtendimentoMeta.run({ atendimentoId }, { auth: { uid, token: { role: "comercial" } } } as never);
    expect(result.ok).toBe(true);

    const realState = await adapter.getHomologConversaState(PHONE_NUMBER_ID, from);
    expect(realState!.resolvido).toBe(true);
    expect(realState!.modoAtendimento).toBe("humano"); // nunca liberado aqui.

    const atdDoc = await admin.firestore().collection("atendimentos").doc(atendimentoId).get();
    expect(atdDoc.data()!.status).toBe("resolvido");
  });

  test("6. Enviar bloqueado quando o atendimento NÃO está em modo humano na fonte de verdade", async () => {
    const uid = uniq("vend_enviar_bloqueado");
    await seedVendedor(uid, "comercial");
    const from = uniq("enviar_bloqueado_from");
    const atendimentoId = await seedAtendimentoMeta(from);
    // nunca assumido — modoAtendimento continua "ia" na fonte real.

    process.env.META_ACCESS_TOKEN = "fake_token";
    mockGraphFetch({ ok: true });
    await expect(
      callables.vendedorEnviarMensagemHumanaMeta.run(
        { atendimentoId, text: "Olá", clientMessageId: uniq("cm") },
        { auth: { uid, token: { role: "comercial" } } } as never
      )
    ).rejects.toMatchObject({ code: "failed-precondition" });
  });

  test("7. Enviar com sucesso: persiste outbound só após aceite da Meta, com externalMessageId real, projeta no histórico", async () => {
    const uid = uniq("vend_enviar_ok");
    await seedVendedor(uid, "comercial");
    const from = uniq("enviar_ok_from");
    const atendimentoId = await seedAtendimentoMeta(from);
    await adapter.assumirAtendimentoHomolog(PHONE_NUMBER_ID, from, { uid, nome: "Vendedor" });

    process.env.META_ACCESS_TOKEN = "fake_token";
    const realMessageId = uniq("wamid.HUMANO");
    mockGraphFetch({ ok: true, messageId: realMessageId });

    const result = await callables.vendedorEnviarMensagemHumanaMeta.run(
      { atendimentoId, text: "Recebi seu pedido, vou confirmar com a equipe.", clientMessageId: uniq("cm") },
      { auth: { uid, token: { role: "comercial" } } } as never
    );
    expect(result.ok).toBe(true);
    expect(result.externalMessageId).toBe(realMessageId);

    const homologMsgs = await adapter.getRecentHomologMessages(PHONE_NUMBER_ID, from, 10);
    const sent = homologMsgs.find((m) => m.externalMessageId === realMessageId);
    expect(sent).toBeDefined();
    expect(sent!.direction).toBe("outbound");

    const projSnap = await admin
      .firestore()
      .collection("atendimentos")
      .doc(atendimentoId)
      .collection("mensagens")
      .where("providerMessageId", "==", realMessageId)
      .get();
    expect(projSnap.size).toBe(1);
    expect(projSnap.docs[0].data().actorType).toBe("human");

    // nunca devolveu o modo a IA para permitir o envio.
    const realState = await adapter.getHomologConversaState(PHONE_NUMBER_ID, from);
    expect(realState!.modoAtendimento).toBe("humano");
  });

  test("8. Clique duplo (mesmo clientMessageId) nunca duplica o envio real", async () => {
    const uid = uniq("vend_duplo_clique");
    await seedVendedor(uid, "comercial");
    const from = uniq("duplo_clique_from");
    const atendimentoId = await seedAtendimentoMeta(from);
    await adapter.assumirAtendimentoHomolog(PHONE_NUMBER_ID, from, { uid, nome: "Vendedor" });

    process.env.META_ACCESS_TOKEN = "fake_token";
    const realMessageId = uniq("wamid.DUPLO");
    mockGraphFetch({ ok: true, messageId: realMessageId });
    const clientMessageId = uniq("mesmo_clique");

    const first = await callables.vendedorEnviarMensagemHumanaMeta.run(
      { atendimentoId, text: "Oi", clientMessageId },
      { auth: { uid, token: { role: "comercial" } } } as never
    );
    const fetchCallsAfterFirst = (global as unknown as { fetch: jest.Mock }).fetch.mock.calls.length;

    const second = await callables.vendedorEnviarMensagemHumanaMeta.run(
      { atendimentoId, text: "Oi", clientMessageId },
      { auth: { uid, token: { role: "comercial" } } } as never
    );
    const fetchCallsAfterSecond = (global as unknown as { fetch: jest.Mock }).fetch.mock.calls.length;

    expect(second.externalMessageId).toBe(first.externalMessageId); // idempotente — mesmo resultado, nunca um segundo id.
    expect(fetchCallsAfterSecond).toBe(fetchCallsAfterFirst); // nenhuma segunda chamada HTTP real à Meta.
  });

  test("9. Falha no envio pela Meta preserva o handoff/modo humano, sem reenvio automático e sem persistir como enviada", async () => {
    const uid = uniq("vend_falha_envio");
    await seedVendedor(uid, "comercial");
    const from = uniq("falha_envio_from");
    const atendimentoId = await seedAtendimentoMeta(from);
    await adapter.assumirAtendimentoHomolog(PHONE_NUMBER_ID, from, { uid, nome: "Vendedor" });

    process.env.META_ACCESS_TOKEN = "fake_token";
    mockGraphFetch({ ok: false, status: 400 });

    await expect(
      callables.vendedorEnviarMensagemHumanaMeta.run(
        { atendimentoId, text: "Oi", clientMessageId: uniq("cm_falha") },
        { auth: { uid, token: { role: "comercial" } } } as never
      )
    ).rejects.toMatchObject({ code: "unavailable" });

    const realState = await adapter.getHomologConversaState(PHONE_NUMBER_ID, from);
    expect(realState!.modoAtendimento).toBe("humano"); // handoff preservado.

    const homologMsgs = await adapter.getRecentHomologMessages(PHONE_NUMBER_ID, from, 10);
    expect(homologMsgs.some((m) => m.direction === "outbound")).toBe(false); // nunca persistida.
  });

  test("10. Rejeição real da Meta (401/code 190 OAuthException, reproduzida dos logs de auditoria do teste operacional real) preserva o handoff e não persiste nada", async () => {
    const uid = uniq("vend_401_oauth");
    await seedVendedor(uid, "comercial");
    const from = uniq("401_oauth_from");
    const atendimentoId = await seedAtendimentoMeta(from);
    await adapter.assumirAtendimentoHomolog(PHONE_NUMBER_ID, from, { uid, nome: "Vendedor" });

    process.env.META_ACCESS_TOKEN = "fake_token";
    mockGraphFetch({
      ok: false,
      status: 401,
      body: '{"error":{"message":"Authentication Error","code":190,"type":"OAuthException","fbtrace_id":"teste"}}',
    });

    await expect(
      callables.vendedorEnviarMensagemHumanaMeta.run(
        { atendimentoId, text: "Oi", clientMessageId: uniq("cm_401") },
        { auth: { uid, token: { role: "comercial" } } } as never
      )
    ).rejects.toMatchObject({ code: "unavailable" });

    const realState = await adapter.getHomologConversaState(PHONE_NUMBER_ID, from);
    expect(realState!.modoAtendimento).toBe("humano"); // handoff preservado mesmo na rejeição real de autenticação.

    const homologMsgs = await adapter.getRecentHomologMessages(PHONE_NUMBER_ID, from, 10);
    expect(homologMsgs.some((m) => m.direction === "outbound")).toBe(false); // nunca persistida como enviada.
  });

  test("11. Resolver corrige a projeção modoAtendimento desatualizada (achado real: projeção criada 'valeria' antes do handoff ser espelhado)", async () => {
    const uid = uniq("vend_resolver_corrige_badge");
    await seedVendedor(uid, "comercial");
    const from = uniq("resolver_corrige_badge_from");
    const atendimentoId = await seedAtendimentoMeta(from);

    // Reproduz o achado real: a fonte de verdade já está "humano" (handoff
    // anterior), mas a projeção nunca foi resincronizada — fica travada em
    // "valeria" (valor padrão de `resolveOrCreateIdentity`), exatamente
    // como o atendimento real de teste ficou nesta sessão.
    await adapter.setModoAtendimentoHomolog(PHONE_NUMBER_ID, from, "humano");
    const projectionAntes = await admin.firestore().collection(bridge.ATENDIMENTOS_COL).doc(atendimentoId).get();
    expect((projectionAntes.data() as { modoAtendimento?: string }).modoAtendimento).toBe("valeria"); // pré-condição do achado.

    const result = await callables.vendedorResolverAtendimentoMeta.run({ atendimentoId }, { auth: { uid, token: { role: "comercial" } } } as never);
    expect(result.ok).toBe(true);

    const realState = await adapter.getHomologConversaState(PHONE_NUMBER_ID, from);
    expect(realState!.modoAtendimento).toBe("humano"); // nunca alterado pelo Resolver — garantia preservada.
    expect(realState!.resolvido).toBe(true);

    const projectionDepois = (await admin.firestore().collection(bridge.ATENDIMENTOS_COL).doc(atendimentoId).get()).data() as {
      modoAtendimento?: string;
      status?: string;
      requiresHuman?: boolean;
    };
    expect(projectionDepois.modoAtendimento).toBe("humano"); // corrigido — era o bug real.
    expect(projectionDepois.status).toBe("resolvido");
    expect(projectionDepois.requiresHuman).toBe(false); // convenção legada preservada (functions/src/atendimentos.ts).
  });

  test("12. Assumir corrige a projeção mesmo no caminho de corrida (JA_HUMANO)", async () => {
    const uid = uniq("vend_assumir_corrida_corrige");
    await seedVendedor(uid, "comercial");
    const from = uniq("assumir_corrida_corrige_from");
    const atendimentoId = await seedAtendimentoMeta(from);

    // Outra intervenção já colocou a fonte de verdade em "humano" (ex.:
    // handoff) sem nunca ter resincronizado a projeção.
    await adapter.setModoAtendimentoHomolog(PHONE_NUMBER_ID, from, "humano");

    await expect(
      callables.vendedorAssumirAtendimentoMeta.run({ atendimentoId }, { auth: { uid, token: { role: "comercial" } } } as never)
    ).rejects.toMatchObject({ code: "already-exists" });

    const projection = (await admin.firestore().collection(bridge.ATENDIMENTOS_COL).doc(atendimentoId).get()).data() as { modoAtendimento?: string };
    expect(projection.modoAtendimento).toBe("humano"); // corrigido mesmo no caminho de erro/corrida.
  });

  test("10. Perfil inválido (ex.: financeiro, sem papel de vendedor) é rejeitado", async () => {
    const uid = uniq("vend_perfil_invalido");
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "X", funcao: "financeiro", ativo: 1 });
    const from = uniq("perfil_invalido_from");
    const atendimentoId = await seedAtendimentoMeta(from);

    await expect(
      callables.vendedorAssumirAtendimentoMeta.run({ atendimentoId }, { auth: { uid, token: { role: "financeiro" } } } as never)
    ).rejects.toMatchObject({ code: "permission-denied" });
  });

  // ── Rodada "corrigir vulnerabilidade de autorização por atendimento"
  // (2026-12-07) — conta restrita (ex.: revisão externa da Meta) nunca
  // pode operar um atendimento REAL diferente do autorizado, mesmo
  // conhecendo o ID correto; e nunca consegue enviar mensagem real,
  // mesmo no atendimento autorizado e em modo humano.
  test("13. Conta restrita NÃO consegue Assumir um atendimento real diferente do autorizado (mesmo com ID correto)", async () => {
    const atendimentoAutorizado = uniq("demo_autorizado");
    const uidRestrito = uniq("uid_restrito_assumir");
    await seedVendedor(uidRestrito, "comercial", true, atendimentoAutorizado);
    const from = uniq("outro_cliente_assumir");
    const atendimentoDeOutroCliente = await seedAtendimentoMeta(from);

    await expect(
      callables.vendedorAssumirAtendimentoMeta.run(
        { atendimentoId: atendimentoDeOutroCliente },
        { auth: { uid: uidRestrito, token: { role: "comercial" } } } as never
      )
    ).rejects.toMatchObject({ code: "permission-denied" });

    // Negado ANTES de qualquer leitura/escrita na fonte de verdade real —
    // nenhuma conversa chega a ser criada/tocada pela tentativa.
    const realState = await adapter.getHomologConversaState(PHONE_NUMBER_ID, from);
    expect(realState).toBeNull();
  });

  test("14. Conta restrita NÃO consegue Resolver um atendimento real diferente do autorizado (mesmo com ID correto)", async () => {
    const atendimentoAutorizado = uniq("demo_autorizado_resolver");
    const uidRestrito = uniq("uid_restrito_resolver");
    await seedVendedor(uidRestrito, "comercial", true, atendimentoAutorizado);
    const from = uniq("outro_cliente_resolver");
    const atendimentoDeOutroCliente = await seedAtendimentoMeta(from);
    await adapter.assumirAtendimentoHomolog(PHONE_NUMBER_ID, from, { uid: "vendedor_real", nome: "Vendedor Real" });

    await expect(
      callables.vendedorResolverAtendimentoMeta.run(
        { atendimentoId: atendimentoDeOutroCliente },
        { auth: { uid: uidRestrito, token: { role: "comercial" } } } as never
      )
    ).rejects.toMatchObject({ code: "permission-denied" });

    const realState = await adapter.getHomologConversaState(PHONE_NUMBER_ID, from);
    expect(realState!.resolvido).toBeFalsy(); // nunca alterado pela tentativa negada.
  });

  test("15. Conta restrita CONSEGUE Assumir/Resolver o PRÓPRIO atendimento de demonstração autorizado", async () => {
    const from = uniq("demo_from_ok");
    const atendimentoAutorizado = await seedAtendimentoMeta(from);
    const uidRestrito = uniq("uid_restrito_proprio");
    await seedVendedor(uidRestrito, "comercial", true, atendimentoAutorizado);

    const assumirResult = await callables.vendedorAssumirAtendimentoMeta.run(
      { atendimentoId: atendimentoAutorizado },
      { auth: { uid: uidRestrito, token: { role: "comercial" } } } as never
    );
    expect(assumirResult.ok).toBe(true);

    const resolverResult = await callables.vendedorResolverAtendimentoMeta.run(
      { atendimentoId: atendimentoAutorizado },
      { auth: { uid: uidRestrito, token: { role: "comercial" } } } as never
    );
    expect(resolverResult.ok).toBe(true);
  });

  test("16. Conta restrita NUNCA consegue Enviar mensagem real — mesmo no PRÓPRIO atendimento autorizado, em modo humano, e sem nenhuma chamada HTTP externa à Meta", async () => {
    const from = uniq("demo_from_enviar_bloqueado");
    const atendimentoAutorizado = await seedAtendimentoMeta(from);
    const uidRestrito = uniq("uid_restrito_enviar");
    await seedVendedor(uidRestrito, "comercial", true, atendimentoAutorizado);
    await adapter.assumirAtendimentoHomolog(PHONE_NUMBER_ID, from, { uid: uidRestrito, nome: "Conta Restrita" });

    process.env.META_ACCESS_TOKEN = "fake_token";
    mockGraphFetch({ ok: true }); // se o bloqueio falhar, isto faria o envio "funcionar" — nunca deve ser alcançado.

    await expect(
      callables.vendedorEnviarMensagemHumanaMeta.run(
        { atendimentoId: atendimentoAutorizado, text: "Mensagem de teste", clientMessageId: uniq("cm_restrito") },
        { auth: { uid: uidRestrito, token: { role: "comercial" } } } as never
      )
    ).rejects.toMatchObject({ code: "permission-denied" });

    // Garantia central deste achado: bloqueio ANTES de qualquer chamada
    // externa — nunca dependente de um número de destino inválido.
    expect((global as unknown as { fetch?: jest.Mock }).fetch).not.toHaveBeenCalled();

    const homologMsgs = await adapter.getRecentHomologMessages(PHONE_NUMBER_ID, from, 10);
    expect(homologMsgs.some((m) => m.direction === "outbound")).toBe(false);
  });

  test("17. Conta restrita também é bloqueada ao tentar Enviar para outro atendimento real (dupla barreira: atendimento + envio)", async () => {
    const atendimentoAutorizado = uniq("demo_autorizado_enviar_outro");
    const uidRestrito = uniq("uid_restrito_enviar_outro");
    await seedVendedor(uidRestrito, "comercial", true, atendimentoAutorizado);
    const from = uniq("outro_cliente_enviar");
    const atendimentoDeOutroCliente = await seedAtendimentoMeta(from);
    await adapter.assumirAtendimentoHomolog(PHONE_NUMBER_ID, from, { uid: "vendedor_real", nome: "Vendedor Real" });

    process.env.META_ACCESS_TOKEN = "fake_token";
    mockGraphFetch({ ok: true });

    await expect(
      callables.vendedorEnviarMensagemHumanaMeta.run(
        { atendimentoId: atendimentoDeOutroCliente, text: "Oi", clientMessageId: uniq("cm_restrito_outro") },
        { auth: { uid: uidRestrito, token: { role: "comercial" } } } as never
      )
    ).rejects.toMatchObject({ code: "permission-denied" });
    expect((global as unknown as { fetch?: jest.Mock }).fetch).not.toHaveBeenCalled();
  });

  test("18. Vendedor normal (sem restritoAoAtendimentoId) continua operando qualquer atendimento real — comportamento inalterado por esta correção", async () => {
    const uidNormal = uniq("vend_normal_irrestrito");
    await seedVendedor(uidNormal, "comercial"); // restritoAoAtendimentoId = null (default)
    const from1 = uniq("normal_atd1");
    const from2 = uniq("normal_atd2");
    const atendimento1 = await seedAtendimentoMeta(from1);
    const atendimento2 = await seedAtendimentoMeta(from2);

    const r1 = await callables.vendedorAssumirAtendimentoMeta.run({ atendimentoId: atendimento1 }, { auth: { uid: uidNormal, token: { role: "comercial" } } } as never);
    expect(r1.ok).toBe(true);
    const r2 = await callables.vendedorAssumirAtendimentoMeta.run({ atendimentoId: atendimento2 }, { auth: { uid: uidNormal, token: { role: "comercial" } } } as never);
    expect(r2.ok).toBe(true);
  });
});
