/**
 * meta_brain_tools_troca_de_produto_quantidade_firestore_emulator.test.ts
 * — Implantação Controlada, Etapa 7F (2026-10-26).
 *
 * ACHADO REAL: a Etapa 7E preservava `quantity` incondicionalmente na
 * troca explícita de produto ("quantidade pode fazer sentido para os
 * dois produtos") — mas isso HERDAVA silenciosamente a quantidade do
 * produto ANTERIOR quando a mensagem de troca não reafirmava nenhum
 * número. Corrigido: `quantity` agora é invalidado como qualquer outro
 * campo específico de categoria — só reaplicado quando a PRÓPRIA
 * mensagem de troca traz um número novo (ver `meta_brain_tools.ts`,
 * bloco "Etapa 7F").
 *
 * Achado adicional: "troque por"/"troca por" (preposição "por", muito
 * mais natural que "para" em português) nunca disparava
 * `explicitProductChangeRequested` — corrigido em
 * `meta_webhook_local_integration.ts::RE_TROCA_EXPLICITA_DE_PRODUTO`.
 *
 * Achado adicional: `valeria_catalog_drafts` (rascunho Vitre) também
 * acumulava medida/quantidade progressivamente e podia reintroduzir o
 * dado da categoria anterior num turno SEGUINTE à troca — corrigido com
 * uma segunda escrita best-effort que zera os dois campos no rascunho
 * no mesmo momento da troca.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_brain_tools_troca_de_produto_quantidade_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Etapa 7F — quantidade nunca herdada silenciosamente na troca de produto", () => {
  jest.setTimeout(60000);
  let admin: typeof import("firebase-admin");
  let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<any> };
  let atendimentoIdForMeta: (org: string, phone: string, from: string) => string;
  let conversationIdFor: (phone: string, from: string) => string;
  let VALERIA_META_ORGANIZATION_ID: string;

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    ciaSimularMensagemValeria = require("../cia_local_simulation").ciaSimularMensagemValeria;
    atendimentoIdForMeta = require("../meta_identity_bridge").atendimentoIdForMeta;
    conversationIdFor = require("../meta_brain_execution_context").conversationIdFor;
    VALERIA_META_ORGANIZATION_ID = require("../meta_brain_execution_context").VALERIA_META_ORGANIZATION_ID;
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
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Master Etapa 7F", funcao: "master", ativo: 1 });
  }
  function idsFor(sessionId: string) {
    const from = `cia_sim_${sessionId}`;
    return {
      atendimentoId: atendimentoIdForMeta(VALERIA_META_ORGANIZATION_ID, "cia_simulacao_local_3_7k", from),
      conversationId: conversationIdFor("cia_simulacao_local_3_7k", from),
    };
  }
  async function lerBriefingCanonico(conversationId: string) {
    const snap = await admin.firestore().collection("valeria_technical_briefings").doc(conversationId).get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : null;
  }
  async function lerDraftCanonico(conversationId: string) {
    const snap = await admin.firestore().collection("valeria_catalog_drafts").doc(conversationId).get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : null;
  }
  async function iniciarSessao(sessionPrefix: string) {
    const uid = uniq(`uid_7f_${sessionPrefix}`);
    await seedMaster(uid);
    const sessionId = uniq(`sess_7f_${sessionPrefix}`);
    return { uid, sessionId, ...idsFor(sessionId) };
  }
  async function enviar(uid: string, sessionId: string, texto: string) {
    return ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto }, callerFor(uid, "master"));
  }

  // ── A-E — os 5 exemplos da Etapa 7F ──────────────────────────────────
  test("A. Quantidade NOVA mencionada na própria mensagem de troca: usa a nova (1), nunca a antiga (2)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("a");
    await enviar(uid, sessionId, "Quero placas de acrílico, 2 unidades.");
    await enviar(uid, sessionId, "Na verdade, quero uma caixa.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    expect(b?.quantity).toBe(1); // "uma caixa" reconhecida como quantidade NOVA desta mensagem — nunca 2.
  });

  test("B. Nenhuma quantidade nova na mensagem de troca: fica PENDENTE (null), nunca herda a antiga (2)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("b");
    await enviar(uid, sessionId, "Quero placas de acrílico, 2 unidades.");
    await enviar(uid, sessionId, "Mudei de ideia, quero caixas.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    expect(b?.quantity).toBeNull(); // achado central da Etapa 7F — nunca mais herdado silenciosamente.
  });

  test("C. Quantidade REAFIRMADA explicitamente no novo pedido (2, coincidentemente igual à antiga): usa a nova evidência, não a herança", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c");
    await enviar(uid, sessionId, "Quero placas de acrílico, 2 unidades.");
    const r2 = await enviar(uid, sessionId, "Troque por 2 caixas.");
    expect(r2.ok).toBe(true); // "troque por" agora reconhecido como troca explícita (achado adicional).
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    expect(b?.quantity).toBe(2); // reafirmado NESTA mensagem — nunca uma herança silenciosa.
  });

  test("D. 'Quero também uma caixa': nunca substitui silenciosamente o primeiro produto (política já definida na 7E)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("d");
    await enviar(uid, sessionId, "Quero placas de acrílico, 2 unidades.");
    const r2 = await enviar(uid, sessionId, "Quero também uma caixa.");
    expect(r2.respostaValeria.text).toMatch(/um pedido por vez|dois produtos/i);
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa"); // nunca muda sem sinal explícito.
    expect(b?.quantity).toBe(2); // dado original nunca tocado pelo pedido ambíguo de um segundo produto.
  });

  test("E. Nenhuma dimensão da placa migra para a caixa na troca explícita", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("e");
    await enviar(uid, sessionId, "Quero placas de acrílico com 80 cm de largura por 50 cm de altura.");
    await enviar(uid, sessionId, "Na verdade, quero caixas.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    expect((b?.dimensions as any)?.larguraMm).toBeNull();
    expect((b?.dimensions as any)?.alturaMm).toBeNull();
  });

  // ── Rascunho de catálogo (valeria_catalog_drafts) nunca reintroduz dado antigo num turno seguinte ──
  test("Rascunho de catálogo: medida/quantidade antigas não reaparecem num turno POSTERIOR à troca (achado adicional desta etapa)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("draft");
    await enviar(uid, sessionId, "Quero placas de acrílico com 80 cm de largura por 50 cm de altura, 2 unidades.");
    await enviar(uid, sessionId, "Na verdade, quero caixas.");
    // Turno seguinte, sem mencionar medida/quantidade de novo.
    await enviar(uid, sessionId, "O material é acrílico também.");
    const draft = await lerDraftCanonico(conversationId);
    expect((draft?.fields as any)?.customDimensions).toBeNull();
    expect((draft?.fields as any)?.quantity).toBeNull();
    const b = await lerBriefingCanonico(conversationId);
    expect((b?.dimensions as any)?.larguraMm).toBeNull(); // confirma que o TechnicalBriefing também nunca reabsorveu o dado antigo.
    expect(b?.quantity).toBeNull();
  });

  // ── Negativos / reconfirmações ───────────────────────────────────────
  test("Mudança ambígua: continua pedindo esclarecimento, nunca decide sozinho (reconfirmação da 7E)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("ambig");
    await enviar(uid, sessionId, "Quero placas de acrílico com 80 cm de largura por 50 cm de altura.");
    const r2 = await enviar(uid, sessionId, "Acho que uma caixa também seria uma opção.");
    expect(r2.respostaValeria.text).toMatch(/confirmar|trocar/i);
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa");
  });

  test("Menção só como comparação: categoria nunca muda (reconfirmação da 7E)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("comp");
    await enviar(uid, sessionId, "Quero placas de acrílico com 80 cm de largura por 50 cm de altura.");
    await enviar(uid, sessionId, "Uma caixa custaria mais barato que a placa?");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa");
    expect((b?.dimensions as any)?.larguraMm).toBe(800);
  });

  test("Cliente sob controle humano: pedido de troca de produto NÃO fura o bloqueio de resposta automática", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("humano");
    await enviar(uid, sessionId, "Quero placas de acrílico com 80 cm de largura por 50 cm de altura.");
    await enviar(uid, sessionId, "Quero falar com um atendente humano.");
    const r3 = await enviar(uid, sessionId, "Na verdade, quero caixas.");
    expect(r3.outcome).toBe("skipped_human_in_control");
    expect(r3.respostaValeria).toBeNull();
    expect(r3.modoAtendimento).toBe("humano");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("placa"); // nunca processado — o gate de controle humano bloqueia ANTES do cérebro.
  });

  test("Atendimento sem isTeste:true é rejeitado pela guarda existente", async () => {
    const { uid, sessionId, atendimentoId } = await iniciarSessao("naoteste");
    const { ATENDIMENTOS_COL } = require("../meta_identity_bridge");
    await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).set({
      id: atendimentoId, isTeste: false, channel: "whatsapp_meta", modoAtendimento: "valeria", createdAt: Date.now(), updatedAt: Date.now(),
    });
    await expect(
      ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Na verdade, quero caixas." }, callerFor(uid, "master"))
    ).rejects.toMatchObject({ code: "failed-precondition" });
  });

  test("Projeto de produção (erp-vrmarcas) é bloqueado pela guarda de ambiente", async () => {
    const { uid, sessionId, atendimentoId } = await iniciarSessao("prod");
    const original = process.env.GCLOUD_PROJECT;
    process.env.GCLOUD_PROJECT = "erp-vrmarcas";
    try {
      await expect(
        ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto: "Na verdade, quero caixas." }, callerFor(uid, "master"))
      ).rejects.toThrow(/Firestore Emulator/);
    } finally {
      if (original === undefined) delete process.env.GCLOUD_PROJECT;
      else process.env.GCLOUD_PROJECT = original;
    }
    const atd = await admin.firestore().collection(require("../meta_identity_bridge").ATENDIMENTOS_COL).doc(atendimentoId).get();
    expect(atd.exists).toBe(false);
  });

  test("Ausência de qualquer efeito externo real (Meta/OpenAI/Chatvolt) no código alterado desta etapa", () => {
    const fs = require("fs");
    const path = require("path");
    const srcWebhook = fs.readFileSync(path.resolve(__dirname, "../meta_webhook_local_integration.ts"), "utf8") as string;
    expect(srcWebhook).not.toMatch(/graph\.facebook\.com/);
    expect(srcWebhook).not.toMatch(/chatvolt/i);
    const srcTools = fs.readFileSync(path.resolve(__dirname, "../meta_brain_tools.ts"), "utf8") as string;
    expect(srcTools).not.toMatch(/graph\.facebook\.com/);
    expect(srcTools).not.toMatch(/fetch\(\s*["'`].*chatvolt/i);
    expect(srcTools).not.toMatch(/chatvolt.*\.(com|io)\//i);
  });
});
