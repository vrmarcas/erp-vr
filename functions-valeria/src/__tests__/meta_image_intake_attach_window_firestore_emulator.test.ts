/**
 * meta_image_intake_attach_window_firestore_emulator.test.ts —
 * "Operação Valéria", diagnóstico pós-3º teste real (2026-12-04).
 *
 * ACHADO REAL: `attachVisualObservations` anexava observações visuais
 * do LLM à imagem MAIS RECENTE da conversa, sem nenhum limite de
 * tempo — se o modelo relatasse observações num turno sem foto nova
 * real (confirmado: aconteceu no 1º teste real do Piloto 4, onde o
 * modelo relatou observações a partir de texto antigo, sem foto nenhuma
 * neste turno), a função sobrescrevia silenciosamente o registro de uma
 * foto de SEMANAS atrás com texto fabricado, sem nenhuma relação com
 * ela. Esta suíte prova, contra o Firestore Emulator real, que a janela
 * de tempo (`VISUAL_OBSERVATION_ATTACH_WINDOW_MS`) corrige isso.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_image_intake_attach_window_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("attachVisualObservations — só anexa dentro da janela de tempo do próprio turno (Firestore Emulator real)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  let attachVisualObservations: typeof import("../meta_image_intake").attachVisualObservations;
  let VISUAL_OBSERVATION_ATTACH_WINDOW_MS: number;

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    const mod = require("../meta_image_intake");
    attachVisualObservations = mod.attachVisualObservations;
    VISUAL_OBSERVATION_ATTACH_WINDOW_MS = mod.VISUAL_OBSERVATION_ATTACH_WINDOW_MS;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async function seedIntake(conversationId: string, externalMessageId: string, receivedAt: number): Promise<void> {
    await admin.firestore().collection("valeria_meta_image_intake").doc(externalMessageId).set({
      externalMessageId,
      conversationId,
      phoneNumberId: "123",
      from: "556299396135",
      mediaId: "media_teste",
      caption: null,
      status: "stored",
      storagePath: `valeria_meta_images_private/123/${externalMessageId}.jpg`,
      mimeType: "image/jpeg",
      errorCode: null,
      receivedAt,
    });
  }

  test("foto recebida HÁ SEMANAS, sem foto nova neste turno — observações do modelo NUNCA são anexadas a ela (reproduz o achado real do 1º teste)", async () => {
    const conversationId = uniq("conv_foto_antiga");
    const externalMessageId = `wamid.FOTO_ANTIGA_${conversationId}`;
    await seedIntake(conversationId, externalMessageId, Date.now() - 30 * 24 * 60 * 60 * 1000); // 30 dias atrás.

    await attachVisualObservations(conversationId, ["observação fabricada sem foto real neste turno"]);

    const doc = await admin.firestore().collection("valeria_meta_image_intake").doc(externalMessageId).get();
    expect(doc.data()!.visualObservations).toBeUndefined(); // nunca sobrescrito.
  });

  test("foto recebida DENTRO da janela do turno — observações são anexadas normalmente (nunca quebra o caso real)", async () => {
    const conversationId = uniq("conv_foto_recente");
    const externalMessageId = `wamid.FOTO_RECENTE_${conversationId}`;
    await seedIntake(conversationId, externalMessageId, Date.now() - 5_000); // 5s atrás — mesmo turno.

    await attachVisualObservations(conversationId, ["parece uma caixa retangular, acabamento fosco"]);

    const doc = await admin.firestore().collection("valeria_meta_image_intake").doc(externalMessageId).get();
    expect(doc.data()!.visualObservations).toEqual(["parece uma caixa retangular, acabamento fosco"]);
  });

  test("foto recebida perto do limiar da janela (ainda dentro) — anexa normalmente", async () => {
    // Nunca exatamente no limiar: comparar contra Date.now() de verdade
    // (não um relógio congelado) deixaria este teste dependente de
    // quantos ms o próprio Firestore Emulator leva para processar a
    // escrita — flakiness real, não do comportamento testado. Uma
    // margem de 2s dentro da janela prova o mesmo sem essa corrida.
    const conversationId = uniq("conv_foto_limiar");
    const externalMessageId = `wamid.FOTO_LIMIAR_${conversationId}`;
    await seedIntake(conversationId, externalMessageId, Date.now() - VISUAL_OBSERVATION_ATTACH_WINDOW_MS + 2_000);

    await attachVisualObservations(conversationId, ["observação no limiar"]);

    const doc = await admin.firestore().collection("valeria_meta_image_intake").doc(externalMessageId).get();
    expect(doc.data()!.visualObservations).toEqual(["observação no limiar"]);
  });

  test("1ms além da janela — nunca anexa", async () => {
    const conversationId = uniq("conv_foto_1ms_alem");
    const externalMessageId = `wamid.FOTO_1MS_${conversationId}`;
    await seedIntake(conversationId, externalMessageId, Date.now() - VISUAL_OBSERVATION_ATTACH_WINDOW_MS - 1);

    await attachVisualObservations(conversationId, ["observação tarde demais"]);

    const doc = await admin.firestore().collection("valeria_meta_image_intake").doc(externalMessageId).get();
    expect(doc.data()!.visualObservations).toBeUndefined();
  });

  test("nenhuma imagem na conversa — nunca lança, só não grava nada", async () => {
    const conversationId = uniq("conv_sem_foto_nenhuma");
    await expect(attachVisualObservations(conversationId, ["qualquer coisa"])).resolves.toBeUndefined();
  });
});
