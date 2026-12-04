/**
 * technical_briefing_session_staleness_firestore_emulator.test.ts —
 * FRENTE 4 (rodada "fechamento de confiabilidade", 2026-12-04).
 *
 * Achado real do 3º teste: `technical_briefing_store.ts` nunca tinha
 * nenhuma noção de SESSÃO — ao contrário de `catalog_draft.ts` (gate em
 * meta_brain_tools.ts, janela de `SESSION_INACTIVITY_MS`), um briefing
 * técnico de SEMANAS atrás era sempre carregado e mesclado como se
 * pertencesse ao atendimento atual, exigindo limpeza MANUAL de Firestore
 * antes de cada teste. Esta suíte prova, contra o Firestore Emulator
 * real, que `loadTechnicalBriefing`/`applyTechnicalBriefingPatchOrdered`
 * agora descartam (sem apagar o documento) um briefing cujo `updatedAt`
 * já passou da janela de sessão.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[technical_briefing_session_staleness_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Validade de sessão do briefing técnico (FRENTE 4)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  const COL = "valeria_technical_briefings";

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

  const SESSION_INACTIVITY_MS = 24 * 60 * 60 * 1000;

  test("1. briefing com updatedAt de 30 dias atrás — loadTechnicalBriefing devolve VAZIO, nunca os campos antigos", async () => {
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const conversationId = uniq("conv_briefing_antigo");
    await admin.firestore().collection(COL).doc(conversationId).set({
      productId: "Placa",
      categoriaComercial: "placa",
      modeloReferencia: "placa gravada em acrílico, modelo antigo do cliente",
      dimensions: { larguraMm: 500, alturaMm: 400, profundidadeMm: null },
      quantity: 2,
      updatedAt: Date.now() - 30 * 24 * 60 * 60 * 1000,
    });

    const briefing = await loadTechnicalBriefing(conversationId);
    expect(briefing.productId).toBeNull();
    expect(briefing.modeloReferencia).toBeNull();
    expect(briefing.dimensions).toEqual({ larguraMm: null, alturaMm: null, profundidadeMm: null });
    expect(briefing.quantity).toBeNull();
  });

  test("2. briefing com updatedAt DENTRO da janela (1h atrás) — loadTechnicalBriefing preserva os campos normalmente (nunca quebra o caso real)", async () => {
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const conversationId = uniq("conv_briefing_recente");
    await admin.firestore().collection(COL).doc(conversationId).set({
      productId: "Placa",
      categoriaComercial: "placa",
      quantity: 5,
      updatedAt: Date.now() - 60 * 60 * 1000,
    });

    const briefing = await loadTechnicalBriefing(conversationId);
    expect(briefing.productId).toBe("Placa");
    expect(briefing.quantity).toBe(5);
  });

  test("3. documento sem updatedAt (nunca salvo por saveTechnicalBriefing/mergeTechnicalBriefing, ex.: seed manual de teste antigo) — nunca descartado por esta regra (sem timestamp, não há como provar que é de outra sessão)", async () => {
    const { loadTechnicalBriefing } = require("../technical_briefing_store");
    const conversationId = uniq("conv_sem_updatedat");
    await admin.firestore().collection(COL).doc(conversationId).set({ productId: "Caixa", categoriaComercial: "caixa" });

    const briefing = await loadTechnicalBriefing(conversationId);
    expect(briefing.productId).toBe("Caixa");
  });

  test("4. ACHADO CRÍTICO do pedido — documento antigo recebe uma atualização recente (updatedAt avança), mas ainda carrega campos não confirmados de outra sessão: o reset ocorre na PRÓXIMA leitura ANTES do novo patch ser aplicado, nunca deixando o campo antigo sobreviver escondido atrás de um updatedAt novo", async () => {
    const { applyTechnicalBriefingPatchOrdered, allocateBriefingEventSeq, loadTechnicalBriefing } = require("../technical_briefing_store");
    const conversationId = uniq("conv_doc_contaminado");

    // Sessão ANTIGA (35 dias atrás): cliente pediu uma placa com medida e
    // modelo de referência específicos.
    await admin.firestore().collection(COL).doc(conversationId).set({
      productId: "Placa",
      categoriaComercial: "placa",
      modeloReferencia: "modelo específico da sessão antiga — nunca confirmado nesta conversa nova",
      dimensions: { larguraMm: 999, alturaMm: 888, profundidadeMm: null },
      updatedAt: Date.now() - 35 * 24 * 60 * 60 * 1000,
      // `lastAppliedSeq` nunca é seedado aqui de propósito — este teste
      // foca na validade de SESSÃO (updatedAt), não na ordenação por
      // eventSeq (já coberta por outros testes); `allocateBriefingEventSeq`
      // abaixo começa do zero real do contador deste documento.
    });

    // Sessão NOVA: o cliente manda uma mensagem hoje só informando a
    // quantidade — um patch PARCIAL, que normalmente (sem esta correção)
    // faria `updatedAt` avançar para "agora" enquanto `modeloReferencia`/
    // `dimensions` da sessão antiga sobreviveriam escondidos atrás desse
    // timestamp novo, como se tivessem sido confirmados hoje.
    const seq1 = await allocateBriefingEventSeq(conversationId);
    const resultado = await applyTechnicalBriefingPatchOrdered(conversationId, { quantity: 10 }, seq1);

    expect(resultado.applied).toBe(true);
    if (resultado.applied) {
      // O patch novo foi aplicado — mas nunca sobre os campos antigos: o
      // briefing foi descartado por completo antes de mesclar `quantity`.
      expect(resultado.briefing.quantity).toBe(10);
      expect(resultado.briefing.modeloReferencia).toBeNull();
      expect(resultado.briefing.dimensions.larguraMm).toBeNull();
      expect(resultado.briefing.dimensions.alturaMm).toBeNull();
    }

    // E a LEITURA seguinte (ex.: buscar_contexto_da_conversa) também
    // nunca mais vê os campos antigos — `updatedAt` já foi avançado pelo
    // patch acima, então esta leitura está DENTRO da janela, mas os
    // campos contaminados já foram descartados na escrita, não
    // ressuscitam na leitura.
    const briefingReLido = await loadTechnicalBriefing(conversationId);
    expect(briefingReLido.modeloReferencia).toBeNull();
    expect(briefingReLido.quantity).toBe(10);
  });

  test("5. histórico nunca é apagado — o documento antigo continua existindo no Firestore (auditoria preservada), só deixa de ser a base da conversa atual", async () => {
    const conversationId = uniq("conv_preserva_historico");
    await admin.firestore().collection(COL).doc(conversationId).set({
      productId: "Troféu",
      updatedAt: Date.now() - 40 * 24 * 60 * 60 * 1000,
    });

    const { loadTechnicalBriefing, saveTechnicalBriefing } = require("../technical_briefing_store");
    const { emptyTechnicalBriefing } = require("../technical_briefing");

    const briefingDescartado = await loadTechnicalBriefing(conversationId);
    expect(briefingDescartado.productId).toBeNull(); // visão lógica: vazio.

    // Mas o documento FÍSICO ainda existe com o dado antigo — nunca
    // deletado por esta correção (mesma disciplina de catalog_draft.ts).
    const docCru = await admin.firestore().collection(COL).doc(conversationId).get();
    expect(docCru.exists).toBe(true);
    expect(docCru.data()?.productId).toBe("Troféu");

    // Uma escrita nova (próxima mensagem da sessão atual) sobrescreve
    // normalmente, exatamente como qualquer edição comum de briefing.
    await saveTechnicalBriefing(conversationId, { ...emptyTechnicalBriefing(), productId: "Caixa", categoriaComercial: "caixa" });
    const briefingNovo = await loadTechnicalBriefing(conversationId);
    expect(briefingNovo.productId).toBe("Caixa");
  });

  test("6. janela de 24h é exatamente a mesma usada pelo histórico de mensagens/CatalogDraft — nunca uma constante duplicada/divergente", () => {
    const { SESSION_INACTIVITY_MS: fromAdapter } = require("../meta_conversation_adapter");
    expect(fromAdapter).toBe(SESSION_INACTIVITY_MS);
  });
});
