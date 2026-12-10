/** Configuração administrativa dos modelos (2026-12-10): validação no backend + fluxo no Firestore Emulator. */
import * as admin from "firebase-admin";
import { consultarModelos, salvarModelos, validateModelAdmin, HISTORY_COL } from "../web_channel/model_admin_callable";

const ok = { model: "gpt-6-luna", modelosHomologados: ["gpt-6-luna"], effort: "none", dailyBudgetBrl: 5, escalonamento: { habilitado: false, modeloComplementar: "gpt-6.1-terra", criterios: ["comparacao_complexa"] }, motivo: "ajuste de teste" };
const err = (o: unknown) => { try { validateModelAdmin(o); return null; } catch (e) { return (e as Error).message; } };

describe("validação no backend", () => {
  test("configuração válida (Luna principal, Terra como complementar registrado)", () => expect(validateModelAdmin(ok).patch).toMatchObject({ model: "gpt-6-luna", dailyBudgetBrl: 5, escalonamento: { habilitado: false, modeloComplementar: "gpt-6.1-terra" } }));
  test("Terra nunca vira ativo pela tela (trava de código)", () => expect(err({ ...ok, model: "gpt-6.1-terra", modelosHomologados: ["gpt-6-luna", "gpt-6.1-terra"] })).toMatch(/bloqueado/));
  test("modelo fora do registro/sem preço é recusado", () => expect(err({ ...ok, modelosHomologados: ["gpt-6-luna", "gpt-4o-mini"] })).toMatch(/não é suportado/));
  test("ativo precisa estar homologado", () => expect(err({ ...ok, model: "gpt-6-luna", modelosHomologados: [] })).toMatch(/homologado/));
  test("Luna com ferramentas só aceita raciocínio 'none'", () => expect(err({ ...ok, effort: "low" })).toMatch(/não é suportado/));
  test("orçamento acima de R$ 5 é recusado", () => expect(err({ ...ok, dailyBudgetBrl: 6 })).toMatch(/R\$ 5/));
  test("escalonamento não pode ser habilitado (motor ainda não escala)", () => expect(err({ ...ok, escalonamento: { ...ok.escalonamento, habilitado: true } })).toMatch(/não está implementado/));
  test("motivo obrigatório", () => expect(err({ ...ok, motivo: "" })).toMatch(/motivo/));
});

const EMU = !!process.env.FIRESTORE_EMULATOR_HOST;
(EMU ? describe : describe.skip)("fluxo no Firestore Emulator", () => {
  let db: admin.firestore.Firestore;
  beforeAll(() => { if (!admin.apps.length) admin.initializeApp({ projectId: "demo-erp-homolog" }); db = admin.firestore(); });
  test("salvar grava config + histórico com antes/depois; consultar devolve uso por modelo sem testes", async () => {
    for (const d of (await db.collection(HISTORY_COL).get()).docs) await d.ref.delete();
    await db.doc("erp_vr/valeria_web_config").set({ enabled: true, model: "gpt-6-luna", dailyBudgetBrl: 5, perf: { preSearch: true, leanTools: true, effortFirst: "none", effortAfterTools: "none" } });
    await db.collection("erp_vr_usuarios").doc("m1").set({ nome: "Master Teste", funcao: "master", ativo: 1 });
    await db.collection("atendimentos").doc("teste1").set({ channel: "site", isTeste: true });
    const now = Date.now();
    await db.collection("valeria_web_turn_traces").add({ atendimentoId: "real1", createdAt: now, modelUsed: "gpt-6-luna", costUsd: 0.0005, durationMs: 4000, stopReason: "FINAL_TEXT" });
    await db.collection("valeria_web_turn_traces").add({ atendimentoId: "teste1", createdAt: now, modelUsed: "gpt-6-luna", costUsd: 9, durationMs: 1, stopReason: "FINAL_TEXT" });
    await salvarModelos("m1", { ...ok, dailyBudgetBrl: 4 });
    const cfg = (await db.doc("erp_vr/valeria_web_config").get()).data()!;
    expect(cfg.dailyBudgetBrl).toBe(4); expect(cfg.perf.preSearch).toBe(true); // perf existente preservado
    const r = await consultarModelos(db, now + 1000);
    expect(r.historico[0]).toMatchObject({ por: "Master Teste", motivo: "ajuste de teste", antes: { dailyBudgetBrl: 5 }, depois: { dailyBudgetBrl: 4 } });
    expect(r.uso7d).toEqual([expect.objectContaining({ modelo: "gpt-6-luna", respostas: 1, custoUsd: 0.0005 })]);
    expect(r.registro.find((m: { id: string }) => m.id === "gpt-6.1-terra")).toMatchObject({ ativacaoBloqueada: true, api: "responses" });
  });
});
