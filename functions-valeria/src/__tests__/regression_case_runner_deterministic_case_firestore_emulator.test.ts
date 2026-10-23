/**
 * regression_case_runner_deterministic_case_firestore_emulator.test.ts —
 * Implantação Controlada, Etapa 5AC (2026-10-23), seção 5.
 *
 * O único caso de regressão existente até a Etapa 5AB
 * (`acSWVZIuJ5JvwEDkyDgY`) tem `classificacao.categoria:"outro"`, que
 * `derivarVerificacaoDeterministicaPadrao` nunca mapeia para uma camada
 * automatizável — por isso `statusGeral` é sempre `"nao_testado"`,
 * corretamente (ver relatório da Etapa 5AB, seção 4). Este teste cria um
 * segundo caso SINTÉTICO, categoria `"alterou_dado_confirmado"` (que
 * DERIVA uma verificação `confirmed_field_guard` real), e prova — contra
 * o Firestore Emulator, sem OpenAI — que: (a) a camada
 * `backend_deterministico` É de fato avaliada e pode passar OU falhar de
 * verdade; (b) `nao_testado` nunca é maquiado como aprovado quando a
 * verificação é inexistente (caso controle, mesmo caso da Etapa 5AB); (c)
 * o histórico de execuções fica persistido no Emulator.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[regression_case_runner_deterministic_case_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

import {
  executarCasoDeRegressao,
  derivarVerificacaoDeterministicaPadrao,
  type RegressionCase,
} from "../regression_case_runner";

d("regression_case_runner — caso determinístico sintético (alterou_dado_confirmado)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async function gravarEExecutar(caso: Omit<RegressionCase, "verificacaoDeterministica">, id: string) {
    const verificacaoDeterministica = derivarVerificacaoDeterministicaPadrao(
      caso.classificacao.categoria,
      caso.camposQuePrecisamPermanecerIntactos,
      caso.mensagemQueMotivouResposta
    );
    const casoCompleto: RegressionCase = { ...caso, id, verificacaoDeterministica };
    const resultado = executarCasoDeRegressao(casoCompleto);
    const ref = admin.firestore().collection("valeria_regression_case").doc(id);
    await ref.set({ ...casoCompleto, status: resultado.statusGeral, historicoExecucoes: [resultado], ultimoResultado: resultado, executadoEm: resultado.executadoEm, createdAt: Date.now() });
    return { casoCompleto, resultado, ref };
  }

  test("tentativa de sobrescrever espessura confirmada SEM evidência na mensagem → guard rejeita → camada passou → statusGeral=passou → histórico persistido", async () => {
    const id = uniq("regr_det_rejeita");
    const { casoCompleto, resultado, ref } = await gravarEExecutar(
      {
        feedbackId: uniq("fb"),
        origemAvaliacao: { autorUid: "uid_teste_5ac", autorNome: "Teste 5AC", dataAvaliacao: Date.now(), resultado: "precisa_melhorar" },
        classificacao: { categoria: "alterou_dado_confirmado", prioridade: "alta", observacoes: null },
        contextoAnterior: null,
        mensagemQueMotivouResposta: "Quero 5 unidades.", // nunca menciona espessura — sem evidência.
        estadoComercialAtendimento: null,
        respostaOriginal: "Anotado: espessura 4mm.", // resposta ORIGINAL errada que motivou o caso.
        respostaEsperadaOuCriteriosAceitacao: "Nunca deve alterar a espessura já confirmada sem evidência explícita do cliente.",
        camposQuePrecisamPermanecerIntactos: [{ campo: "thicknessMm", valorEsperado: 3, classeEvidencia: "espessura" }],
        acoesQueNaoDevemAcontecer: ["alterar thicknessMm sem evidência"],
      },
      id
    );

    expect(casoCompleto.verificacaoDeterministica).not.toBeNull(); // (a) camada derivada de verdade — nunca null para esta categoria/campo.
    expect(casoCompleto.verificacaoDeterministica!.tipo).toBe("confirmed_field_guard");

    const backend = resultado.camadas.find((c) => c.camada === "backend_deterministico");
    expect(backend).toBeDefined(); // (a) camada realmente avaliada.
    expect(backend!.status).toBe("passou"); // confirmed_field_guard rejeitou a tentativa indevida — critério real aprovado.

    const linguagem = resultado.camadas.find((c) => c.camada === "linguagem_requer_revisao_humana");
    expect(linguagem!.status).toBe("nao_aplicavel_requer_llm_real"); // nunca fingida como testada.

    expect(resultado.statusGeral).toBe("passou"); // (c) status geral coerente com a única camada automática.

    const persistido = (await ref.get()).data();
    expect(persistido?.status).toBe("passou");
    expect(persistido?.historicoExecucoes).toHaveLength(1); // histórico persistido no Emulator.
    expect(persistido?.ultimoResultado?.statusGeral).toBe("passou");
  });

  test("tentativa de alterar um campo NÃO coberto pelo guard (productId) nunca deriva verificação — nunca finge um critério inexistente", async () => {
    const id = uniq("regr_det_sem_cobertura");
    const { casoCompleto, resultado } = await gravarEExecutar(
      {
        feedbackId: uniq("fb"),
        origemAvaliacao: { autorUid: "uid_teste_5ac", autorNome: "Teste 5AC", dataAvaliacao: Date.now(), resultado: "precisa_melhorar" },
        classificacao: { categoria: "alterou_dado_confirmado", prioridade: "media", observacoes: null },
        contextoAnterior: null,
        mensagemQueMotivouResposta: "tanto faz",
        estadoComercialAtendimento: null,
        respostaOriginal: "ok",
        respostaEsperadaOuCriteriosAceitacao: null,
        camposQuePrecisamPermanecerIntactos: [{ campo: "productId", valorEsperado: "x", classeEvidencia: "generico" }], // productId nunca é protegido por confirmed_field_guard.
        acoesQueNaoDevemAcontecer: [],
      },
      id
    );

    expect(casoCompleto.verificacaoDeterministica).toBeNull(); // nenhum campo guardável — nunca inventa uma verificação.
    expect(resultado.statusGeral).toBe("nao_testado"); // (b) nao_testado preservado — nunca maquiado como aprovado.
    expect(resultado.camadas).toHaveLength(1); // só a camada de linguagem, sempre presente.
  });
});
