/**
 * etapa7d_auditoria_15_cenarios_firestore_emulator.test.ts — Implantação
 * Controlada, Etapa 7D (2026-10-26).
 *
 * Bateria de 15 cenários sintéticos contra o motor roteirizado real
 * (`ciaSimularMensagemValeria`) após a correção que faz o cliente
 * roteirizado (`buildScriptedLlmToolCallingClient`) ler `nextAction` do
 * resultado real de `atualizar_qualificacao` em vez de só ecoar a
 * mensagem atual ou usar frases fixas. Artefato de evidência (grava
 * `etapa7d_resultados.json`), nunca produção, nunca LLM real.
 */
import * as fs from "fs";
import * as path from "path";

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[etapa7d_auditoria_15_cenarios_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Etapa 7D — auditoria de repetição de pergunta / aproveitamento de contexto (15 cenários)", () => {
  jest.setTimeout(120000);
  let admin: typeof import("firebase-admin");
  let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<any> };
  let atendimentoIdForMeta: (org: string, phone: string, from: string) => string;
  let VALERIA_META_ORGANIZATION_ID: string;

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    ciaSimularMensagemValeria = require("../cia_local_simulation").ciaSimularMensagemValeria;
    atendimentoIdForMeta = require("../meta_identity_bridge").atendimentoIdForMeta;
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
  function atendimentoIdFor(sessionId: string): string {
    return atendimentoIdForMeta(VALERIA_META_ORGANIZATION_ID, "cia_simulacao_local_3_7k", `cia_sim_${sessionId}`);
  }
  async function seedMaster(uid: string): Promise<void> {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Master Etapa 7D", funcao: "master", ativo: 1 });
  }

  async function enviar(uid: string, sessionId: string, texto: string) {
    const r = await ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto }, callerFor(uid, "master"));
    const briefing = r.briefing || null;
    return {
      clienteDisse: texto,
      valeriaRespondeu: r.respostaValeria ? r.respostaValeria.text : null,
      outcome: r.outcome,
      modoAtendimento: r.modoAtendimento,
      handoffHumanoSimulado: r.handoffHumanoSimulado,
      briefing: briefing
        ? {
            categoriaComercial: briefing.categoriaComercial ?? null,
            larguraMm: briefing.larguraMm ?? null,
            alturaMm: briefing.alturaMm ?? null,
            profundidadeMm: briefing.profundidadeMm ?? null,
            espessuraMm: briefing.espessuraMm ?? null,
            quantidade: briefing.quantidade ?? null,
            material: briefing.material ?? null,
            temTampa: briefing.temTampa ?? null,
            confirmedFields: briefing.confirmedFields ?? [],
            camposFaltando: briefing.camposFaltando ?? [],
            prontoParaCalculo: briefing.prontoParaCalculo ?? null,
          }
        : null,
      proximoCampoPendente: briefing && Array.isArray(briefing.camposFaltando) && briefing.camposFaltando.length ? briefing.camposFaltando[0] : null,
    };
  }

  async function rodarCenario(nome: string, sessionPrefix: string, turnos: string[]) {
    const uid = uniq(`uid_master_7d_${sessionPrefix}`);
    await seedMaster(uid);
    const sessionId = uniq(`sess_7d_${sessionPrefix}`);
    const atendimentoId = atendimentoIdFor(sessionId);
    const dialogo = [];
    for (const texto of turnos) dialogo.push(await enviar(uid, sessionId, texto));
    return { nome, atendimentoId, sessionId, dialogo };
  }

  test("executa os 15 cenários e grava a evidência completa em etapa7d_resultados.json", async () => {
    const resultados: unknown[] = [];

    resultados.push(await rodarCenario("1. Produto informado, sem dimensões", "c1", [
      "Quero uma placa de acrílico.",
    ]));
    resultados.push(await rodarCenario("2. Produto e dimensões informados juntos", "c2", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
    ]));
    resultados.push(await rodarCenario("3. Produto, dimensões, espessura e quantidade juntos", "c3", [
      "Quero uma placa de acrílico, 80 cm de largura por 50 cm de altura, espessura 5mm, 3 unidades.",
    ]));
    resultados.push(await rodarCenario("4. Dimensões em mensagens separadas", "c4", [
      "Quero uma placa de acrílico.",
      "80 cm de largura por 50 cm de altura.",
    ]));
    resultados.push(await rodarCenario("5. Informação já confirmada repetida pelo cliente", "c5", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "Confirmando, é 80 cm de largura por 50 cm de altura mesmo.",
    ]));
    resultados.push(await rodarCenario("6. Correção explícita de informação anterior", "c6", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "Na verdade são 90 cm de largura por 50 cm de altura.",
    ]));
    resultados.push(await rodarCenario("7. Cliente pergunta preço antes de completar dados", "c7", [
      "Quanto custa uma placa de acrílico?",
    ]));
    resultados.push(await rodarCenario("8. Cliente pergunta desconto", "c8", [
      "Vocês dão desconto?",
    ]));
    resultados.push(await rodarCenario("9. Informação fora da ordem esperada (espessura antes das dimensões)", "c9", [
      "Quero uma placa de acrílico, a espessura é 5mm.",
    ]));
    resultados.push(await rodarCenario("10. Cliente não sabe responder (espessura)", "c10", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "Não sei qual espessura é a certa, pode me ajudar?",
    ]));
    resultados.push(await rodarCenario("11. Cliente muda de produto no meio da conversa", "c11", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "Na verdade, prefiro uma caixa de papelão, 30 cm de largura por 20 cm de altura.",
    ]));
    resultados.push(await rodarCenario("12. Handoff humano", "c12", [
      "Quero falar com um atendente humano.",
    ]));
    resultados.push(await rodarCenario("13. Mensagem após handoff (bloqueio deve se manter)", "c13", [
      "Quero falar com um atendente humano.",
      "Alô? Alguém aí?",
    ]));
    resultados.push(await rodarCenario("14. Conversa tentando preencher todos os campos (chegar a prontoParaCalculo)", "c14", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura, espessura 5mm, material acrílico, 3 unidades.",
      "É para uso comercial, uma placa de sinalização.",
    ]));
    resultados.push(await rodarCenario("15. Mensagem ambígua que exige esclarecimento", "c15", [
      "Queria um orçamento, pode ser?",
    ]));

    const outPath = path.resolve(__dirname, "etapa7d_resultados.json");
    fs.writeFileSync(outPath, JSON.stringify(resultados, null, 2), "utf8");
    // eslint-disable-next-line no-console
    console.log("[Etapa 7D] resultados gravados em", outPath, "— total de cenários:", resultados.length);
    expect(resultados).toHaveLength(15);
  });
});
