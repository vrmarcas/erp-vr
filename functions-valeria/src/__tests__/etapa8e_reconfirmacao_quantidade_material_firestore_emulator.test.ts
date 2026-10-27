/**
 * etapa8e_reconfirmacao_quantidade_material_firestore_emulator.test.ts —
 * Implantação Controlada, Etapa 8E (2026-10-26).
 *
 * Reconfirma, com leitura REAL do Firestore Emulator (nunca só o valor de
 * retorno da chamada), os 7 cenários exatos pedidos na seção 2 do pedido
 * do usuário, sobre o estado do código após a correção da Etapa 8D
 * (commit 8951b46):
 *   1. Quantidade informada antes da primeira categoria.
 *   2. Categoria informada depois, SEM substituição de pedido.
 *   3. Substituição explícita de produto DEPOIS de quantidade confirmada.
 *   4. Correção explícita da quantidade pelo cliente.
 *   5. Troca dentro da MESMA categoria.
 *   6. materialId antigo após substituição (deve ser null).
 *   7. Tentativa de orçamento com material incompatível — bloqueada
 *      estruturalmente por `computeTechnicalReadiness`/`toQuoteCoreInput`
 *      (technical_briefing.ts), nunca apenas improvável.
 */
// Nomes sufixados de propósito — artefato TS2451 pré-existente (ts-jest sem
// isolatedModules trata arquivos de teste sem import/export próprio como um
// único programa TS; nomes genéricos colidem entre arquivos — mesma nota já
// documentada em isolamento_llm_real_etapa8b.test.ts e outros desta rodada).
const EMULATOR_HOST_ETAPA8E_RECONFIRMACAO = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA8E_RECONFIRMACAO = !!EMULATOR_HOST_ETAPA8E_RECONFIRMACAO;
const dEtapa8e = RUN_REAL_ETAPA8E_RECONFIRMACAO ? describe : describe.skip;

