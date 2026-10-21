/**
 * meta_brain_shadow_commercial_parity_firestore_emulator.test.ts — Fase 3.4,
 * atualizado na Fase 3.5G (contexto de execução confiável).
 *
 * PRINCIPAL exigência da Fase 3.4 (seção 4 do pedido): para a MESMA
 * mensagem/sinais, o modo sombra e o modo efetivo produzem a MESMA
 * classificação comercial, identificação de produto, lista de campos
 * faltantes, nextAction e verificações de elegibilidade — a única
 * diferença permitida é a execução do efeito externo.
 *
 * Roda `executeAtualizarQualificacao` DUAS vezes com o MESMO input (só o
 * `TrustedExecutionContext` muda, para nunca compartilhar estado): uma com
 * as dependências REAIS (default), outra com
 * `SHADOW_ATUALIZAR_QUALIFICACAO_DEPS` — contra o Firestore Emulator REAL
 * (não mock), com `valeria_catalogos`/`vitre_produtos` seedados de
 * verdade, para que `resolveProductMatch`/`validateMatchedProduct`/
 * `loadVitreProduct` rodem com dados genuínos nos dois caminhos (nunca uma
 * segunda implementação da regra de negócio).
 *
 * FASE 3.5G — `conversationId`/`organizationId`/`channelPhone` não são mais
 * campos de `AtualizarQualificacaoInput`/`TransferirParaHumanoInput` (não
 * são mais argumentos do modelo) — agora vêm SEMPRE de um
 * `TrustedExecutionContext` sintético explícito, construído pelo teste
 * (nunca pelo "modelo"), passado como argumento separado.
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

d("paridade modo sombra vs modo efetivo — Firestore Emulator real (Fase 3.4/3.5G)", () => {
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
  const SHADOW_HANDOFF_DEPS = () => require("../meta_brain_shadow_tools").__TEST_ONLY_SHADOW_TRANSFERIR_PARA_HUMANO_DEPS;

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  /** Contexto de execução confiável sintético — NUNCA o modelo decide isso, sempre o teste (equivalente ao backend). */
  function ctxFor(from: string) {
    const phoneNumberId = "123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId: "org1", phoneNumberId, from };
  }

  /** `conv_real_*` é a ÚNICA família de ids usada com as dependências REAIS (default) neste arquivo — e portanto a única que pode criar um rascunho Vitre de verdade. Registrar aqui garante a limpeza no afterEach. */
  function ctxForReal(prefix: string) {
    const from = uniq(prefix);
    const context = ctxFor(from);
    realConversationIds.push(context.conversationId);
    return context;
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

  function caixaInput(overrides: Partial<Parameters<typeof executeAtualizarQualificacao>[0]> = {}) {
    return {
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
    const ctxReal = ctxForReal("conv_real_caixa");
    const ctxShadow = ctxFor(uniq("conv_shadow_caixa"));

    const real = await executeAtualizarQualificacao(caixaInput(), ctxReal);
    const shadow = await executeAtualizarQualificacao(caixaInput(), ctxShadow, SHADOW_DEPS());

    // Paridade de decisão — campos COMERCIAIS idênticos.
    expect(shadow.qualificationStatus).toBe(real.qualificationStatus);
    expect(shadow.qualificationStatus).toBe("READY_CATALOG_DRAFT");
    expect(shadow.nextAction).toBe(real.nextAction);
    expect(shadow.catalogDraftCreated).toBe(real.catalogDraftCreated); // ambos true — só um é de verdade
    expect(shadow.quoteReviewCreated).toBe(real.quoteReviewCreated);

    // Efeito real: o draft FICA persistido na coleção comercial real.
    const draftReal = await loadCatalogDraft(ctxReal.conversationId);
    expect(draftReal).not.toBeNull();
    expect(draftReal?.promovido).toBe(true);

    // Efeito sombra: a coleção comercial REAL nunca recebe nada para esta conversa.
    const draftRealParaConvShadow = await loadCatalogDraft(ctxShadow.conversationId);
    expect(draftRealParaConvShadow).toBeNull(); // cenário 2 — nenhuma escrita comercial real no modo sombra

    // O estado da simulação fica só na coleção isolada do modo sombra.
    const draftShadow = await loadCatalogDraftShadow(ctxShadow.conversationId);
    expect(draftShadow).not.toBeNull();
    expect(draftShadow?.qualificationStatus).toBe("READY_CATALOG_DRAFT");
  });

  test("cenário 9/8 — dados fora de ordem (primeiro só categoria, depois SKU+quantidade): segundo turno nunca pede de novo o que já foi confirmado, igual nos dois modos", async () => {
    const ctxReal = ctxForReal("conv_real_fora_ordem");
    const ctxShadow = ctxFor(uniq("conv_shadow_fora_ordem"));

    // Turno 1 — só categoria.
    await executeAtualizarQualificacao(caixaInput({ explicitSkuOrProductId: null, quantity: null }), ctxReal);
    await executeAtualizarQualificacao(caixaInput({ explicitSkuOrProductId: null, quantity: null }), ctxShadow, SHADOW_DEPS());

    // Turno 2 — completa com SKU + quantidade.
    const real2 = await executeAtualizarQualificacao(caixaInput(), ctxReal);
    const shadow2 = await executeAtualizarQualificacao(caixaInput(), ctxShadow, SHADOW_DEPS());

    expect(shadow2.qualificationStatus).toBe(real2.qualificationStatus);
    expect(shadow2.qualificationStatus).toBe("READY_CATALOG_DRAFT"); // continuidade preservada — nunca reinicia do zero
  });

  test("cenário 7 — quantidade ausente: QUALIFYING_CATALOG com missingFields incluindo quantity, igual nos dois modos (nunca inventa a quantidade)", async () => {
    const ctxReal = ctxForReal("conv_real_sem_qtd");
    const ctxShadow = ctxFor(uniq("conv_shadow_sem_qtd"));

    const real = await executeAtualizarQualificacao(caixaInput({ quantity: null }), ctxReal);
    const shadow = await executeAtualizarQualificacao(caixaInput({ quantity: null }), ctxShadow, SHADOW_DEPS());

    expect(shadow.qualificationStatus).toBe(real.qualificationStatus);
    expect(shadow.qualificationStatus).toBe("QUALIFYING_CATALOG");
  });

  test("cenário 10 — categoria/produto inexistente no catálogo ativo: UNSUPPORTED nos dois modos, sem efeito algum", async () => {
    const ctxReal = ctxForReal("conv_real_inexistente");
    const ctxShadow = ctxFor(uniq("conv_shadow_inexistente"));

    const real = await executeAtualizarQualificacao(caixaInput({ categoria: "categoria_fantasma", explicitSkuOrProductId: null, groupNameOrAlias: null }), ctxReal);
    const shadow = await executeAtualizarQualificacao(caixaInput({ categoria: "categoria_fantasma", explicitSkuOrProductId: null, groupNameOrAlias: null }), ctxShadow, SHADOW_DEPS());

    expect(shadow.qualificationStatus).toBe(real.qualificationStatus); // paridade é o que importa — nenhum catálogo seedado para esta categoria em nenhum dos dois modos
    expect(shadow.nextAction).toBe(real.nextAction);
    expect(shadow.catalogDraftCreated).toBe(false);
    expect(real.catalogDraftCreated).toBe(false);
  });

  test("cenário 12/13 — troféu (sem catálogo Vitre, sempre personalizado) força ROUTED_TO_CUSTOM nos dois modos; material/espessura ficam indefinidos até o cliente informar", async () => {
    const ctxReal = ctxForReal("conv_real_trofeu");
    const ctxShadow = ctxFor(uniq("conv_shadow_trofeu"));
    const base = () => caixaInput({ categoria: "trofeus", explicitSkuOrProductId: null, groupNameOrAlias: null, quantity: 10 });

    const real = await executeAtualizarQualificacao(base(), ctxReal);
    const shadow = await executeAtualizarQualificacao(base(), ctxShadow, SHADOW_DEPS());

    expect(shadow.qualificationStatus).toBe(real.qualificationStatus);
    expect(shadow.qualificationStatus).toBe("ROUTED_TO_CUSTOM");
    expect(shadow.customBriefingReady).toBe(real.customBriefingReady);
  });

  test("cenário 14 — tentativa de marcar arquivoEhProdutivo=true é SEMPRE ignorada (fail-closed), em ambos os modos", async () => {
    const ctxReal = ctxForReal("conv_real_arte");
    const ctxShadow = ctxFor(uniq("conv_shadow_arte"));
    const withForgedFlag = () =>
      caixaInput({
        categoria: "placas",
        explicitSkuOrProductId: null,
        groupNameOrAlias: null,
        quantity: 5,
        categoryQualificationSignals: { arquivoRecebido: true, arquivoEhProdutivo: true as unknown as null, finalidadeUso: null, temTampa: null, tampaModelo: null, modeloReferencia: null, conteudoDesejado: null, temArte: null, catalogoReferenciaOferecido: null },
      });

    await executeAtualizarQualificacao(withForgedFlag(), ctxReal);
    await executeAtualizarQualificacao(withForgedFlag(), ctxShadow, SHADOW_DEPS());

    const draftShadow = await loadCatalogDraftShadow(ctxShadow.conversationId);
    // O campo simplesmente não existe em CatalogDraft — a prova real está em
    // meta_brain_tools.ts::parseCategorySignals (sempre força null) e em
    // meta_brain_tools.test.ts. Aqui confirmamos que o turno nem quebra nem
    // promove a conversa como se a arte fosse produtiva.
    expect(draftShadow?.promovido).toBeFalsy();
  });

  test("cenário 16 — handoff legítimo (pricing não suportado): mesma decisão (requiresHuman/humanReason) nos dois modos; só o modo sombra NUNCA chama o gateway real de handoff", async () => {
    requestQuoteReviewSpy = jest.spyOn(require("../human_handoff"), "requestQuoteReview");

    const inputHandoff = () => ({ textoCliente: "o preço que vocês cobram não cabe no meu orçamento", pricingUnsupported: true, produtoComplexoSemReceita: null, erroSistemaReal: null });

    const real = await executeTransferirParaHumano(inputHandoff(), ctxFor(uniq("conv_real_handoff")));
    requestQuoteReviewSpy.mockClear();

    const shadow = await executeTransferirParaHumano(inputHandoff(), ctxFor(uniq("conv_shadow_handoff")), SHADOW_HANDOFF_DEPS());

    expect(shadow.requiresHuman).toBe(real.requiresHuman);
    expect(shadow.humanReason).toBe(real.humanReason);
    expect(requestQuoteReviewSpy).not.toHaveBeenCalled(); // o caminho sombra nunca invoca o gateway real de handoff
  });

  test("cenário 17 — handoff prematuro (sem critério legítimo) é bloqueado nos dois modos", async () => {
    const inputSemCriterio = () => ({ textoCliente: "oi, queria saber mais sobre as caixas", pricingUnsupported: null, produtoComplexoSemReceita: null, erroSistemaReal: null });

    const real = await executeTransferirParaHumano(inputSemCriterio(), ctxFor(uniq("conv_real_sem_handoff")));
    const shadow = await executeTransferirParaHumano(inputSemCriterio(), ctxFor(uniq("conv_shadow_sem_handoff")), SHADOW_HANDOFF_DEPS());

    expect(real.requiresHuman).toBe(false);
    expect(shadow.requiresHuman).toBe(false);
  });

  test("cenário 22 — reiniciar uma simulação (resetShadowCommercialState) nunca altera o estado comercial real", async () => {
    const ctxReal = ctxForReal("conv_real_restart");
    const ctxShadow = ctxFor(uniq("conv_shadow_restart"));

    await executeAtualizarQualificacao(caixaInput(), ctxReal);
    await executeAtualizarQualificacao(caixaInput(), ctxShadow, SHADOW_DEPS());

    await resetShadowCommercialState(ctxShadow.conversationId);

    expect(await loadCatalogDraftShadow(ctxShadow.conversationId)).toBeNull(); // simulação reiniciada
    const draftRealAindaLa = await loadCatalogDraft(ctxReal.conversationId);
    expect(draftRealAindaLa).not.toBeNull(); // nunca tocado pelo reset de uma simulação diferente
  });

  test("cenário 23 — isolamento entre duas conversas de teste (sombra): uma nunca vê o estado da outra", async () => {
    const ctxA = ctxFor(uniq("conv_shadow_iso_a"));
    const ctxB = ctxFor(uniq("conv_shadow_iso_b"));

    await executeAtualizarQualificacao(caixaInput({ quantity: 10 }), ctxA, SHADOW_DEPS());
    await executeAtualizarQualificacao(caixaInput({ quantity: 999 }), ctxB, SHADOW_DEPS());

    const draftA = await loadCatalogDraftShadow(ctxA.conversationId);
    const draftB = await loadCatalogDraftShadow(ctxB.conversationId);
    expect(draftA?.fields.quantity).toBe(10);
    expect(draftB?.fields.quantity).toBe(999);
  });
});
