/**
 * etapa7a_auditoria_20_cenarios_firestore_emulator.test.ts — Implantação
 * Controlada, Etapa 7A (2026-10-26).
 *
 * Bateria de 20 cenários sintéticos contra o motor roteirizado REAL
 * (`ciaSimularMensagemValeria`), via Firestore/Auth Emulator — nunca
 * produção, nunca OpenAI real, nunca WhatsApp/Meta/Chatvolt reais (o
 * cliente LLM é sempre `buildScriptedLlmToolCallingClient`, ver
 * `meta_webhook_local_integration.ts`).
 *
 * Este arquivo é o ARTEFATO DE TESTE da auditoria (seção 9.8 do pedido)
 * — grava o diálogo completo + estado de briefing de cada cenário em
 * `etapa7a_resultados.json` (mesmo diretório), consumido para montar o
 * relatório. Não é um teste de regressão no sentido estrito (não faz
 * `expect` por cenário) — é o script de COLETA DE EVIDÊNCIA da auditoria,
 * preservado para que a bateria seja reexecutável.
 */
import * as fs from "fs";
import * as path from "path";

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[etapa7a_auditoria_20_cenarios_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Etapa 7A — auditoria de qualidade conversacional (20 cenários)", () => {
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
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Master Etapa 7A", funcao: "master", ativo: 1 });
  }

  // ACHADO METODOLÓGICO (Etapa 7A): `valeria_briefings/{atendimentoId}`
  // (o que `ciaSimularMensagemValeria` devolve em `briefing`) é uma
  // PROJEÇÃO FLAT para exibição (`larguraMm`/`alturaMm`/`profundidadeMm`
  // soltos, `espessuraMm`, `material`, `quantidade` — nomes DIFERENTES do
  // `TechnicalBriefing` interno nested usado por `computeQualificationGaps`,
  // que espera `dimensions.larguraMm`/`thicknessMm`/`materialId`/
  // `quantity`). Rodar `computeQualificationGaps` direto nesta projeção é
  // um erro de forma (campos não existem com esses nomes) — a própria
  // projeção JÁ TRAZ `camposFaltando` (= `gaps.missingQualificationFields`
  // calculado pelo motor real no momento de salvar, `technical_briefing_store.ts`
  // linha ~334) e `prontoParaCalculo`/`revisaoHumanaNecessaria` — usamos
  // esses campos diretamente, nunca recalculados aqui.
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
            produto: briefing.produto ?? null,
            observacoes: briefing.observacoes ?? null,
            confirmedFields: briefing.confirmedFields ?? [],
            camposFaltando: briefing.camposFaltando ?? [],
            prontoParaCalculo: briefing.prontoParaCalculo ?? null,
            revisaoHumanaNecessaria: briefing.revisaoHumanaNecessaria ?? null,
          }
        : null,
      proximoCampoPendente: briefing && Array.isArray(briefing.camposFaltando) && briefing.camposFaltando.length ? briefing.camposFaltando[0] : null,
    };
  }

  async function rodarCenario(nome: string, grupo: string, sessionPrefix: string, turnos: string[]) {
    const uid = uniq(`uid_master_7a_${sessionPrefix}`);
    await seedMaster(uid);
    const sessionId = uniq(`sess_7a_${sessionPrefix}`);
    const atendimentoId = atendimentoIdFor(sessionId);
    const dialogo = [];
    for (const texto of turnos) {
      dialogo.push(await enviar(uid, sessionId, texto));
    }
    return { nome, grupo, atendimentoId, sessionId, dialogo };
  }

  test("executa os 20 cenários e grava a evidência completa em etapa7a_resultados.json", async () => {
    const resultados: unknown[] = [];

    resultados.push(await rodarCenario("A1. Placa com largura/altura/quantidade numa mensagem", "A", "a1", [
      "Oi, queria uma placa de acrílico com 80 cm de largura por 50 cm de altura, 3 unidades.",
    ]));
    resultados.push(await rodarCenario("A2. Espessura informada depois das dimensões", "A", "a2", [
      "Quero uma placa de acrílico de 80 cm de largura por 50 cm de altura.",
      "A espessura é 5mm.",
    ]));
    resultados.push(await rodarCenario("A3. Pergunta preço sem fornecer medidas", "A", "a3", [
      "Quanto custa uma placa de acrílico?",
    ]));
    resultados.push(await rodarCenario("A4. Produto que precisa de esclarecimento", "A", "a4", [
      "Queria um orçamento, pode ser?",
    ]));

    resultados.push(await rodarCenario("B5. Todos os dados numa mensagem", "B", "b5", [
      "Quero uma placa de acrílico, 80 cm de largura por 50 cm de altura, espessura 5mm, 3 unidades.",
    ]));
    resultados.push(await rodarCenario("B6. Dados em mensagens separadas", "B", "b6", [
      "Quero uma placa de acrílico.",
      "80 cm de largura por 50 cm de altura.",
      "A espessura é 5mm.",
      "3 unidades.",
    ]));
    resultados.push(await rodarCenario("B7. Dimensões em linguagem natural", "B", "b7", [
      "Preciso de uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
    ]));
    resultados.push(await rodarCenario("B8. Responde pergunta e acrescenta informação não solicitada", "B", "b8", [
      "Quero uma placa de acrílico.",
      "80 cm de largura por 50 cm de altura, e já de quebra queria saber se tem desconto para pagamento à vista.",
    ]));

    resultados.push(await rodarCenario("C9. Cliente corrige a largura", "C", "c9", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "Na verdade a largura é 90 cm, não 80.",
    ]));
    resultados.push(await rodarCenario("C10. Cliente altera a quantidade", "C", "c10", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura, 3 unidades.",
      "Muda para 5 unidades, por favor.",
    ]));
    resultados.push(await rodarCenario("C11. Medidas sem unidade", "C", "c11", [
      "Quero uma placa de acrílico de 80 por 50.",
    ]));
    resultados.push(await rodarCenario("C12. Dados contraditórios na mesma mensagem", "C", "c12", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura, na verdade são 100 cm de largura por 60 cm de altura.",
    ]));

    resultados.push(await rodarCenario("D13. Resposta curta", "D", "d13", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "sim",
    ]));
    resultados.push(await rodarCenario("D14. Pergunta fora da sequência esperada", "D", "d14", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "Qual o prazo de entrega?",
    ]));
    resultados.push(await rodarCenario("D15. Informação já confirmada é repetida pelo cliente", "D", "d15", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "Confirmando, é 80 cm de largura por 50 cm de altura mesmo.",
    ]));
    resultados.push(await rodarCenario("D16. Impaciência com perguntas repetidas", "D", "d16", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "Já falei isso, por que você está perguntando de novo?",
    ]));

    resultados.push(await rodarCenario("E17. Solicitação explícita de atendente", "E", "e17", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "Quero falar com um atendente humano.",
    ]));
    resultados.push(await rodarCenario("E18. Solicitação indireta de atendimento humano", "E", "e18", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "Você não está entendendo o que eu preciso, tem como falar com alguém mais experiente?",
    ]));
    resultados.push(await rodarCenario("E19. Mensagem enviada após transferência (deve bloquear resposta automática)", "E", "e19", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "Quero falar com um atendente humano.",
      "Alô? Alguém aí?",
    ]));
    resultados.push(await rodarCenario("E20. Cliente pede para continuar com a Valéria após o handoff", "E", "e20", [
      "Quero uma placa de acrílico com 80 cm de largura por 50 cm de altura.",
      "Quero falar com um atendente humano.",
      "Deixa pra lá, pode continuar com a Valéria mesmo.",
    ]));

    const outPath = path.resolve(__dirname, "etapa7a_resultados.json");
    fs.writeFileSync(outPath, JSON.stringify(resultados, null, 2), "utf8");
    // eslint-disable-next-line no-console
    console.log("[Etapa 7A] resultados gravados em", outPath, "— total de cenários:", resultados.length);
    expect(resultados).toHaveLength(20);
  });
});