if (!RUN_REAL_ETAPA8E_RECONFIRMACAO) {
  // eslint-disable-next-line no-console
  console.warn("[etapa8e_reconfirmacao_quantidade_material_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

dEtapa8e("Etapa 8E — reconfirmação de quantidade e material (7 cenários exatos)", () => {
  jest.setTimeout(60000);
  let admin: typeof import("firebase-admin");
  let ciaSimularMensagemValeria: { run: (data: unknown, context: unknown) => Promise<any> };
  let atendimentoIdForMeta: (org: string, phone: string, from: string) => string;
  let conversationIdFor: (phone: string, from: string) => string;
  let VALERIA_META_ORGANIZATION_ID: string;

  beforeAll(async () => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    ciaSimularMensagemValeria = require("../cia_local_simulation").ciaSimularMensagemValeria;
    atendimentoIdForMeta = require("../meta_identity_bridge").atendimentoIdForMeta;
    conversationIdFor = require("../meta_brain_execution_context").conversationIdFor;
    VALERIA_META_ORGANIZATION_ID = require("../meta_brain_execution_context").VALERIA_META_ORGANIZATION_ID;
    await admin.firestore().collection("erp_vr").doc("erp_config").set({
      data: JSON.stringify({
        materiais: [{ nome: "Acrílico Cristal 5mm", esp: 5, comp: 200, larg: 100, custo: 120 }],
        maquinas: [], maodeobra: [], financeiro: { overhead: 15, vrml: 10, impostos: 7 },
      }),
      ts: Date.now(),
    });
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
  async function seedMaster(uid: string): Promise<void> {
    await admin.firestore().collection("erp_vr_usuarios").doc(uid).set({ uid, nome: "Master Etapa 8E", funcao: "master", ativo: 1 });
  }
  function idsFor(sessionId: string) {
    const from = `cia_sim_${sessionId}`;
    return {
      atendimentoId: atendimentoIdForMeta(VALERIA_META_ORGANIZATION_ID, "cia_simulacao_local_3_7k", from),
      conversationId: conversationIdFor("cia_simulacao_local_3_7k", from),
    };
  }
  async function lerBriefingCanonico(conversationId: string) {
    const snap = await admin.firestore().collection("valeria_technical_briefings").doc(conversationId).get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : null;
  }
  async function lerDraftCanonico(conversationId: string) {
    const snap = await admin.firestore().collection("valeria_catalog_drafts").doc(conversationId).get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : null;
  }
  async function iniciarSessao(sessionPrefix: string) {
    const uid = uniq(`uid_8e_${sessionPrefix}`);
    await seedMaster(uid);
    const sessionId = uniq(`sess_8e_${sessionPrefix}`);
    return { uid, sessionId, ...idsFor(sessionId) };
  }
  async function enviar(uid: string, sessionId: string, texto: string) {
    return ciaSimularMensagemValeria.run({ requestId: uniq("req"), sessionId, texto }, callerFor(uid, "master"));
  }

  test("1. Quantidade informada ANTES da primeira categoria — preservada quando a categoria chega depois", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c1");
    await enviar(uid, sessionId, "Preciso de 12 unidades.");
    await enviar(uid, sessionId, "É para caixas de papelão, 30x20x10 cm, 5mm.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    expect(b?.quantity).toBe(12);
  });

  test("2. Categoria informada depois, SEM substituição de pedido (fluxo normal) — nenhum dado anterior descartado indevidamente", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c2");
    // "Preciso de 6 unidades." (sem categoria) é tratado como sinal de
    // qualificação CUSTOM desde a 1ª mensagem (quantity sozinho já basta
    // — mesmo padrão do cenário 1/Etapa 8D). Dimensões/espessura SEM
    // nenhuma categoria (nem antes, nem na mesma mensagem) seguem outro
    // caminho (match de catálogo, fora do escopo desta reconfirmação) —
    // por isso o sinal inicial aqui é quantidade, não dimensão isolada.
    await enviar(uid, sessionId, "Preciso de 6 unidades.");
    await enviar(uid, sessionId, "É para caixas de papelão, 30x20x10 cm, espessura 5mm.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.categoriaComercial).toBe("caixa");
    expect((b?.dimensions as any)?.larguraMm).toBe(300);
    expect(b?.thicknessMm).toBe(5);
    expect(b?.quantity).toBe(6); // nunca descartado só porque chegou antes da categoria.
  });

  test("3. Substituição explícita de produto DEPOIS de quantidade já confirmada — quantidade antiga (20) nunca herdada silenciosamente; a palavra 'um' na própria mensagem de troca é tratada como quantidade NOVA=1, por regra já deliberada (Etapa 7F/7K), nunca herança", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c3");
    await enviar(uid, sessionId, "Quero caixas de papelão, 20 unidades.");
    const antes = await lerBriefingCanonico(conversationId);
    expect(antes?.quantity).toBe(20);
    await enviar(uid, sessionId, "Na verdade, troque por um troféu de acrílico.");
    const depois = await lerBriefingCanonico(conversationId);
    expect(depois?.categoriaComercial).toBe("trofeu");
    expect(depois?.quantity).toBe(1); // "um" nesta mensagem é tratado como quantidade NOVA=1 — nunca os 20 antigos (regra confirmada em 7F/7K, reconfirmada aqui, não alterada nesta etapa).
  });

  test("3b. Substituição explícita SEM nenhum sinal de quantidade na própria mensagem — fica pendente (null), nunca herda a antiga", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c3b");
    await enviar(uid, sessionId, "Quero caixas de papelão, 20 unidades.");
    await enviar(uid, sessionId, "Na verdade, troque por placas de acrílico.");
    const depois = await lerBriefingCanonico(conversationId);
    expect(depois?.categoriaComercial).toBe("placa");
    expect(depois?.quantity).toBeNull(); // nenhum sinal de quantidade nesta mensagem — nunca herda os 20 antigos.
  });

  test("4. Correção explícita da quantidade pelo cliente — sobrescreve normalmente", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c4");
    await enviar(uid, sessionId, "Quero caixas de papelão, 15 unidades.");
    await enviar(uid, sessionId, "Correção: são 18 unidades.");
    const b = await lerBriefingCanonico(conversationId);
    expect(b?.quantity).toBe(18);
  });

  test("5. Troca DENTRO da mesma categoria (placa → outra placa) — materialId/quantidade da peça anterior nunca reaproveitados silenciosamente", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c5");
    await enviar(uid, sessionId, "Quero uma placa de acrílico, 40x30 cm, 3mm, 2 unidades.");
    const antes = await lerBriefingCanonico(conversationId);
    expect(antes?.categoriaComercial).toBe("placa");
    expect(antes?.materialId).toBe("cfg_0");
    expect(antes?.quantity).toBe(2);
    await enviar(uid, sessionId, "Troque por outra placa, agora de MDF, 50x40 cm.");
    const depois = await lerBriefingCanonico(conversationId);
    expect(depois?.categoriaComercial).toBe("placa");
    expect(depois?.materialId).toBeNull(); // "MDF" não resolve no catálogo seedado (só Acrílico) — nunca reaproveita o cfg_0 antigo.
    expect(depois?.quantity).toBeNull(); // Etapa 8E — troca dentro da mesma categoria também reseta, nunca herda.
    // Nota: `identityEverChanged` (Etapa 7I) protege especificamente o
    // caminho de orçamento de CATÁLOGO (valeria_catalog_drafts via
    // executeReadyCatalogDraftSideEffects) — só é marcado numa troca REAL
    // de `category`/`matchedProductId` do próprio rascunho Vitre, que
    // nunca ocorre aqui (item CUSTOM, sem matchedProductId, categoria
    // "placa" preservada de propósito). O caminho efetivamente exercitado
    // por este cenário é o de orçamento CUSTOM (prepareCustomQuote →
    // computeTechnicalReadiness), protegido independentemente pelo reset
    // de materialId acima (ver teste 7) — nunca pela stamp de catálogo.
    // Achado residual (não corrigido nesta etapa, fora do escopo
    // "correção mínima"): `identityEverChanged` continua `false` aqui,
    // então um turno FUTURO que reintroduza uma quantidade ambígua para
    // este mesmo atendimento confiaria num carimbo ausente (ver
    // `carimboConfiavel` em commercial_quote_orchestrator.ts) — risco que
    // só se materializa se o fluxo migrar de custom para catálogo depois
    // da troca, não reproduzido neste cenário.
    const draft = await lerDraftCanonico(conversationId);
    expect(draft?.fields && (draft.fields as any).quantity).toBeNull(); // Vitre draft também não guarda a quantidade antiga.
  });

  test("6. materialId antigo após substituição explícita — nunca sobrevive (achado 2 da Etapa 8D, reconfirmado)", async () => {
    const { uid, sessionId, conversationId } = await iniciarSessao("c6");
    await enviar(uid, sessionId, "Quero uma caixa de papelão com tampa, acrílico, 5mm.");
    const antes = await lerBriefingCanonico(conversationId);
    expect(antes?.materialId).toBe("cfg_0");
    await enviar(uid, sessionId, "Na verdade, prefiro uma placa de acrílico.");
    const depois = await lerBriefingCanonico(conversationId);
    expect(depois?.categoriaComercial).toBe("placa");
    expect(depois?.materialId).toBeNull();
  });

  test("7. Tentativa de orçamento com material incompatível/ausente após a troca — bloqueada ESTRUTURALMENTE (TECHNICAL_BRIEFING_NOT_READY), nunca um preço calculado com dado errado", async () => {
    const { uid, sessionId, conversationId, atendimentoId } = await iniciarSessao("c7");
    await enviar(uid, sessionId, "Quero uma caixa de papelão com tampa, acrílico, 5mm, 30x20x10 cm, 3 unidades.");
    await enviar(uid, sessionId, "Na verdade, troque por uma placa de acrílico, 40x30 cm, 2mm.");
    const briefingAposTroca = await lerBriefingCanonico(conversationId);
    expect(briefingAposTroca?.materialId).toBeNull(); // pré-condição: material realmente ausente após a troca.

    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const { toQuoteCoreInput, computeTechnicalReadiness } = require("../technical_briefing");
    const briefingCarregado = await loadTechnicalBriefing(conversationId);
    const readiness = computeTechnicalReadiness(briefingCarregado);
    expect(readiness.ready).toBe(false);
    expect(readiness.missingRequiredFields).toContain("materialId");
    expect(toQuoteCoreInput(briefingCarregado)).toBeNull(); // bloqueio estrutural — nunca calcula com material incompatível/ausente.

    const { prepareCustomQuote } = require("../meta_custom_quote_orchestrator");
    const { conversationIdFor: cidFor } = require("../meta_brain_execution_context");
    void cidFor;
    const context = { conversationId, organizationId: VALERIA_META_ORGANIZATION_ID, phoneNumberId: "cia_simulacao_local_3_7k", from: conversationId.split("__")[1] };
    const orcamentosAntes = (await admin.firestore().collection("erp_vr").doc("orcamentos").get()).exists;
    const resultado = await prepareCustomQuote(context, briefingCarregado, "placa", { isTest: true });
    expect(resultado.outcome).not.toBe("DRAFT_CREATED_PENDING_REVIEW"); // nunca cria rascunho de orçamento com material incompatível/ausente.
    expect(resultado.orcamentoId).toBeNull();
    void atendimentoId;
    void orcamentosAntes;
  });
});
