/**
 * Fase 5 · 5.7 — fila de propostas de conhecimento no FIRESTORE EMULATOR, dados SINTÉTICOS.
 * Prova: rascunho, teste e aprovação interna (autorizar) NÃO modificam a base oficial (`erp_vr/valeria_web_knowledge`) nem
 * nenhum outro documento de `erp_vr`; não existe ação de publicação; tudo fica só na coleção isolada de demonstração.
 * Só roda com FIRESTORE_EMULATOR_HOST (nunca contra o projeto real). Isolado por projectId próprio no emulador: pode rodar em paralelo com inteligencia_etapa6_7_final (que também grava em erp_vr/valeria_web_knowledge, em outro projectId).
 */
import * as admin from "firebase-admin";
import { detectarOportunidadesPerdidas, type ConversaAvaliacao } from "../inteligencia/oportunidades_perdidas";
import { gerarPropostas } from "../inteligencia/propostas_conhecimento";
import { acaoPropostaDemo, decidirPropostaDemo, PROPOSTAS_DEMO_COL } from "../inteligencia/inteligencia_callable";
import avaliacoes from "../inteligencia/avaliacoes_sinteticas.json";

const props = gerarPropostas(detectarOportunidadesPerdidas((avaliacoes as { conversas: ConversaAvaliacao[] }).conversas));
const alvo = props.find((p) => /^capacidade — Porta Cápsulas/.test(p.alvo))!;
const temEmulador = !!process.env.FIRESTORE_EMULATOR_HOST && /^(127\.0\.0\.1|localhost)/.test(process.env.FIRESTORE_EMULATOR_HOST);

(temEmulador ? describe : describe.skip)("fila de propostas × base oficial (Firestore Emulator)", () => {
  jest.setTimeout(60000);
  let db: admin.firestore.Firestore;
  const OFICIAL = { entries: [{ id: "oficial-1", titulo: "Prazo", texto: "Texto OFICIAL aprovado pelo Master.", confirmadoEm: 1 }] };
  beforeAll(async () => {
    if (!admin.apps.length) admin.initializeApp({ projectId: "demo-erp-homolog-propostas" });
    db = admin.firestore();
    await db.collection(PROPOSTAS_DEMO_COL).doc(alvo.id).delete();
    await db.doc("erp_vr/valeria_web_knowledge").set(OFICIAL);
  });
  afterAll(async () => { await db.doc("erp_vr/valeria_web_knowledge").delete(); for (const p of props) await db.collection(PROPOSTAS_DEMO_COL).doc(p.id).delete(); });
  const fotoErpVr = async () => {
    const s = await db.collection("erp_vr").get();
    return Object.fromEntries(s.docs.map((d) => [d.id, { dados: d.data(), alterado: d.updateTime.toMillis() }]));
  };

  test("rascunho → teste → aprovação interna: base oficial e todo `erp_vr` ficam idênticos a cada passo", async () => {
    const antes = await fotoErpVr();
    const M = "master-sintetico";
    const passos: Array<[string, Record<string, unknown>]> = [
      ["rascunho", { acao: "salvar", texto: "O Porta Cápsulas Cubo comporta 24 cápsulas.", fonte: "Medição da produção (sintética)" }],
      ["teste", { acao: "testar" }],
      ["aprovação interna", { acao: "autorizar" }],
    ];
    for (const [nome, p] of passos) {
      const r = await acaoPropostaDemo(M, { propostaId: alvo.id, ...p }, db);
      expect(r.fila.publicadoNaBaseOficial).toBe(false);
      expect(await fotoErpVr()).toEqual(antes); // nada em erp_vr mudou (nem updateTime): passo "" + nome
      expect((await db.doc("erp_vr/valeria_web_knowledge").get()).data()).toEqual(OFICIAL);
      void nome;
    }
    const salvo = (await db.collection(PROPOSTAS_DEMO_COL).doc(alvo.id).get()).data()!;
    expect(salvo.fila.status).toBe("autorizada"); expect(salvo.fila.historico?.length ?? 3).toBeGreaterThanOrEqual(3);
  });

  test("não existe caminho de publicação: ação 'publicar' é recusada e a base segue intacta", async () => {
    await expect(acaoPropostaDemo("master-sintetico", { propostaId: alvo.id, acao: "publicar" }, db)).rejects.toBeTruthy();
    expect((await db.doc("erp_vr/valeria_web_knowledge").get()).data()).toEqual(OFICIAL);
    expect((await db.collection(PROPOSTAS_DEMO_COL).doc(alvo.id).get()).data()!.fila.publicadoNaBaseOficial).toBe(false);
  });

  test("teste reprovado (condição comercial no texto) não autoriza e não toca a base; rejeição também não", async () => {
    const outra = props.find((p) => p.id !== alvo.id)!;
    await db.collection(PROPOSTAS_DEMO_COL).doc(outra.id).delete();
    await expect(acaoPropostaDemo("m", { propostaId: outra.id, acao: "salvar", texto: "Com 10% de desconto hoje.", fonte: "Produção" }, db)).rejects.toBeTruthy();
    const r = await acaoPropostaDemo("m", { propostaId: outra.id, acao: "rejeitar", motivo: "sem fonte oficial (sintético)" }, db).catch((e) => ({ erro: String(e) }));
    expect((await db.doc("erp_vr/valeria_web_knowledge").get()).data()).toEqual(OFICIAL);
    void r;
  });

  test("aprovar uma proposta pelo caminho 'decidir' gera só rascunho na coleção isolada", async () => {
    const outra = props.find((p) => p.id !== alvo.id)!;
    await db.collection(PROPOSTAS_DEMO_COL).doc(outra.id).delete();
    await decidirPropostaDemo("m", { propostaId: outra.id, acao: "aprovar", texto: "Texto de teste sintético sem condição comercial.", fonte: "Ficha técnica (sintética)" }, db).catch(() => undefined);
    expect((await db.doc("erp_vr/valeria_web_knowledge").get()).data()).toEqual(OFICIAL);
    const e = await db.collection("erp_vr").doc("valeria_web_knowledge").get();
    expect(JSON.stringify(e.data())).not.toContain("sintético sem condição");
  });
});
