/** Retenção automática — executor no Firestore Emulator com dados SINTÉTICOS (nenhum dado real). */
import * as admin from "firebase-admin";
import { executarRetencao, SOLICITACOES_COL } from "../inteligencia/retencao_executor";
import { POLITICA_PROPOSTA } from "../inteligencia/retencao_historico_core";

const EMU = !!process.env.FIRESTORE_EMULATOR_HOST;
jest.setTimeout(60000);
const D = 86400e3, AGORA = Date.parse("2026-12-10T12:00:00Z");
(EMU ? describe : describe.skip)("executor de retenção (emulador)", () => {
  let db: admin.firestore.Firestore;
  const atd = async (id: string, o: Record<string, unknown>, msgs = 3) => {
    await db.collection("atendimentos").doc(id).set({ channel: "site", nome: "Visitante Sintético", ...o });
    for (let i = 0; i < msgs; i++) await db.collection("atendimentos").doc(id).collection("mensagens").doc(`m${i}`).set({ text: "sintético", createdAt: AGORA - 300 * D });
    await db.collection("valeria_web_events").add({ atendimentoId: id, type: "card_click", createdAt: (o.updatedAt as number) ?? AGORA });
    await db.collection("valeria_web_turn_traces").add({ atendimentoId: id, createdAt: (o.updatedAt as number) ?? AGORA, costUsd: 0.001 });
  };
  beforeAll(() => { if (!admin.apps.length) admin.initializeApp({ projectId: "demo-erp-homolog" }); db = admin.firestore(); });
  beforeEach(async () => {
    for (const c of ["atendimentos", "valeria_web_events", "valeria_web_turn_traces", SOLICITACOES_COL, "valeria_retencao_execucoes"]) for (const d of (await db.collection(c).listDocuments())) { for (const s of await d.listCollections()) for (const x of await s.listDocuments()) await x.delete(); await d.delete(); }
    await atd("velha", { updatedAt: AGORA - 200 * D, status: "resolvido" });                       // vence (180 d)
    await atd("recente", { updatedAt: AGORA - 10 * D, status: "resolvido" });                      // fica
    await atd("humano", { updatedAt: AGORA - 200 * D, status: "aguardando_humano" });              // exceção
    await atd("juridico", { updatedAt: AGORA - 400 * D, status: "resolvido", retencaoExcecao: { motivo: "disputa judicial em andamento", ate: AGORA + 30 * D } }); // exceção
    await atd("teste", { updatedAt: AGORA - 9 * D, status: "resolvido", isTeste: true });          // teste vence (7 d)
    await atd("pedida", { updatedAt: AGORA - 1 * D, status: "aberto" });                           // solicitação do titular
    await db.collection(SOLICITACOES_COL).add({ atendimentoId: "pedida", status: "pendente", solicitadoEm: AGORA - D });
    await db.collection("valeria_web_turn_traces").add({ atendimentoId: "recente", createdAt: AGORA - 120 * D }); // rastro > 90 d
    await db.collection("valeria_web_events").add({ atendimentoId: "recente", createdAt: AGORA - 400 * D });     // evento > 365 d
  });

  test("simulação (padrão) só conta — nada é apagado", async () => {
    const r = await executarRetencao({ agora: AGORA, politica: POLITICA_PROPOSTA });
    expect(r).toMatchObject({ dryRun: true, solicitacoes: 1, conversasReais: 1, conversasTeste: 1 });
    expect((await db.collection("atendimentos").doc("velha").collection("mensagens").get()).size).toBe(3);
  });

  test("execução: apaga mensagens (subcoleção), eventos e rastros das vencidas; mantém exceções e recentes; registro sem ids", async () => {
    const r = await executarRetencao({ agora: AGORA, politica: POLITICA_PROPOSTA, dryRun: false });
    expect(r.excecoes.map((e) => e.motivo).sort()).toEqual(["atendimento humano em andamento", "excecao: disputa judicial em andamento"]);
    for (const id of ["velha", "teste", "pedida"]) {
      expect((await db.collection("atendimentos").doc(id).collection("mensagens").get()).size).toBe(0);
      const a = (await db.collection("atendimentos").doc(id).get()).data()!;
      expect(a.nome).toMatch(/dados excluídos/); expect(a.webContext).toBeUndefined();
      expect((await db.collection("valeria_web_events").where("atendimentoId", "==", id).get()).size).toBe(0);
    }
    for (const id of ["recente", "humano", "juridico"]) expect((await db.collection("atendimentos").doc(id).collection("mensagens").get()).size).toBe(3);
    // rastros > 90 d e eventos > 365 d saem pela idade — exceto os das conversas em exceção (humano e jurídico)
    const rastrosVelhos = (await db.collection("valeria_web_turn_traces").where("createdAt", "<", AGORA - 90 * D).get()).docs.map((d) => d.get("atendimentoId")).sort();
    expect(rastrosVelhos).toEqual(["humano", "juridico"]);
    expect((await db.collection("valeria_web_events").where("createdAt", "<", AGORA - 365 * D).get()).docs.map((d) => d.get("atendimentoId"))).toEqual(["juridico"]);
    expect((await db.collection(SOLICITACOES_COL).where("status", "==", "concluida").get()).size).toBe(1);
    const exec = (await db.collection("valeria_retencao_execucoes").get()).docs[0].data();
    expect(JSON.stringify(exec)).not.toMatch(/velha|pedida|teste"|recente/);
  });
});
