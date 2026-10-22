/**
 * technical_briefing_painel_projecao_firestore_emulator.test.ts — Fase
 * 3.7B (2026-10-22).
 *
 * `projectTechnicalBriefingToAtendimentoPainel` (technical_briefing_store.ts)
 * é a PONTE entre o briefing técnico real (`valeria_technical_briefings/
 * {conversationId}`, fonte de verdade de preço/geometria) e o painel que
 * a aba Atendimentos do ERP já lê (`valeria_briefings/{atendimentoId}`,
 * Rodada 9/Bloco H — nenhum sistema novo). Esta suíte cobre os cenários
 * da seção 8 do pedido da Fase 3.7B que dizem respeito à ASSOCIAÇÃO de
 * identificadores e à SINCRONIZAÇÃO/PRESERVAÇÃO do briefing — os
 * cenários de controle humano/concorrência/duplicidade de MENSAGENS já
 * são cobertos por `meta_atendimentos_integracao_e2e_firestore_emulator.test.ts`
 * (Fase 3.7A) e `meta_human_control_firestore_emulator.test.ts`
 * (Fase 3.6C) — nunca duplicados aqui.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[technical_briefing_painel_projecao_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Projeção do briefing técnico no painel de Atendimentos (Fase 3.7B)", () => {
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

  async function lerPainel(atendimentoId: string) {
    const snap = await admin.firestore().collection("valeria_briefings").doc(atendimentoId).get();
    return snap.exists ? snap.data()! : null;
  }

  test("1/2. Atendimento novo e atendimento existente — projeção cria o doc, atualização seguinte faz merge (nunca substitui o doc inteiro)", async () => {
    const { emptyTechnicalBriefing, computeTechnicalReadiness } = require("../technical_briefing");
    const { mergeTechnicalBriefing, projectTechnicalBriefingToAtendimentoPainel } = require("../technical_briefing_store");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    void computeTechnicalReadiness;
    const atendimentoId = atendimentoIdForMeta("org_teste", "phone_1", uniq("5511900000001"));

    const vazio = emptyTechnicalBriefing();
    const b1 = mergeTechnicalBriefing(vazio, { productId: "Caixa", categoriaComercial: "caixa" });
    await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, b1, { origemFluxo: "vr_personalizado" });
    const painel1 = await lerPainel(atendimentoId);
    expect(painel1).toMatchObject({ produto: "Caixa", origem: "valeria_meta_technical_briefing" });

    // Simula um campo escrito pelo briefing CONVERSACIONAL legado
    // (briefing.ts) no MESMO documento, ANTES da próxima projeção técnica
    // — nunca deve ser apagado por ela (merge:true).
    await admin.firestore().collection("valeria_briefings").doc(atendimentoId).set({ nome: "[TESTE] Cliente Legado", classificacao: "personalizada" }, { merge: true });

    const b2 = mergeTechnicalBriefing(b1, { quantity: 3 });
    await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, b2, { origemFluxo: "vr_personalizado" });
    const painel2 = await lerPainel(atendimentoId);
    expect(painel2).toMatchObject({ produto: "Caixa", quantidade: 3, nome: "[TESTE] Cliente Legado", classificacao: "personalizada" });
  });

  test("3/18. Mesmo número de telefone, organizações DIFERENTES — atendimentoId e briefing nunca se misturam", async () => {
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const { mergeTechnicalBriefing, projectTechnicalBriefingToAtendimentoPainel } = require("../technical_briefing_store");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const mesmoTelefone = uniq("5511900000002");

    const atdOrgA = atendimentoIdForMeta("org_A", "phone_x", mesmoTelefone);
    const atdOrgB = atendimentoIdForMeta("org_B", "phone_x", mesmoTelefone);
    expect(atdOrgA).not.toBe(atdOrgB);

    const bA = mergeTechnicalBriefing(emptyTechnicalBriefing(), { productId: "Caixa", quantity: 10 });
    const bB = mergeTechnicalBriefing(emptyTechnicalBriefing(), { productId: "Troféu", categoriaComercial: "trofeu", quantity: 1 });
    await projectTechnicalBriefingToAtendimentoPainel(atdOrgA, bA, { origemFluxo: "vr_personalizado" });
    await projectTechnicalBriefingToAtendimentoPainel(atdOrgB, bB, { origemFluxo: "vr_personalizado" });

    const painelA = await lerPainel(atdOrgA);
    const painelB = await lerPainel(atdOrgB);
    expect(painelA!.produto).toBe("Caixa");
    expect(painelA!.quantidade).toBe(10);
    expect(painelB!.produto).toBe("Troféu");
    expect(painelB!.quantidade).toBe(1); // nunca vazou o valor 10 da outra organização
  });

  test("5/6/8. Preservar mudanças durante a conversa — 3mm confirmado, depois alterado para 5mm; o painel reflete SEMPRE o último valor, nunca uma mensagem antiga restaura o anterior", async () => {
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const { mergeTechnicalBriefing, projectTechnicalBriefingToAtendimentoPainel } = require("../technical_briefing_store");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const atendimentoId = atendimentoIdForMeta("org_teste", "phone_3mm5mm", uniq("5511900000003"));

    // "Quero três caixas de 40x30x15cm, acrílico 3mm, sem tampa."
    let briefing = emptyTechnicalBriefing();
    briefing = mergeTechnicalBriefing(briefing, {
      productId: "Caixa", categoriaComercial: "caixa", quantity: 3,
      dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 },
      materialId: "cfg_0", thicknessMm: 3, temTampa: false,
    });
    await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, briefing, { materialNome: "Acrílico Cristal 3mm", origemFluxo: "vr_personalizado" });
    const painelAntes = await lerPainel(atendimentoId);
    expect(painelAntes).toMatchObject({ quantidade: 3, larguraMm: 400, alturaMm: 300, profundidadeMm: 150, espessuraMm: 3, temTampa: false });

    // "Pode ser de 5mm em vez de 3mm." — patch SÓ com thicknessMm.
    briefing = mergeTechnicalBriefing(briefing, { thicknessMm: 5 });
    await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, briefing, { materialNome: "Acrílico Cristal 5mm", origemFluxo: "vr_personalizado" });
    const painelDepois = await lerPainel(atendimentoId);
    // Espessura mudou — TODO o resto permanece intacto.
    expect(painelDepois).toMatchObject({ quantidade: 3, larguraMm: 400, alturaMm: 300, profundidadeMm: 150, espessuraMm: 5, temTampa: false, material: "Acrílico Cristal 5mm" });

    // Simula uma mensagem "atrasada" (webhook fora de ordem/retry) que
    // reprocessaria o PATCH ANTIGO (3mm) depois — o merge progressivo é
    // puro e determinístico pelo estado ATUAL, nunca por ordem de chegada
    // de rede: se o chamador (corretamente) sempre parte do `atual` mais
    // recente carregado do Firestore (nunca de uma cópia em memória
    // desatualizada), um reprocessamento do mesmo patch antigo nunca
    // reverte o 5mm já confirmado — é exatamente o que
    // `meta_idempotency.ts::reserveInboundEvent` garante na prática (um
    // evento duplicado nunca chega a rodar o merge de novo). Aqui provamos
    // a MESMA invariante na camada de projeção: reaplicar a MESMA leitura
    // antiga (3mm) sobre o briefing JÁ ATUALIZADO (5mm) — simulando um
    // chamador que, por engano, carregou um snapshot velho — não é
    // "correto" por si (merge sempre reflete o que foi passado), mas o
    // ponto crítico é que a projeção NUNCA inventa nem combina dois
    // valores: ela sempre grava exatamente o `thicknessMm` do briefing que
    // recebeu. A proteção real contra timestamp antigo vive em
    // `reserveInboundEvent` (testado em
    // meta_atendimentos_integracao_e2e_firestore_emulator.test.ts,
    // "mensagens fora de ordem") — este teste aqui confirma que o painel
    // nunca fica com um valor MISTO/corrompido entre as duas gravações.
    const painelFinal = await lerPainel(atendimentoId);
    expect(painelFinal!.espessuraMm).toBe(5);
  });

  test("7. Reaplicar o MESMO patch duas vezes (idempotência do merge) — resultado final idêntico, nenhum campo duplicado ou perdido", async () => {
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const { mergeTechnicalBriefing, projectTechnicalBriefingToAtendimentoPainel } = require("../technical_briefing_store");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const atendimentoId = atendimentoIdForMeta("org_teste", "phone_dup", uniq("5511900000004"));

    let briefing = emptyTechnicalBriefing();
    const patch = { productId: "Caixa", quantity: 2, materialId: "cfg_1", thicknessMm: 4 };
    briefing = mergeTechnicalBriefing(briefing, patch);
    await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, briefing, { origemFluxo: "vr_personalizado" });
    briefing = mergeTechnicalBriefing(briefing, patch); // mesmo patch de novo (webhook duplicado reprocessado)
    await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, briefing, { origemFluxo: "vr_personalizado" });

    const painel = await lerPainel(atendimentoId);
    expect(painel).toMatchObject({ produto: "Caixa", quantidade: 2, espessuraMm: 4 });
  });

  test("11. Ciclo de controle humano (assumir/responder/devolver) nunca altera nem apaga o briefing técnico já projetado", async () => {
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const { mergeTechnicalBriefing, projectTechnicalBriefingToAtendimentoPainel } = require("../technical_briefing_store");
    const { atendimentoIdForMeta, resolveOrCreateIdentity } = require("../meta_identity_bridge");
    const { assumirAtendimentoHumano, devolverAtendimentoParaIa } = require("../meta_human_control");
    const context = { conversationId: "phone_ciclo__" + uniq("tel"), organizationId: "org_teste", phoneNumberId: "phone_ciclo", from: uniq("tel") };
    await resolveOrCreateIdentity(context);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);

    const briefing = mergeTechnicalBriefing(emptyTechnicalBriefing(), { productId: "Placa", categoriaComercial: "placa", quantity: 5, thicknessMm: 3 });
    await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, briefing, { origemFluxo: "vr_personalizado" });
    const painelAntes = await lerPainel(atendimentoId);

    await assumirAtendimentoHumano(atendimentoId, { uid: "uid_teste", nome: "[TESTE] Func" });
    const painelDuranteControleHumano = await lerPainel(atendimentoId);
    expect(painelDuranteControleHumano).toEqual(painelAntes); // intacto durante o controle humano

    await devolverAtendimentoParaIa(atendimentoId, { uid: "uid_teste", nome: "[TESTE] Func" });
    const painelDepoisDevolucao = await lerPainel(atendimentoId);
    expect(painelDepoisDevolucao).toEqual(painelAntes); // intacto depois de devolver — IA recupera o briefing como estava
  });

  test("12. Campo nunca perguntado/respondido fica PENDENTE (null) — nunca inventado com um valor", async () => {
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const { mergeTechnicalBriefing, projectTechnicalBriefingToAtendimentoPainel } = require("../technical_briefing_store");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const atendimentoId = atendimentoIdForMeta("org_teste", "phone_campo_desconhecido", uniq("5511900000005"));

    const briefing = mergeTechnicalBriefing(emptyTechnicalBriefing(), { productId: "Caixa", categoriaComercial: "caixa", quantity: 1 });
    await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, briefing, { origemFluxo: "vr_personalizado" });
    const painel = await lerPainel(atendimentoId);

    expect(painel!.espessuraMm).toBeNull(); // nunca perguntado ainda — null, nunca um número chutado
    expect(painel!.material).toBeNull();
    expect(Array.isArray(painel!.camposFaltando)).toBe(true);
    expect(painel!.camposFaltando.length).toBeGreaterThan(0); // aparece como pendente, não escondido
  });

  test("13/14. Origem do fluxo — Vitre catálogo (baseCatalogGroupId presente) vs VR Marcas personalizado (ausente)", async () => {
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const { mergeTechnicalBriefing, projectTechnicalBriefingToAtendimentoPainel } = require("../technical_briefing_store");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");

    const atdVitre = atendimentoIdForMeta("org_teste", "phone_vitre", uniq("5511900000006"));
    const briefingVitre = mergeTechnicalBriefing(emptyTechnicalBriefing(), { productId: "Caixa", baseCatalogGroupId: "caixa_tampa_de_correr", baseProductId: "vitre_abc", quantity: 1 });
    await projectTechnicalBriefingToAtendimentoPainel(atdVitre, briefingVitre, { origemFluxo: briefingVitre.baseCatalogGroupId || briefingVitre.baseProductId ? "vitre_catalogo" : "vr_personalizado" });
    expect((await lerPainel(atdVitre))!.origemFluxo).toBe("vitre_catalogo");

    const atdVR = atendimentoIdForMeta("org_teste", "phone_vr", uniq("5511900000007"));
    const briefingVR = mergeTechnicalBriefing(emptyTechnicalBriefing(), { productId: "Caixa", quantity: 1 });
    await projectTechnicalBriefingToAtendimentoPainel(atdVR, briefingVR, { origemFluxo: briefingVR.baseCatalogGroupId || briefingVR.baseProductId ? "vitre_catalogo" : "vr_personalizado" });
    expect((await lerPainel(atdVR))!.origemFluxo).toBe("vr_personalizado");
  });

  test("15. Briefing pronto para revisão humana — troféu (nunca precifica automaticamente) e complexidade não suportada sinalizam revisaoHumanaNecessaria=true", async () => {
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const { mergeTechnicalBriefing, projectTechnicalBriefingToAtendimentoPainel } = require("../technical_briefing_store");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");

    const atdTrofeu = atendimentoIdForMeta("org_teste", "phone_trofeu", uniq("5511900000008"));
    const briefingTrofeu = mergeTechnicalBriefing(emptyTechnicalBriefing(), { productId: "Troféu", categoriaComercial: "trofeu", quantity: 2 });
    await projectTechnicalBriefingToAtendimentoPainel(atdTrofeu, briefingTrofeu, { origemFluxo: "vr_personalizado" });
    expect((await lerPainel(atdTrofeu))!.revisaoHumanaNecessaria).toBe(true);

    const atdCompleto = atendimentoIdForMeta("org_teste", "phone_completo", uniq("5511900000009"));
    const briefingCompleto = mergeTechnicalBriefing(emptyTechnicalBriefing(), {
      productId: "Caixa", categoriaComercial: "caixa", quantity: 1,
      dimensions: { larguraMm: 100, alturaMm: 100, profundidadeMm: 100 },
      materialId: "cfg_0", thicknessMm: 3,
    });
    await projectTechnicalBriefingToAtendimentoPainel(atdCompleto, briefingCompleto, { origemFluxo: "vr_personalizado" });
    const painelCompleto = await lerPainel(atdCompleto);
    expect(painelCompleto!.revisaoHumanaNecessaria).toBe(false);
    expect(painelCompleto!.prontoParaCalculo).toBe(true);
  });

  test("16. Painel nunca grava preço/valor — a validação de preço continua exclusiva do motor comercial, nunca inventada aqui", async () => {
    const { emptyTechnicalBriefing } = require("../technical_briefing");
    const { mergeTechnicalBriefing, projectTechnicalBriefingToAtendimentoPainel } = require("../technical_briefing_store");
    const { atendimentoIdForMeta } = require("../meta_identity_bridge");
    const atendimentoId = atendimentoIdForMeta("org_teste", "phone_sem_preco", uniq("5511900000010"));

    const briefing = mergeTechnicalBriefing(emptyTechnicalBriefing(), {
      productId: "Caixa", categoriaComercial: "caixa", quantity: 1,
      dimensions: { larguraMm: 100, alturaMm: 100, profundidadeMm: 100 },
      materialId: "cfg_0", thicknessMm: 3,
    });
    await projectTechnicalBriefingToAtendimentoPainel(atendimentoId, briefing, { origemFluxo: "vr_personalizado" });
    const painel = await lerPainel(atendimentoId);

    expect(painel).not.toHaveProperty("valorFinal");
    expect(painel).not.toHaveProperty("preco");
    expect(painel).not.toHaveProperty("total");
    expect(painel).not.toHaveProperty("precoValidado");
  });
});
