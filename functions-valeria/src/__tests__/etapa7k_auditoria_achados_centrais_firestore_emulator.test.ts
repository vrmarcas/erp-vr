/**
 * etapa7k_auditoria_achados_centrais_firestore_emulator.test.ts —
 * Implantação Controlada, Etapa 7K (2026-10-26).
 *
 * Reproduz, no Firestore Emulator, com sessões NOVAS (os IDs de sessão
 * reais da Central — sess_1793041828203_74witu / sess_1793042019680_astxhn
 * / sess_1793042055942_0oc56o — não existem neste ambiente), as MESMAS
 * mensagens de cliente dos 3 achados reais relatados pelo usuário após a
 * publicação da v8, usando o motor roteirizado real
 * (`ciaSimularMensagemValeria`). Prova que o comportamento mudou (ou,
 * para o Achado 2, documenta a regra observada). Nunca produção, nunca
 * LLM real.
 */
import * as fs from "fs";
import * as path from "path";

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[etapa7k_auditoria_achados_centrais_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Etapa 7K — achados reais da Central (v8) reproduzidos com sessões novas", () => {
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
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Master Etapa 7K", funcao: "master", ativo: 1 });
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
            camposFaltando: briefing.camposFaltando ?? [],
            prontoParaCalculo: briefing.prontoParaCalculo ?? null,
          }
        : null,
    };
  }

  async function rodarCenario(nome: string, sessionPrefix: string, turnos: string[]) {
    const uid = uniq(`uid_master_7k_${sessionPrefix}`);
    await seedMaster(uid);
    const sessionId = uniq(`sess_7k_${sessionPrefix}`);
    const atendimentoId = atendimentoIdFor(sessionId);
    const dialogo = [];
    for (const texto of turnos) dialogo.push(await enviar(uid, sessionId, texto));
    return { nome, atendimentoId, sessionId, dialogo };
  }

  test("Achado 1 — 'placa 80 cm por 50 cm, 3mm' agora persiste largura/altura/espessura (antes: largura/altura null)", async () => {
    const r = await rodarCenario("Achado 1 — medidas com 'por' sem rótulos", "achado1", [
      "Quero fazer uma placa de acrílico de 80 cm por 50 cm, com 3 mm de espessura.",
    ]);
    const b = r.dialogo[0].briefing!;
    expect(b.categoriaComercial).toBe("placa");
    expect(b.larguraMm).toBe(800);
    expect(b.alturaMm).toBe(500);
    expect(b.espessuraMm).toBe(3);
    // DEPOIS: a resposta nunca mais pede largura/altura (já estão confirmadas) — ANTES pedia "Pode me passar a largura e a altura (em cm)?" mesmo já tendo as duas medidas no texto.
    expect(r.dialogo[0].valeriaRespondeu).not.toMatch(/largura e a altura/i);
  });

  test("Achado 2 — troca de categoria + 'Quero uma caixa de acrílico.' (documentação da regra: quantity=1 vem de 'uma' como numeral, não é herança indevida)", async () => {
    const r = await rodarCenario("Achado 2 — quantidade após troca de categoria", "achado2", [
      "Quero 5 placas de acrílico de 80 por 50 cm.",
      "Na verdade, mudei de ideia. Quero uma caixa de acrílico.",
    ]);
    // Nota da auditoria: "80 por 50 cm" (formato #3, sem unidade no primeiro
    // número) é DELIBERADAMENTE não reconhecido (ver relatório, item 5) — já
    // era assim ANTES desta rodada também (nenhum padrão pré-7K batia com
    // essa frase). Por isso `larguraMm/alturaMm` já nascem null aqui, e
    // "nunca herdado após a troca" é verdade de forma trivial — a garantia
    // REAL contra herança indevida (Etapa 7E/7F) já está coberta por outros
    // testes desta bateria (ex.: "proteção de orçamento (7H/7I)" abaixo, que
    // usa um formato de dimensão reconhecido no turno inicial).
    const final = r.dialogo[1].briefing!;
    expect(final.categoriaComercial).toBe("caixa");
    expect(final.larguraMm).toBeNull();
    expect(final.alturaMm).toBeNull();
    // REGRA DOCUMENTADA (não é bug): "uma caixa" é reconhecido como quantity=1 pelo
    // mesmo mecanismo que reconhece "três caixas" — o extrator roteirizado não
    // distingue "uma" artigo indefinido de "uma" numeral (ambiguidade real da
    // língua portuguesa, ver relatório Etapa 7K). quantity=5 (da placa anterior)
    // NUNCA é herdado — exatamente a garantia da Etapa 7F, preservada aqui.
    expect(final.quantidade).toBe(1);
  });

  test("Achado 3 — 'Troque por outra placa... Ainda não sei as medidas nem a quantidade.' agora pede só a pergunta específica, sem abertura genérica redundante", async () => {
    const r = await rodarCenario("Achado 3 — troca mesma categoria, resposta sem redundância", "achado3", [
      "Quero 5 placas de acrílico de 80 por 50 cm.",
      "Troque por outra placa, de um modelo diferente. Ainda não sei as medidas nem a quantidade.",
    ]);
    const final = r.dialogo[1].briefing!;
    expect(final.categoriaComercial).toBe("placa");
    expect(final.larguraMm).toBeNull();
    expect(final.alturaMm).toBeNull();
    expect(final.quantidade).toBeNull();
    const resposta = r.dialogo[1].valeriaRespondeu ?? "";
    // DEPOIS: nunca mais a abertura genérica "Certo, pode me dar mais detalhes?" seguida da pergunta específica — só a pergunta.
    expect(resposta).not.toMatch(/Certo, pode me dar mais detalhes\?/i);
    // Rodada "correção comercial mínima pós-2º teste real" (2026-12-04) —
    // a troca de categoria zera TODOS os campos de placa (inclusive
    // modeloReferencia, nunca herdado entre categorias diferentes — ver
    // Achado 2 acima), e o cliente só disse "de um modelo diferente" (sem
    // descrever qual), nunca uma medida. 1ª pergunta real da placa nova
    // passou a ser modelo/referência, nunca mais presume medida/parede
    // de cara — exatamente o achado do 2º teste supervisionado.
    expect(resposta).toMatch(/modelo ou referência/i);
  });

  test("campos persistidos — quantidade reconhecida em formato novo ('800 mm por 500 mm') não se perde entre turnos", async () => {
    const r = await rodarCenario("Persistência — dimensão em mm + quantidade em turno seguinte", "persist1", [
      "Quero uma placa de acrílico, 800 mm por 500 mm.",
      "São 4 unidades.",
    ]);
    const final = r.dialogo[1].briefing!;
    expect(final.larguraMm).toBe(800);
    expect(final.alturaMm).toBe(500);
    expect(final.quantidade).toBe(4);
  });

  test("próxima pergunta — depois de largura/altura/espessura num formato novo, a próxima pergunta é sobre o campo real ainda pendente (nunca repete medida)", async () => {
    const r = await rodarCenario("Próxima pergunta após formato novo", "nextq1", [
      "Quero uma placa de acrílico de 0,8 m por 0,5 m, espessura 3 mm.",
    ]);
    const resposta = r.dialogo[0].valeriaRespondeu ?? "";
    expect(resposta).not.toMatch(/largura e a altura/i); // já informadas — nunca repetida
  });

  test("ausência de pergunta sobre campo já confirmado — reconfirmar a mesma medida não dispara nova pergunta sobre ela", async () => {
    const r = await rodarCenario("Reconfirmação não repete pergunta", "noq1", [
      "Quero uma placa de acrílico de 80 cm por 50 cm.",
      "Confirmando, é 80 cm por 50 cm mesmo.",
    ]);
    expect(r.dialogo[1].valeriaRespondeu ?? "").not.toMatch(/largura e a altura/i);
  });

  test("handoff — pedido explícito de humano continua funcionando com os novos formatos de dimensão na mesma mensagem", async () => {
    const r = await rodarCenario("Handoff + dimensão em formato novo", "handoff1", [
      "Quero uma placa de 80 cm por 50 cm, mas antes quero falar com um atendente humano.",
    ]);
    expect(r.dialogo[0].handoffHumanoSimulado).toMatchObject({ aplicado: true });
    // Dado técnico preservado mesmo com handoff na mesma mensagem (garantia da Etapa 7B).
    expect(r.dialogo[0].briefing?.larguraMm).toBe(800);
    expect(r.dialogo[0].briefing?.alturaMm).toBe(500);
  });

  test("proteção de orçamento (7H/7I) — troca de categoria com formato de dimensão novo não deixa quantidade antiga vazar para a categoria nova", async () => {
    const r = await rodarCenario("Proteção 7H/7I com formato novo", "guard1", [
      "Quero 10 placas de acrílico de 800 mm por 500 mm.",
      "Troque para caixa, por favor.",
    ]);
    const final = r.dialogo[1].briefing!;
    expect(final.categoriaComercial).toBe("caixa");
    expect(final.quantidade).toBeNull(); // nunca herda o 10 da placa anterior
    expect(final.larguraMm).toBeNull();
    expect(final.alturaMm).toBeNull();
  });

  test("grava evidência completa em etapa7k_resultados.json", async () => {
    const resultados: unknown[] = [];
    resultados.push(await rodarCenario("Achado 1 (evidência)", "ev_a1", ["Quero fazer uma placa de acrílico de 80 cm por 50 cm, com 3 mm de espessura."]));
    resultados.push(await rodarCenario("Achado 2 (evidência)", "ev_a2", [
      "Quero 5 placas de acrílico de 80 por 50 cm.",
      "Na verdade, mudei de ideia. Quero uma caixa de acrílico.",
    ]));
    resultados.push(await rodarCenario("Achado 3 (evidência)", "ev_a3", [
      "Quero 5 placas de acrílico de 80 por 50 cm.",
      "Troque por outra placa, de um modelo diferente. Ainda não sei as medidas nem a quantidade.",
    ]));
    const outPath = path.resolve(__dirname, "etapa7k_resultados.json");
    fs.writeFileSync(outPath, JSON.stringify(resultados, null, 2), "utf8");
    // eslint-disable-next-line no-console
    console.log("[Etapa 7K] resultados gravados em", outPath);
    expect(resultados).toHaveLength(3);
  });
});
