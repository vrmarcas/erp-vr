/**
 * handoff_confirmation_cliente_firestore_emulator.test.ts — rodada
 * "corrigir confirmação ao cliente no handoff humano" (2026-12-04).
 *
 * ACHADO REAL (5º teste real do Piloto 4): o handoff de material não
 * cadastrado bloqueava a IA corretamente (`modoAtendimento:"humano"`),
 * mas a resposta final do próprio turno era suprimida pela checagem
 * geral de envio automático (`claimAutoSendIfIaMode`) por já estar em
 * modo humano — o cliente ficava sem NENHUMA confirmação. Corrigido com
 * dois mecanismos novos, deliberadamente restritos a este handoff (nunca
 * uma liberação geral de envio em modo humano):
 *
 *  - `setModoAtendimentoHumanoComHandoffPendente` — transição ATÔMICA
 *    para "humano" + agendamento de UMA confirmação específica, só
 *    quando esta chamada é quem de fato transiciona o modo (nunca se um
 *    humano já tinha assumido antes).
 *  - `claimHandoffConfirmationSend` — reivindicação transacional e
 *    idempotente do envio dessa confirmação específica (nunca uma
 *    segunda vez, nunca para uma chave diferente).
 *
 * Esta suíte prova, contra o Firestore Emulator real, os cenários B-D/J
 * pedidos nesta rodada no nível dos dois primitivos acima (onde a
 * segurança de corrida de fato vive) — A/E/F/G/H/I já estão cobertos
 * pela suíte existente (material_nao_cadastrado_handoff_firestore_emulator.test.ts
 * para o caminho de negócio completo; meta_webhook*.test.ts para o
 * bloqueio geral de IA em modo humano) e não são duplicados aqui.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[handoff_confirmation_cliente_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

function uniq(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

d("Confirmação ao cliente no handoff humano — race-safe, idempotente, nunca libera envio geral (Firestore Emulator real)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  let setModoAtendimentoHumanoComHandoffPendente: typeof import("../meta_conversation_adapter").setModoAtendimentoHumanoComHandoffPendente;
  let claimHandoffConfirmationSend: typeof import("../meta_conversation_adapter").claimHandoffConfirmationSend;
  let setModoAtendimentoHomolog: typeof import("../meta_conversation_adapter").setModoAtendimentoHomolog;
  let persistHumanEchoHomolog: typeof import("../meta_conversation_adapter").persistHumanEchoHomolog;

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    const mod = require("../meta_conversation_adapter");
    setModoAtendimentoHumanoComHandoffPendente = mod.setModoAtendimentoHumanoComHandoffPendente;
    claimHandoffConfirmationSend = mod.claimHandoffConfirmationSend;
    setModoAtendimentoHomolog = mod.setModoAtendimentoHomolog;
    persistHumanEchoHomolog = mod.persistHumanEchoHomolog;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  const phoneNumberId = "123";

  test("A. Material não cadastrado: transição agenda exatamente uma confirmação, e a reivindicação a entrega exatamente uma vez", async () => {
    const from = uniq("5511");
    const handoffKey = `material_not_found_${from}`;
    const texto = 'Recebi seu pedido envolvendo "ACM branco". Vou encaminhar os detalhes à nossa equipe para confirmar a disponibilidade e preparar o orçamento.';

    const transicao = await setModoAtendimentoHumanoComHandoffPendente(phoneNumberId, from, handoffKey, texto);
    expect(transicao.triggered).toBe(true);

    const conversaDoc = await admin.firestore().collection("valeria_meta_homolog_conversas").doc(`${phoneNumberId}__${from}`).get();
    expect(conversaDoc.data()?.modoAtendimento).toBe("humano");
    expect(conversaDoc.data()?.pendingHandoffConfirmation).toEqual({ key: handoffKey, text: texto, claimed: false, createdAt: expect.any(Number) });

    const claim1 = await claimHandoffConfirmationSend(phoneNumberId, from, handoffKey);
    expect(claim1).toEqual({ allowed: true, text: texto });

    // B. Reivindicação repetida (retry/reentrância) da MESMA chave nunca entrega uma segunda confirmação.
    const claim2 = await claimHandoffConfirmationSend(phoneNumberId, from, handoffKey);
    expect(claim2).toEqual({ allowed: false, reason: "JA_CONFIRMADO" });
  });

  test("C. Webhook duplicado (mesma chave, chamada concorrente) — só uma das duas reivindicações vence, nunca as duas", async () => {
    const from = uniq("5511");
    const handoffKey = `material_not_found_${from}`;
    await setModoAtendimentoHumanoComHandoffPendente(phoneNumberId, from, handoffKey, "texto de teste");

    const [c1, c2] = await Promise.all([claimHandoffConfirmationSend(phoneNumberId, from, handoffKey), claimHandoffConfirmationSend(phoneNumberId, from, handoffKey)]);
    const allowedCount = [c1, c2].filter((c) => c.allowed).length;
    expect(allowedCount).toBe(1);
  });

  test("D. Vendedor já assumiu antes do handoff (echo humano anterior) — handoff NUNCA agenda uma nova confirmação, mensagem automática fica suprimida", async () => {
    const from = uniq("5511");
    // Vendedor já respondeu manualmente ANTES de qualquer handoff automático desta rodada.
    await persistHumanEchoHomolog({
      phoneNumberId,
      to: from,
      externalMessageId: uniq("wamid.ECHO"),
      type: "text",
      text: "Oi, já estou olhando seu pedido.",
      timestampMs: Date.now(),
    });

    const handoffKey = `material_not_found_${from}`;
    const transicao = await setModoAtendimentoHumanoComHandoffPendente(phoneNumberId, from, handoffKey, "texto que nunca deveria ser agendado");
    expect(transicao.triggered).toBe(false);

    const conversaDoc = await admin.firestore().collection("valeria_meta_homolog_conversas").doc(`${phoneNumberId}__${from}`).get();
    expect(conversaDoc.data()?.pendingHandoffConfirmation).toBeUndefined();
    expect(conversaDoc.data()?.modoAtendimento).toBe("humano"); // preservado, nunca sobrescrito.

    const claim = await claimHandoffConfirmationSend(phoneNumberId, from, handoffKey);
    expect(claim).toEqual({ allowed: false, reason: "HANDOFF_NAO_PENDENTE" });
  });

  test("D2. Conversa já em modo humano por um handoff ANTERIOR (motivo distinto) — um segundo handoff nunca reagenda nem reenvia confirmação", async () => {
    const from = uniq("5511");
    const primeiraChave = `custom_quote_handoff_${from}`;
    const primeiraTransicao = await setModoAtendimentoHumanoComHandoffPendente(phoneNumberId, from, primeiraChave, "primeira confirmação");
    expect(primeiraTransicao.triggered).toBe(true);
    const primeiroClaim = await claimHandoffConfirmationSend(phoneNumberId, from, primeiraChave);
    expect(primeiroClaim.allowed).toBe(true);

    // Handoff de material não cadastrado chega DEPOIS, na mesma conversa já humana.
    const segundaChave = `material_not_found_${from}`;
    const segundaTransicao = await setModoAtendimentoHumanoComHandoffPendente(phoneNumberId, from, segundaChave, "segunda confirmação — nunca deveria sair");
    expect(segundaTransicao.triggered).toBe(false);

    const segundoClaim = await claimHandoffConfirmationSend(phoneNumberId, from, segundaChave);
    expect(segundoClaim).toEqual({ allowed: false, reason: "HANDOFF_NAO_PENDENTE" });
  });

  test("J. Mesma conversa permanece associada ao longo de transição + reivindicação (chave/handoff nunca migram de atendimento)", async () => {
    const fromA = uniq("5511A");
    const fromB = uniq("5511B");
    const chaveA = `material_not_found_${fromA}`;
    const chaveB = `material_not_found_${fromB}`;

    await setModoAtendimentoHumanoComHandoffPendente(phoneNumberId, fromA, chaveA, "texto A");
    await setModoAtendimentoHumanoComHandoffPendente(phoneNumberId, fromB, chaveB, "texto B");

    // A chave de B nunca é aceita na conversa de A, mesmo phoneNumberId.
    const claimCruzado = await claimHandoffConfirmationSend(phoneNumberId, fromA, chaveB);
    expect(claimCruzado).toEqual({ allowed: false, reason: "HANDOFF_NAO_PENDENTE" });

    const claimCorreto = await claimHandoffConfirmationSend(phoneNumberId, fromA, chaveA);
    expect(claimCorreto.allowed).toBe(true);
  });

  test("A2. Wiring real: executeTool('atualizar_qualificacao') expõe exatamente o contrato que meta_webhook.ts consome (materialNotFoundHandoffNewlyTriggered/MaterialText/Key) e a chave devolvida realmente destrava a confirmação certa", async () => {
    const { fsWrite } = require("../kv_store");
    await fsWrite("erp_config", { financeiro: { overhead: 41.16, vrml: 20, impostos: 0 }, materiais: [] });

    const from = uniq("5511");
    const context = { conversationId: `${phoneNumberId}__${from}`, organizationId: "org_teste", phoneNumberId, from };

    const { emptyCatalogDraft, saveCatalogDraft } = require("../catalog_draft");
    const draft = emptyCatalogDraft(context.conversationId, null, true);
    draft.category = "placas";
    draft.resolutionType = "NO_CATALOG_MATCH";
    draft.qualificationStatus = "ROUTED_TO_CUSTOM";
    await saveCatalogDraft(draft);

    const { executeTool } = require("../meta_brain_tools");
    await executeTool(
      "atualizar_qualificacao",
      {
        categoria: "placas",
        customerExplicitlyRequestsCustom: true,
        customDimensions: { larguraCm: 50, alturaCm: 40 },
        quantity: 2,
        categoryQualificationSignals: { modeloReferencia: "mandou uma foto do local", temArte: false, conteudoDesejado: "nome VR Marcas", espessura: "3mm" },
      },
      context
    );
    const result = await executeTool("atualizar_qualificacao", { categoria: "placas", customerExplicitlyRequestsCustom: true, categoryQualificationSignals: { materialTexto: "ACM branco" } }, context);

    expect(result.data.materialNotFoundHandoffNewlyTriggered).toBe(true);
    expect(result.data.materialNotFoundHandoffMaterialText).toBe("ACM branco");
    expect(typeof result.data.materialNotFoundHandoffKey).toBe("string");

    // Exatamente o caminho que meta_webhook.ts percorre: a chave devolvida pela ferramenta DESTRAVA a confirmação pendente real.
    const claim = await claimHandoffConfirmationSend(phoneNumberId, from, result.data.materialNotFoundHandoffKey);
    expect(claim.allowed).toBe(true);
    if (claim.allowed) expect(claim.text).toContain("ACM branco");

    // Uma SEGUNDA chamada da mesma ferramenta (replay/retry do mesmo turno) nunca é "newly triggered" outra vez — idempotência de negócio preservada.
    const replay = await executeTool("atualizar_qualificacao", { categoria: "placas", customerExplicitlyRequestsCustom: true, categoryQualificationSignals: { materialTexto: "ACM branco" } }, context);
    expect(replay.data.materialNotFoundHandoffNewlyTriggered).toBe(false);
    expect(replay.data.materialNotFoundHandoffKey).toBeNull();
  });

  test("Nunca flipa modoAtendimento de volta para 'ia' — setModoAtendimentoHomolog continua podendo ser chamado por outro motivo, mas esta função nunca reverte", async () => {
    const from = uniq("5511");
    const handoffKey = `material_not_found_${from}`;
    await setModoAtendimentoHumanoComHandoffPendente(phoneNumberId, from, handoffKey, "texto");

    // Confirma que o estado "humano" nunca é revertido por uma segunda
    // chamada a esta MESMA função (idempotência de estado, nunca um
    // segundo efeito).
    const segunda = await setModoAtendimentoHumanoComHandoffPendente(phoneNumberId, from, `${handoffKey}_outra`, "outro texto");
    expect(segunda.triggered).toBe(false);
    const conversaDoc = await admin.firestore().collection("valeria_meta_homolog_conversas").doc(`${phoneNumberId}__${from}`).get();
    expect(conversaDoc.data()?.modoAtendimento).toBe("humano");
    // A confirmação original pendente nunca é substituída pela segunda tentativa.
    expect(conversaDoc.data()?.pendingHandoffConfirmation?.key).toBe(handoffKey);
  });
});
