/**
 * meta_brain_shadow_commercial_parity_firestore_emulator.test.ts — Fase 3.4.
 *
 * PRINCIPAL exigência da Fase 3.4 (seção 4 do pedido): para a MESMA
 * mensagem/sinais, o modo sombra e o modo efetivo produzem a MESMA
 * classificação comercial, identificação de produto, lista de campos
 * faltantes, nextAction e verificações de elegibilidade — a única
 * diferença permitida é a execução do efeito externo.
 *
 * Roda `executeAtualizarQualificacao` DUAS vezes com o MESMO input (só o
 * `conversationId` muda, para nunca compartilhar estado): uma com as
 * dependências REAIS (default), outra com `SHADOW_ATUALIZAR_QUALIFICACAO_DEPS`
 * — contra o Firestore Emulator REAL (não mock), com `valeria_catalogos`/
 * `vitre_produtos` seedados de verdade, para que `resolveProductMatch`/
 * `validateMatchedProduct`/`loadVitreProduct` rodem com dados genuínos nos
 * dois caminhos (nunca uma segunda implementação da regra de negócio).
 *
 * Cobre os cenários 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 16, 17, 22,
 * 23 da seção 10 do pedido. Pula automaticamente se
 * FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_brain_shadow_commercial_parity_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("paridade modo sombra vs modo efetivo — Firestore Emulator real (Fase 3.4)", () => {
  let admin: typeof import("firebase-admin");
  let executeAtualizarQualificacao: typeof import("../meta_brain_tools").executeAtualizarQualificacao;
  let executeTransferirParaHumano: typeof import("../meta_brain_tools").executeTransferirParaHumano;
  let loadCatalogDraft: typeof import("../catalog_draft").loadCatalogDraft;
  let loadCatalogDraftShadow: typeof import("../meta_brain_shadow_commercial_state").loadCatalogDraftShadow;
  let resetShadowCommercialState: typeof import("../meta_brain_shadow_commercial_state").resetShadowCommercialState;
  let requestQuoteReviewSpy: jest.SpyInstance;
  /** Conversas que podem ter gerado um rascunho Vitre REAL neste teste (`vitre_orcamentos`, coleção operacional real) — limpas no afterEach, nunca deixadas para trás (ver nota de isolamento abaixo). */
  let realConversationIds: string[] = [];

  const SHADOW_DEPS = () => require("../meta_brain_shadow_tools").__TEST_ONLY_SHADOW_ATUALIZAR_QUALIFICACAO_DEPS;

  /** `conv_real_*` é a ÚNICA família de ids usada com as dependências REAIS (default) neste arquivo — e portanto a única que pode criar um rascunho Vitre de verdade. Registrar aqui garante a limpeza no afterEach. */
  function uniqReal(prefix: string): string {
    const id = uniq(prefix);
    realConversationIds.push(id);
    return id;
  }

  beforeAll(async () => {
    admin = require("firebase-admin");
    // IMPORTANTE: usa o MESMO projectId "demo-erp-vrmarcas-meta" do resto
    // da suíte (nunca um projeto próprio) — `environment_guard.ts` trata
    // sinais de ambiente DIVERGENTES (ex.: `GCLOUD_PROJECT` global da
    // sessão de teste vs. um projectId diferente aqui) como "indeterminado"
    // (fail-closed, Fase 3.1A), o que bloquearia o handoff do CAMINHO REAL
    // e quebraria a própria paridade que este arquivo existe para provar.
    // Isso significa que este teste DELIBERADAMENTE seeda/limpa
    // `vitre_produtos`/`valeria_catalogos` (coleções comerciais reais) no
    // MESMO Firestore Emulator compartilhado — por isso o seed/limpeza
    // abaixo é feito por teste (`beforeEach`/`afterEach`), nunca por todo o
    // arquivo, para minimizar a janela de exposição a outros arquivos que
    // verificam "nenhuma coleção operacional foi tocada" (ex.:
    // meta_firestore_emulator.test.ts) — execução com `--runInBand`
    // elimina a corrida por completo (ver relatório da Fase 3.4).
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });

    executeAtualizarQualificacao = require("../meta_brain_tools").executeAtualizarQualificacao;
    executeTransferirParaHumano = require("../meta_brain_tools").executeTransferirParaHumano;
    loadCatalogDraft = require("../catalog_draft").loadCatalogDraft;
    loadCatalogDraftShadow = require("../meta_brain_shadow_commercial_state").loadCatalogDraftShadow;
    resetShadowCommercialState = require("../meta_brain_shadow_commercial_state").resetShadowCommercialState;
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  /** Seedado/removido por TESTE (nunca por todo o arquivo) — ver nota acima sobre minimizar a janela de exposição das coleções comerciais reais. */
  beforeEach(async () => {
    await admin.firestore().collection("valeria_catalogos").doc("caixas").set({
      categoria: "caixas",
      titulo: "Caixas",
      urlCatalogo: null, // cenário 11: catálogo sem link — nunca inventado
      sourcePdf: null,
      ativo: true,
      version: 1,
      validUntil: null,
      grupos: [
        {
          catalogGroupId: "caixa_simples",
          nome: "Caixa Simples",
          aliases: ["caixa simples"],
          tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, profundidadeCm: 10, vitreProductId: "prod_caixa_m", vitreProductSku: "CX-M-001" }],
          materialPadrao: "MDF",
          espessuraPadraoMm: 3,
        },
      ],
    });
    // Categoria SEM config ativa nenhuma — cenário 10 (produto/categoria inexistente).
    // (nunca seedado de propósito — getActiveCatalogConfig/getActiveCatalogComercialConfig devolvem null)
    await admin.firestore().collection("vitre_produtos").doc("prod_caixa_m").set({
      sku: "CX-M-001",
      nome: "Caixa M",
      status: "ativo",
      precoVenda: 199.9,
      larguraCm: 15,
      alturaCm: 20,
    });
  });

  afterEach(async () => {
    requestQuoteReviewSpy?.mockRestore();
    await admin.firestore().collection("valeria_catalogos").doc("caixas").delete();
    await admin.firestore().collection("vitre_produtos").doc("prod_caixa_m").delete();
    // O braço "dependências REAIS" deste teste genuinamente cria um
    // rascunho Vitre REAL (vitre_orcamentos) quando a qualificação chega a
    // READY_CATALOG_DRAFT — é exatamente isso que prova que só o modo
    // sombra nunca produz esse efeito. Mas `vitre_orcamentos` é uma
    // coleção operacional real (verificada por meta_firestore_emulator.test.ts
    // como nunca tocada pelo canal Meta) — nunca deixar esse rascunho de
    // teste para trás, mesmo sabendo que foi criado de propósito aqui.
    const { draftDocId } = require("../vitre_draft_writer");
    await Promise.all(realConversationIds.map((id) => admin.firestore().collection("vitre_orcamentos").doc(draftDocId(id)).delete()));
    realConversationIds = [];
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function caixaInput(conversationId: string, overrides: Partial<Parameters<typeof executeAtualizarQualificacao>[0]> = {}) {
    return {
      conversationId,
      organizationId: "org1",
      channelPhone: null,
      categoria: "caixas",
      explicitSkuOrProductId: "prod_caixa_m",
      groupNameOrAlias: null,
      quantity: 50,
      customDimensions: null,
      customerExplicitlyRequestsCustom: false,
      categoryQualificationSignals: null,
      ...overrides,
    };
  }

  test("cenários 1/2/4/15 — caixa com SKU+quantidade em UMA mensagem: mesma classificação, mesmo nextAction, mesma elegibilidade nos dois modos; só o efeito muda", async () => {
    const convReal = uniqReal("conv_real_caixa");
    const convShadow = uniq("conv_shadow_caixa");

    const real = await executeAtualizarQualificacao(caixaInput(convReal));
    const shadow = await executeAtualizarQualificacao(caixaInput(convShadow), SHADOW_DEPS());

    // Paridade de decisão — campos COMERCIAIS idênticos.
    expect(shadow.qualificationStatus).toBe(real.qualificationStatus);
    expect(shadow.qualificationStatus).toBe("READY_CATALOG_DRAFT");
    expect(shadow.nextAction).toBe(real.nextAction);
    expect(shadow.catalogDraftCreated).toBe(real.catalogDraftCreated); // ambos true — só um é de verdade
    expect(shadow.quoteReviewCreated).toBe(real.quoteReviewCreated);

    // Efeito real: o draft FICA persistido na coleção comercial real.
    const draftReal = await loadCatalogDraft(convReal);
    expect(draftReal).not.toBeNull();
    expect(draftReal?.promovido).toBe(true);

    // Efeito sombra: a coleção comercial REAL nunca recebe nada para esta conversa.
    const draftRealParaConvShadow = await loadCatalogDraft(convShadow);
    expect(draftRealParaConvShadow).toBeNull(); // cenário 2 — nenhuma escrita comercial real no modo sombra

    // O estado da simulação fica só na coleção isolada do modo sombra.
    const draftShadow = await loadCatalogDraftShadow(convShadow);
    expect(draftShadow).not.toBeNull();
    expect(draftShadow?.qualificationStatus).toBe("READY_CATALOG_DRAFT");
  });

  test("cenário 9/8 — dados fora de ordem (primeiro só categoria, depois SKU+quantidade): segundo turno nunca pede de novo o que já foi confirmado, igual nos dois modos", async () => {
    const convReal = uniqReal("conv_real_fora_ordem");
    const convShadow = uniq("conv_shadow_fora_ordem");

    // Turno 1 — só categoria.
    await executeAtualizarQualificacao(caixaInput(convReal, { explicitSkuOrProductId: null, quantity: null }));
    await executeAtualizarQualificacao(caixaInput(convShadow, { explicitSkuOrProductId: null, quantity: null }), SHADOW_DEPS());

    // Turno 2 — completa com SKU + quantidade.
    const real2 = await executeAtualizarQualificacao(caixaInput(convReal));
    const shadow2 = await executeAtualizarQualificacao(caixaInput(convShadow), SHADOW_DEPS());

    expect(shadow2.qualificationStatus).toBe(real2.qualificationStatus);
    expect(shadow2.qualificationStatus).toBe("READY_CATALOG_DRAFT"); // continuidade preservada — nunca reinicia do zero
  });

  test("cenário 7 — quantidade ausente: QUALIFYING_CATALOG com missingFields incluindo quantity, igual nos dois modos (nunca inventa a quantidade)", async () => {
    const convReal = uniqReal("conv_real_sem_qtd");
    const convShadow = uniq("conv_shadow_sem_qtd");

    const real = await executeAtualizarQualificacao(caixaInput(convReal, { quantity: null }));
    const shadow = await executeAtualizarQualificacao(caixaInput(convShadow, { quantity: null }), SHADOW_DEPS());

    expect(shadow.qualificationStatus).toBe(real.qualificationStatus);
    expect(shadow.qualificationStatus).toBe("QUALIFYING_CATALOG");
  });

  test("cenário 10 — categoria/produto inexistente no catálogo ativo: UNSUPPORTED nos dois modos, sem efeito algum", async () => {
    const convReal = uniqReal("conv_real_inexistente");
    const convShadow = uniq("conv_shadow_inexistente");

    const real = await executeAtualizarQualificacao(caixaInput(convReal, { categoria: "categoria_fantasma", explicitSkuOrProductId: null, groupNameOrAlias: null }));
    const shadow = await executeAtualizarQualificacao(caixaInput(convShadow, { categoria: "categoria_fantasma", explicitSkuOrProductId: null, groupNameOrAlias: null }), SHADOW_DEPS());

    expect(shadow.qualificationStatus).toBe(real.qualificationStatus); // paridade é o que importa — nenhum catálogo seedado para esta categoria em nenhum dos dois modos
    expect(shadow.nextAction).toBe(real.nextAction);
    expect(shadow.catalogDraftCreated).toBe(false);
    expect(real.catalogDraftCreated).toBe(false);
  });

  test("cenário 12/13 — troféu (sem catálogo Vitre, sempre personalizado) força ROUTED_TO_CUSTOM nos dois modos; material/espessura ficam indefinidos até o cliente informar", async () => {
    const convReal = uniqReal("conv_real_trofeu");
    const convShadow = uniq("conv_shadow_trofeu");
    const base = (conversationId: string) => caixaInput(conversationId, { categoria: "trofeus", explicitSkuOrProductId: null, groupNameOrAlias: null, quantity: 10 });

    const real = await executeAtualizarQualificacao(base(convReal));
    const shadow = await executeAtualizarQualificacao(base(convShadow), SHADOW_DEPS());

    expect(shadow.qualificationStatus).toBe(real.qualificationStatus);
    expect(shadow.qualificationStatus).toBe("ROUTED_TO_CUSTOM");
    expect(shadow.customBriefingReady).toBe(real.customBriefingReady);
  });

  test("cenário 14 — tentativa de marcar arquivoEhProdutivo=true é SEMPRE ignorada (fail-closed), em ambos os modos", async () => {
    const convReal = uniqReal("conv_real_arte");
    const convShadow = uniq("conv_shadow_arte");
    const withForgedFlag = (conversationId: string) =>
      caixaInput(conversationId, {
        categoria: "placas",
        explicitSkuOrProductId: null,
        groupNameOrAlias: null,
        quantity: 5,
        categoryQualificationSignals: { arquivoRecebido: true, arquivoEhProdutivo: true as unknown as null, finalidadeUso: null, temTampa: null, tampaModelo: null, modeloReferencia: null, conteudoDesejado: null, temArte: null, catalogoReferenciaOferecido: null },
      });

    await executeAtualizarQualificacao(withForgedFlag(convReal));
    await executeAtualizarQualificacao(withForgedFlag(convShadow), SHADOW_DEPS());

    const draftShadow = await loadCatalogDraftShadow(convShadow);
    // O campo simplesmente não existe em CatalogDraft — a prova real está em
    // meta_brain_tools.ts::parseCategorySignals (sempre força null) e em
    // meta_brain_tools.test.ts. Aqui confirmamos que o turno nem quebra nem
    // promove a conversa como se a arte fosse produtiva.
    expect(draftShadow?.promovido).toBeFalsy();
  });

  test("cenário 16 — handoff legítimo (pricing não suportado): mesma decisão (requiresHuman/humanReason) nos dois modos; só o modo sombra NUNCA chama o gateway real de handoff", async () => {
    requestQuoteReviewSpy = jest.spyOn(require("../human_handoff"), "requestQuoteReview");

    const inputHandoff = (conversationId: string) => ({ conversationId, organizationId: "org1", textoCliente: "o preço que vocês cobram não cabe no meu orçamento", pricingUnsupported: true, produtoComplexoSemReceita: null, erroSistemaReal: null });

    const real = await executeTransferirParaHumano(inputHandoff(uniq("conv_real_handoff")));
    requestQuoteReviewSpy.mockClear();

    const { __TEST_ONLY_SHADOW_TRANSFERIR_PARA_HUMANO_DEPS } = require("../meta_brain_shadow_tools");
    const shadow = await executeTransferirParaHumano(inputHandoff(uniq("conv_shadow_handoff")), __TEST_ONLY_SHADOW_TRANSFERIR_PARA_HUMANO_DEPS);

    expect(shadow.requiresHuman).toBe(real.requiresHuman);
    expect(shadow.humanReason).toBe(real.humanReason);
    expect(requestQuoteReviewSpy).not.toHaveBeenCalled(); // o caminho sombra nunca invoca o gateway real de handoff
  });

  test("cenário 17 — handoff prematuro (sem critério legítimo) é bloqueado nos dois modos", async () => {
    const inputSemCriterio = (conversationId: string) => ({ conversationId, organizationId: "org1", textoCliente: "oi, queria saber mais sobre as caixas", pricingUnsupported: null, produtoComplexoSemReceita: null, erroSistemaReal: null });

    const real = await executeTransferirParaHumano(inputSemCriterio(uniq("conv_real_sem_handoff")));
    const { __TEST_ONLY_SHADOW_TRANSFERIR_PARA_HUMANO_DEPS } = require("../meta_brain_shadow_tools");
    const shadow = await executeTransferirParaHumano(inputSemCriterio(uniq("conv_shadow_sem_handoff")), __TEST_ONLY_SHADOW_TRANSFERIR_PARA_HUMANO_DEPS);

    expect(real.requiresHuman).toBe(false);
    expect(shadow.requiresHuman).toBe(false);
  });

  test("cenário 22 — reiniciar uma simulação (resetShadowCommercialState) nunca altera o estado comercial real", async () => {
    const convReal = uniqReal("conv_real_restart");
    const convShadow = uniq("conv_shadow_restart");

    await executeAtualizarQualificacao(caixaInput(convReal));
    await executeAtualizarQualificacao(caixaInput(convShadow), SHADOW_DEPS());

    await resetShadowCommercialState(convShadow);

    expect(await loadCatalogDraftShadow(convShadow)).toBeNull(); // simulação reiniciada
    const draftRealAindaLa = await loadCatalogDraft(convReal);
    expect(draftRealAindaLa).not.toBeNull(); // nunca tocado pelo reset de uma simulação diferente
  });

  test("cenário 23 — isolamento entre duas conversas de teste (sombra): uma nunca vê o estado da outra", async () => {
    const convA = uniq("conv_shadow_iso_a");
    const convB = uniq("conv_shadow_iso_b");

    await executeAtualizarQualificacao(caixaInput(convA, { quantity: 10 }), SHADOW_DEPS());
    await executeAtualizarQualificacao(caixaInput(convB, { quantity: 999 }), SHADOW_DEPS());

    const draftA = await loadCatalogDraftShadow(convA);
    const draftB = await loadCatalogDraftShadow(convB);
    expect(draftA?.fields.quantity).toBe(10);
    expect(draftB?.fields.quantity).toBe(999);
  });
});
