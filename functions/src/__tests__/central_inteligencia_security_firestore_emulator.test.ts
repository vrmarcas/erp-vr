/**
 * central_inteligencia_security_firestore_emulator.test.ts — Fase 3.7H
 * (2026-10-22), seção 4.
 *
 * Os 10 cenários de segurança pedidos para `ciaRegistrarFeedback`
 * (functions/src/central_inteligencia.ts) — nunca confia só no bloqueio
 * visual do menu (index.html): todo cenário aqui invoca a MESMA função
 * real que o botão "Salvar avaliação" chama, com o mesmo contexto de
 * auth que o Cloud Functions runtime real passaria
 * (`{auth:{uid, token:{role}}}` — mesmo padrão já usado por
 * `orc_valeria_actions_firestore_emulator.test.ts`, primeira suíte deste
 * codebase). O cenário 8 (escrita direta na coleção) usa o Auth Emulator
 * real (troca de custom token por ID token) + a API REST do Firestore
 * Emulator — prova a REGRA de verdade, nunca o Admin SDK (que ignora
 * regras por definição).
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[central_inteligencia_security_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("ciaRegistrarFeedback — segurança (Fase 3.7H, seção 4)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  let ciaRegistrarFeedback: { run: (data: unknown, context: unknown) => Promise<unknown> };

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    ciaRegistrarFeedback = require("../central_inteligencia").ciaRegistrarFeedback;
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

  async function seedAtendimentoHomolog(organizationId: string): Promise<{ atendimentoId: string; valeriaMsgId: string; customerMsgId: string }> {
    const atendimentoId = uniq("atd_sec");
    await admin.firestore().collection("atendimentos").doc(atendimentoId).set({
      id: atendimentoId, organizationId, isTeste: true, nome: "Fernanda (teste)", modoAtendimento: "valeria", status: "aberto", createdAt: Date.now(), updatedAt: Date.now(),
    });
    const valeriaMsgRef = admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc();
    await valeriaMsgRef.set({ id: valeriaMsgRef.id, atendimentoId, actorType: "valeria", text: "Anotado: 5mm.", createdAt: Date.now() });
    const customerMsgRef = admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc();
    await customerMsgRef.set({ id: customerMsgRef.id, atendimentoId, actorType: "customer", text: "Pode ser 5mm.", createdAt: Date.now() });
    return { atendimentoId, valeriaMsgId: valeriaMsgRef.id, customerMsgId: customerMsgRef.id };
  }

  async function ultimoFeedbackPara(mensagemId: string): Promise<Record<string, unknown> | null> {
    const snap = await admin.firestore().collection("valeria_feedback").where("mensagemId", "==", mensagemId).get();
    const docs = snap.docs.map((d) => d.data()).sort((a, b) => ((b.dataAvaliacao as number) ?? 0) - ((a.dataAvaliacao as number) ?? 0));
    return docs[0] ?? null;
  }

  // ── 1. Master autenticado registra avaliação ──────────────────────────────
  test("1. Master autenticado registra avaliação com sucesso", async () => {
    const uid = uniq("uid_master");
    await seedUsuario(uid, "master");
    const { atendimentoId, valeriaMsgId } = await seedAtendimentoHomolog("org_sec_1");
    const r = (await ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "adequada" }, callerFor(uid, "master"))) as { ok: boolean; feedbackId: string };
    expect(r.ok).toBe(true);
    const doc = await admin.firestore().collection("valeria_feedback").doc(r.feedbackId).get();
    expect(doc.exists).toBe(true);
    expect(doc.data()?.autorUid).toBe(uid);
  });

  // ── 2. Comercial tenta registrar avaliação ────────────────────────────────
  test("2. Comercial tenta registrar avaliação — bloqueado (permission-denied)", async () => {
    const uid = uniq("uid_comercial");
    await seedUsuario(uid, "comercial");
    const { atendimentoId, valeriaMsgId } = await seedAtendimentoHomolog("org_sec_2");
    await expect(ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "adequada" }, callerFor(uid, "comercial"))).rejects.toMatchObject({ code: "permission-denied" });
  });

  // ── 3. Usuário sem autenticação ───────────────────────────────────────────
  test("3. Usuário sem autenticação — bloqueado (unauthenticated)", async () => {
    const { atendimentoId, valeriaMsgId } = await seedAtendimentoHomolog("org_sec_3");
    await expect(ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "adequada" }, {} as never)).rejects.toMatchObject({ code: "unauthenticated" });
  });

  // ── 4. organizationId forjado no payload é ignorado ───────────────────────
  test("4. organizationId forjado no payload é ignorado — gravado é sempre o do atendimento real", async () => {
    const uid = uniq("uid_master4");
    await seedUsuario(uid, "master");
    const { atendimentoId, valeriaMsgId } = await seedAtendimentoHomolog("org_sec_4_real");
    const r = (await ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "adequada", organizationId: "org_forjada_pelo_cliente" }, callerFor(uid, "master"))) as { feedbackId: string };
    const doc = await admin.firestore().collection("valeria_feedback").doc(r.feedbackId).get();
    expect(doc.data()?.organizationId).toBe("org_sec_4_real");
  });

  // ── 5. Avaliar mensagem de cliente como se fosse da IA ────────────────────
  test("5. Avaliar mensagem do CLIENTE (actorType!=='valeria') — bloqueado (invalid-argument)", async () => {
    const uid = uniq("uid_master5");
    await seedUsuario(uid, "master");
    const { atendimentoId, customerMsgId } = await seedAtendimentoHomolog("org_sec_5");
    await expect(ciaRegistrarFeedback.run({ atendimentoId, mensagemId: customerMsgId, resultado: "adequada" }, callerFor(uid, "master"))).rejects.toMatchObject({ code: "invalid-argument" });
  });

  // ── 6. Mensagem inexistente ────────────────────────────────────────────────
  test("6. Mensagem inexistente — bloqueado (not-found)", async () => {
    const uid = uniq("uid_master6");
    await seedUsuario(uid, "master");
    const { atendimentoId } = await seedAtendimentoHomolog("org_sec_6");
    await expect(ciaRegistrarFeedback.run({ atendimentoId, mensagemId: "mensagem_que_nunca_existiu", resultado: "adequada" }, callerFor(uid, "master"))).rejects.toMatchObject({ code: "not-found" });
  });

  // ── 7. autorUid forjado no payload é ignorado ─────────────────────────────
  test("7. autorUid forjado no payload é ignorado — gravado é sempre o uid REAL do caller autenticado", async () => {
    const uid = uniq("uid_master7");
    await seedUsuario(uid, "master");
    const { atendimentoId, valeriaMsgId } = await seedAtendimentoHomolog("org_sec_7");
    const r = (await ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "adequada", autorUid: "uid_de_outra_pessoa_forjado" }, callerFor(uid, "master"))) as { feedbackId: string };
    const doc = await admin.firestore().collection("valeria_feedback").doc(r.feedbackId).get();
    expect(doc.data()?.autorUid).toBe(uid);
    expect(doc.data()?.autorUid).not.toBe("uid_de_outra_pessoa_forjado");
  });

  // ── 8. Escrita direta na coleção (client, nunca Admin SDK) ────────────────
  test("8. Escrita direta em valeria_feedback pelo client (Auth Emulator real + REST do Firestore Emulator) — bloqueada pela Rule (403 PERMISSION_DENIED)", async () => {
    const uid = uniq("uid_direct_write");
    await admin.auth().createUser({ uid });
    await admin.auth().setCustomUserClaims(uid, { role: "master" }); // mesmo um MASTER nunca pode escrever direto — só a Cloud Function (Admin SDK) pode.
    await seedUsuario(uid, "master");
    const customToken = await admin.auth().createCustomToken(uid);
    const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
    const exch = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: customToken, returnSecureToken: true }),
    });
    const { idToken } = (await exch.json()) as { idToken: string };
    const project = "demo-erp-vrmarcas-meta";
    const fsRes = await fetch(`http://${EMULATOR_HOST}/v1/projects/${project}/databases/(default)/documents/valeria_feedback`, {
      method: "POST",
      headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ fields: { resultado: { stringValue: "adequada" }, autorUid: { stringValue: uid } } }),
    });
    expect(fsRes.status).toBe(403);
    const body = (await fsRes.json()) as { error?: { status?: string } };
    expect(body.error?.status).toBe("PERMISSION_DENIED");
  });

  // ── 9/10. Avaliação duplicada / nova avaliação da mesma resposta ──────────
  test("9/10. Duas avaliações da MESMA resposta — nunca sobrescreve, histórico preserva as duas, a mais recente é identificável", async () => {
    const uid1 = uniq("uid_avaliador_1");
    const uid2 = uniq("uid_avaliador_2");
    await seedUsuario(uid1, "master");
    await seedUsuario(uid2, "master");
    const { atendimentoId, valeriaMsgId } = await seedAtendimentoHomolog("org_sec_9");

    const r1 = (await ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "adequada" }, callerFor(uid1, "master"))) as { feedbackId: string };
    await new Promise((resolve) => setTimeout(resolve, 5)); // garante dataAvaliacao estritamente maior na segunda.
    const r2 = (await ciaRegistrarFeedback.run({ atendimentoId, mensagemId: valeriaMsgId, resultado: "precisa_melhorar", motivo: "Reavaliação." }, callerFor(uid2, "master"))) as { feedbackId: string };

    expect(r1.feedbackId).not.toBe(r2.feedbackId); // dois documentos DISTINTOS — nunca o mesmo id reescrito.
    const snap = await admin.firestore().collection("valeria_feedback").where("mensagemId", "==", valeriaMsgId).get();
    expect(snap.size).toBe(2); // ambas permanecem.

    const d1 = (await admin.firestore().collection("valeria_feedback").doc(r1.feedbackId).get()).data();
    const d2 = (await admin.firestore().collection("valeria_feedback").doc(r2.feedbackId).get()).data();
    expect(d1?.resultado).toBe("adequada"); // nunca sobrescrito pela segunda.
    expect(d2?.resultado).toBe("precisa_melhorar");

    const maisRecente = await ultimoFeedbackPara(valeriaMsgId);
    expect(maisRecente?.autorUid).toBe(uid2); // a mais recente é identificável (maior dataAvaliacao).
  });

  // ── Bônus: atendimento de produção (isTeste!==true) — nunca avaliável ────
  test("Bônus — atendimento que NÃO é de homologação (isTeste!==true) — bloqueado mesmo para Master", async () => {
    const uid = uniq("uid_master_prod");
    await seedUsuario(uid, "master");
    const atendimentoId = uniq("atd_producao_real");
    await admin.firestore().collection("atendimentos").doc(atendimentoId).set({ id: atendimentoId, organizationId: "org_prod", isTeste: false, nome: "Cliente real", createdAt: Date.now() });
    const msgRef = admin.firestore().collection("atendimentos").doc(atendimentoId).collection("mensagens").doc();
    await msgRef.set({ id: msgRef.id, atendimentoId, actorType: "valeria", text: "Resposta real.", createdAt: Date.now() });
    await expect(ciaRegistrarFeedback.run({ atendimentoId, mensagemId: msgRef.id, resultado: "adequada" }, callerFor(uid, "master"))).rejects.toMatchObject({ code: "permission-denied" });
  });
});
