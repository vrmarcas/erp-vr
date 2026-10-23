/**
 * meta_brain_tools_catalog_draft_istest_firestore_emulator.test.ts —
 * Implantação Controlada, Etapa 5AG (2026-10-23).
 *
 * ACHADO REAL (Etapas 5AF/5AG): `executeAtualizarQualificacao`
 * (meta_brain_tools.ts) criava `valeria_catalog_drafts` novos com
 * `isTest` SEMPRE `false` (hardcoded), mesmo quando o atendimento real
 * já era `isTeste:true` — divergência observada numa sessão sintética
 * real publicada (Etapa 5AF). Esse `isTest` falso propaga, pelo próprio
 * draft (`mergeSignalsIntoDraft` espalha `...draft` a cada turno), para
 * `prepareCustomQuote({isTest: draftAtualizado.isTest})` e para o patch
 * de `TechnicalBriefing` (`buildCustomTechnicalBriefingPatch({isTest:
 * draftAtualizado.isTest})`) — ou seja, uma conversa sintética via Meta
 * sempre era tratada como comercial REAL nesses dois pontos. Corrigido
 * em `deriveIsTestDoAtendimentoMetaReal`, que lê o `isTeste` do
 * atendimento REAL já resolvido pela ponte de identidade (nunca do
 * `conversationId` cru, nunca de um argumento do cliente/LLM).
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_brain_tools_catalog_draft_istest_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("executeAtualizarQualificacao — derivação correta de isTest do atendimento real (Etapa 5AG)", () => {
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
  function ctxFor(from: string) {
    const phoneNumberId = "123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId: "org_teste_5ag", phoneNumberId, from };
  }

  test("1. Atendimento sintético (novo, ambiente homologacao) gera draft com isTest:true", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadCatalogDraft } = require("../catalog_draft");
    const context = ctxFor(uniq("conv_sintetico"));

    const result = await executeTool("atualizar_qualificacao", { categoria: "placas" }, context);
    expect(result.ok).toBe(true);

    const { atendimentoIdForMeta, ATENDIMENTOS_COL } = require("../meta_identity_bridge");
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
    const atd = (await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get()).data();
    expect(atd?.isTeste).toBe(true); // ambiente homologacao — resolveOrCreateIdentity sempre cria isTeste:true aqui.

    const draft = await loadCatalogDraft(context.conversationId);
    expect(draft).not.toBeNull();
    expect(draft!.isTest).toBe(true); // 1. ACHADO corrigido — antes seria sempre false.
  });

  test("2. Atendimento pré-existente com isTeste:false (simulando um atendimento real) preserva isTest:false no draft novo — nunca inventa true", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadCatalogDraft } = require("../catalog_draft");
    const { atendimentoIdForMeta, ATENDIMENTOS_COL } = require("../meta_identity_bridge");
    const from = uniq("5511900030001_real");
    const context = ctxFor(from);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);

    // Pré-existe um atendimento REAL (isTeste:false) — resolveOrCreateIdentity
    // nunca sobrescreve isTeste de um doc já existente (mesmo comportamento
    // já comprovado em outras suítes, ex. cia_local_simulation).
    await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).set({
      id: atendimentoId, isTeste: false, channel: "whatsapp_meta", modoAtendimento: "valeria",
      organizationId: context.organizationId, providerConversationId: context.conversationId,
      createdAt: Date.now(), updatedAt: Date.now(),
    });

    const result = await executeTool("atualizar_qualificacao", { categoria: "caixas" }, context);
    expect(result.ok).toBe(true);

    const draft = await loadCatalogDraft(context.conversationId);
    expect(draft).not.toBeNull();
    expect(draft!.isTest).toBe(false); // 2. comportamento de atendimento real preservado.
  });

  test("3. Cliente não consegue forjar isTest — 'isTest' nunca é uma chave aceita nos argumentos da ferramenta", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadCatalogDraft } = require("../catalog_draft");
    const { atendimentoIdForMeta, ATENDIMENTOS_COL } = require("../meta_identity_bridge");
    const from = uniq("5511900030002_real");
    const context = ctxFor(from);
    const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);

    await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).set({
      id: atendimentoId, isTeste: false, channel: "whatsapp_meta", modoAtendimento: "valeria",
      organizationId: context.organizationId, providerConversationId: context.conversationId,
      createdAt: Date.now(), updatedAt: Date.now(),
    });

    // Tentativa de injeção via argumento extra não documentado — simula um
    // LLM comprometido/payload malicioso tentando declarar isTest:true.
    const result = await executeTool("atualizar_qualificacao", { categoria: "caixas", isTest: true } as never, context);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_ERROR"); // assertOnlyKnownKeys rejeita a chave desconhecida.

    const draft = await loadCatalogDraft(context.conversationId);
    expect(draft).toBeNull(); // nada foi criado — a tentativa nunca teve efeito algum.
  });

  test("4. Alterações posteriores (2º turno) preservam a classificação isTest já definida no 1º turno", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const { loadCatalogDraft } = require("../catalog_draft");
    const context = ctxFor(uniq("conv_sintetico_2turnos"));

    const r1 = await executeTool("atualizar_qualificacao", { categoria: "placas" }, context);
    expect(r1.ok).toBe(true);
    const draft1 = await loadCatalogDraft(context.conversationId);
    expect(draft1!.isTest).toBe(true);

    const r2 = await executeTool("atualizar_qualificacao", { quantity: 3 }, context);
    expect(r2.ok).toBe(true);
    const draft2 = await loadCatalogDraft(context.conversationId);
    expect(draft2!.isTest).toBe(true); // 4. nunca re-derivado/perdido no 2º turno — mergeSignalsIntoDraft espalha ...draft.
    expect(draft2!.fields.quantity).toBe(3);
  });

  test("5. Identidade não resolvida (ambiente indeterminado) nunca fabrica isTest:true — cai para false, fail-closed", async () => {
    const { executeAtualizarQualificacao, REAL_ATUALIZAR_QUALIFICACAO_DEPS } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_identidade_nao_resolvida"));
    const depsComIdentidadeFalha = {
      ...REAL_ATUALIZAR_QUALIFICACAO_DEPS,
      resolveHandoffIdentity: async () => ({ ok: false, reason: "MISSING_FIELD" }),
    };
    const output = await executeAtualizarQualificacao({ categoria: "placas" } as never, context, depsComIdentidadeFalha);
    expect(output).toBeDefined();
    const { loadCatalogDraft } = require("../catalog_draft");
    const draft = await loadCatalogDraft(context.conversationId);
    expect(draft!.isTest).toBe(false); // fail-closed — nunca assume true sem identidade resolvida.
  });
});
