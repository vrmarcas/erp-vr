/**
 * reconcile_homolog_historico_mensagens_firestore_emulator.test.ts —
 * "Operação Valéria", rodada "corrigir estado do painel e recuperar
 * histórico Meta" (2026-12-04).
 *
 * Prova, contra o Firestore Emulator real, o script de reconciliação
 * única de histórico (`scripts/reconcile_homolog_historico_mensagens.js`)
 * — executado como processo filho real (não importado), exatamente como
 * seria rodado manualmente. O script tem os IDs do atendimento de teste
 * HARDCODED (requisito de segurança — nunca aceita projectId/ids por
 * parâmetro, para nunca arriscar migrar o atendimento errado); aqui a
 * semente usa exatamente esses mesmos IDs, e o Emulator intercepta toda
 * chamada Firestore independente do projectId usado pelo script.
 */
import { execFileSync } from "child_process";
import * as path from "path";

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[reconcile_homolog_historico_mensagens_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

const SCRIPT_PATH = path.join(__dirname, "..", "..", "scripts", "reconcile_homolog_historico_mensagens.js");
const PHONE_NUMBER_ID = "1422716937597859";
const FROM = "556299396135";
const CONVERSA_ID = `${PHONE_NUMBER_ID}__${FROM}`;
const ORGANIZATION_ID = "cmmmk6oqi02hmlcxugbddv62q";
const ATENDIMENTO_ID = `meta_${ORGANIZATION_ID}__${PHONE_NUMBER_ID}__${FROM}`;
const BRIDGE_ID = `${ORGANIZATION_ID}__${PHONE_NUMBER_ID}__${FROM}`;

function runScript(flag: "--dry-run" | "--execute"): { status: number; output: string } {
  try {
    const output = execFileSync("node", [SCRIPT_PATH, flag], { encoding: "utf8", env: process.env });
    return { status: 0, output };
  } catch (e) {
    const err = e as { status: number; stdout?: string; stderr?: string };
    return { status: err.status, output: `${err.stdout ?? ""}\n${err.stderr ?? ""}` };
  }
}

d("reconcile_homolog_historico_mensagens.js (Firestore Emulator real, processo filho)", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    // MESMO projectId hardcoded no script (nunca "demo-..." aqui) — o
    // Firestore Emulator particiona dados por projectId mesmo dentro do
    // MESMO processo emulado; `FIRESTORE_EMULATOR_HOST` (sempre presente
    // nesta suíte, ver `RUN_REAL` acima) garante que nenhuma chamada
    // alcança o projeto real, independente do nome usado.
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "erp-vrmarcas-homolog" });
  });

  async function seedLink(): Promise<void> {
    const db = admin.firestore();
    await db.collection("meta_identity_bridges").doc(BRIDGE_ID).set({ atendimentoId: ATENDIMENTO_ID, organizationId: ORGANIZATION_ID, phoneNumberId: PHONE_NUMBER_ID, from: FROM });
    await db.collection("atendimentos").doc(ATENDIMENTO_ID).set({
      id: ATENDIMENTO_ID,
      channel: "whatsapp_meta",
      providerConversationId: CONVERSA_ID,
      modoAtendimento: "humano",
      resolvido: true,
      travaHumanaPermanente: false,
      ultimaMensagem: null,
      ultimaInteracaoEm: 1000,
    });
  }

  async function clearAll(): Promise<void> {
    const db = admin.firestore();
    const paths = [
      db.collection("meta_identity_bridges").doc(BRIDGE_ID),
      db.collection("atendimentos").doc(ATENDIMENTO_ID),
    ];
    for (const ref of paths) await ref.delete();
    const srcMsgs = await db.collection("valeria_meta_homolog_conversas").doc(CONVERSA_ID).collection("mensagens").get();
    await Promise.all(srcMsgs.docs.map((d2) => d2.ref.delete()));
    const destMsgs = await db.collection("atendimentos").doc(ATENDIMENTO_ID).collection("mensagens").get();
    await Promise.all(destMsgs.docs.map((d2) => d2.ref.delete()));
  }

  beforeEach(async () => {
    await clearAll();
    await seedLink();
  });

  afterAll(async () => {
    await clearAll();
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  async function seedSourceMessage(externalMessageId: string, direction: "inbound" | "outbound", timestampMs: number, text: string, origem?: string): Promise<void> {
    await admin
      .firestore()
      .collection("valeria_meta_homolog_conversas")
      .doc(CONVERSA_ID)
      .collection("mensagens")
      .doc(externalMessageId)
      .set({ externalMessageId, direction, timestampMs, text, origem: origem ?? null, createdAt: timestampMs });
  }

  test("1. Dry-run nunca escreve nada na projeção, mesmo relatando as mensagens elegíveis", async () => {
    await seedSourceMessage("wamid.A", "inbound", 1000, "Olá");
    await seedSourceMessage("wamid.B", "outbound", 2000, "Oi!", "ia");

    const result = runScript("--dry-run");
    expect(result.status).toBe(0);
    expect(result.output).toMatch(/elegíveis=2/);

    const destSnap = await admin.firestore().collection("atendimentos").doc(ATENDIMENTO_ID).collection("mensagens").get();
    expect(destSnap.size).toBe(0); // nunca escreveu.
  });

  test("2. Execução real preserva timestamps/direção originais e nunca gera IDs novos", async () => {
    await seedSourceMessage("wamid.ORIGINAL_ID", "inbound", 123456789, "Mensagem antiga de verdade");

    const result = runScript("--execute");
    expect(result.status).toBe(0);
    expect(result.output).toMatch(/inseridas=1/);

    const doc = await admin.firestore().collection("atendimentos").doc(ATENDIMENTO_ID).collection("mensagens").doc("wamid.ORIGINAL_ID").get();
    expect(doc.exists).toBe(true);
    const data = doc.data()!;
    expect(data.id).toBe("wamid.ORIGINAL_ID"); // nunca um id novo.
    expect(data.createdAt).toBe(123456789); // timestamp ORIGINAL, nunca Date.now().
    expect(data.actorType).toBe("customer"); // direção inbound preservada.
  });

  test("3. Idempotência real: rodar a migração 2x produz exatamente o mesmo resultado, sem duplicar", async () => {
    await seedSourceMessage("wamid.IDEMP", "outbound", 5000, "Resposta da IA", "ia");

    const first = runScript("--execute");
    expect(first.status).toBe(0);
    expect(first.output).toMatch(/inseridas=1/);

    const second = runScript("--execute");
    expect(second.status).toBe(0);
    expect(second.output).toMatch(/inseridas=0/);
    expect(second.output).toMatch(/já_idênticas=1/);

    const snap = await admin.firestore().collection("atendimentos").doc(ATENDIMENTO_ID).collection("mensagens").get();
    expect(snap.size).toBe(1); // nunca duplicou.
  });

  test("4. Conflito real: documento já existente com dados diferentes NUNCA é sobrescrito, e o script sinaliza erro", async () => {
    await seedSourceMessage("wamid.CONFLITO", "inbound", 9000, "Texto real original");
    // Simula um documento pré-existente na projeção com texto DIFERENTE
    // (nunca escrito por este script) — nunca deve ser sobrescrito.
    await admin.firestore().collection("atendimentos").doc(ATENDIMENTO_ID).collection("mensagens").doc("wamid.CONFLITO").set({
      id: "wamid.CONFLITO",
      atendimentoId: ATENDIMENTO_ID,
      providerMessageId: "wamid.CONFLITO",
      text: "TEXTO DIVERGENTE — nunca deveria ser sobrescrito",
      actorType: "customer",
      createdAt: 1,
    });

    const result = runScript("--execute");
    expect(result.status).toBe(2); // sinaliza que há conflito pendente de decisão humana.
    expect(result.output).toMatch(/conflitos=1/);

    const doc = await admin.firestore().collection("atendimentos").doc(ATENDIMENTO_ID).collection("mensagens").doc("wamid.CONFLITO").get();
    expect(doc.data()!.text).toBe("TEXTO DIVERGENTE — nunca deveria ser sobrescrito"); // nunca sobrescrito.
  });

  test("5. Falha parcial: um conflito em uma mensagem nunca impede a inserção das demais, não-conflitantes", async () => {
    await seedSourceMessage("wamid.OK_1", "inbound", 1000, "Mensagem ok 1");
    await seedSourceMessage("wamid.CONFLITO_2", "inbound", 2000, "Mensagem com conflito");
    await seedSourceMessage("wamid.OK_3", "outbound", 3000, "Mensagem ok 3", "ia");
    await admin.firestore().collection("atendimentos").doc(ATENDIMENTO_ID).collection("mensagens").doc("wamid.CONFLITO_2").set({ text: "divergente", createdAt: 1 });

    const result = runScript("--execute");
    expect(result.status).toBe(2);
    expect(result.output).toMatch(/inseridas=2/);
    expect(result.output).toMatch(/conflitos=1/);

    const ok1 = await admin.firestore().collection("atendimentos").doc(ATENDIMENTO_ID).collection("mensagens").doc("wamid.OK_1").get();
    const ok3 = await admin.firestore().collection("atendimentos").doc(ATENDIMENTO_ID).collection("mensagens").doc("wamid.OK_3").get();
    expect(ok1.exists).toBe(true); // as mensagens não-conflitantes foram inseridas mesmo com um conflito em outra.
    expect(ok3.exists).toBe(true);
  });

  test("6. Nunca altera modoAtendimento/resolvido/travaHumanaPermanente — só mensagens e metadados de exibição", async () => {
    await seedSourceMessage("wamid.SEGURANCA", "inbound", 1000, "Mensagem de teste");

    await runScript("--execute");

    const atd = (await admin.firestore().collection("atendimentos").doc(ATENDIMENTO_ID).get()).data()!;
    expect(atd.modoAtendimento).toBe("humano"); // intacto — valor da semente, nunca alterado.
    expect(atd.resolvido).toBe(true); // intacto.
    expect(atd.travaHumanaPermanente).toBe(false); // intacto.
  });

  test("7. Mensagens recentes (já existentes e corretas) são preservadas — nunca alteradas por uma migração de histórico antigo", async () => {
    await seedSourceMessage("wamid.ANTIGA", "inbound", 1000, "Mensagem antiga");
    const recentDoc = { id: "wamid.RECENTE", atendimentoId: ATENDIMENTO_ID, providerMessageId: "wamid.RECENTE", text: "Mensagem recente real, já projetada pelo mirror em tempo real", actorType: "valeria", createdAt: 99999999 };
    await admin.firestore().collection("atendimentos").doc(ATENDIMENTO_ID).collection("mensagens").doc("wamid.RECENTE").set(recentDoc);

    await runScript("--execute");

    const recente = await admin.firestore().collection("atendimentos").doc(ATENDIMENTO_ID).collection("mensagens").doc("wamid.RECENTE").get();
    expect(recente.data()).toMatchObject(recentDoc); // intacta, nunca tocada (não fazia parte do lote migrado).
    const antiga = await admin.firestore().collection("atendimentos").doc(ATENDIMENTO_ID).collection("mensagens").doc("wamid.ANTIGA").get();
    expect(antiga.exists).toBe(true); // a antiga foi migrada normalmente.
  });

  test("8. Vínculo divergente (atendimentoId resolvido != esperado) nunca migra — aborta fail-closed", async () => {
    await admin.firestore().collection("meta_identity_bridges").doc(BRIDGE_ID).set({ atendimentoId: "meta_outro_atendimento_qualquer" });
    await seedSourceMessage("wamid.NUNCA_MIGRA", "inbound", 1000, "Não deveria ser migrada");

    const result = runScript("--dry-run");
    expect(result.status).toBe(1);
    expect(result.output).toMatch(/ABORTADO/);
  });

  test("9. Segurança: o script nunca expõe um callable HTTPS — só roda como processo node local (admin SDK), nunca de dentro de functions.https.onCall", () => {
    const fs = require("fs") as typeof import("fs");
    const source = fs.readFileSync(SCRIPT_PATH, "utf8");
    expect(source).not.toMatch(/functions\.https\.onCall/);
    expect(source).not.toMatch(/exports\./);
    expect(source).toMatch(/admin\.initializeApp\(\{ projectId: "erp-vrmarcas-homolog" \}\)/); // projeto SEMPRE hardcoded.
  });
});
