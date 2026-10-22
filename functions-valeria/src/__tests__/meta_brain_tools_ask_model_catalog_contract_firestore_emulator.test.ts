/**
 * meta_brain_tools_ask_model_catalog_contract_firestore_emulator.test.ts
 * — Fase 3.6H.2 (2026-10-22).
 *
 * Achado real do Piloto 01 (executado com OpenAI real): `ASK_MODEL`
 * devolvia `questionContext: {}` sempre — sem dado real, o LLM inventou
 * 4 nomes de modelo. Correção: `availableModelNames` (nomes REAIS de
 * grupo, só os já confirmados: ativos, da categoria correta, com pelo
 * menos um tamanho operacionalmente mapeado).
 *
 * Cobre, contra o Firestore Emulator real (nunca mock da regra de
 * negócio, igual à convenção de meta_brain_shadow_commercial_parity_
 * firestore_emulator.test.ts): catálogo com modelos disponíveis, catálogo
 * com apenas grupos (sem produto operacional), catálogo vazio, produto/
 * categoria inativo, grupo de outra categoria, pedido explicitamente
 * personalizado, cliente que já informou o modelo, cliente que desconhece
 * o modelo, múltiplas opções disponíveis (teto de segurança), nenhuma
 * opção confiável.
 *
 * Pula automaticamente se FIRESTORE_EMULATOR_HOST não estiver configurado.
 */
const EMULATOR_HOST3 = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL3 = !!EMULATOR_HOST3;
const d = RUN_REAL3 ? describe : describe.skip;

if (!RUN_REAL3) {
  // eslint-disable-next-line no-console
  console.warn("[meta_brain_tools_ask_model_catalog_contract_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("ASK_MODEL.questionContext.availableModelNames — contrato real (Fase 3.6H.2)", () => {
  let admin: typeof import("firebase-admin");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) {
      admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    }
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function ctxFor(from: string) {
    const phoneNumberId = "123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId: "org_teste", phoneNumberId, from };
  }

  async function seedCatalog(categoria: string, grupos: Array<{ catalogGroupId: string; nome: string; aliases?: string[]; tamanhos: unknown[] }>, ativo = true) {
    await admin
      .firestore()
      .collection("valeria_catalogos")
      .doc(categoria)
      .set({ categoria, titulo: categoria, urlCatalogo: null, sourcePdf: null, ativo, version: 1, validUntil: null, grupos });
  }

  async function deleteCatalog(categoria: string) {
    await admin.firestore().collection("valeria_catalogos").doc(categoria).delete();
  }

  test("1. Catálogo com modelos disponíveis — availableModelNames traz os nomes REAIS dos grupos com produto operacional", async () => {
    const categoria = uniq("cat_com_modelos");
    await seedCatalog(categoria, [
      { catalogGroupId: "g1", nome: "Caixa com tampa de correr", tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, vitreProductId: "p1", vitreProductSku: "SKU1" }] },
      { catalogGroupId: "g2", nome: "Caixa monobloco", tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, vitreProductId: "p2", vitreProductSku: "SKU2" }] },
    ]);
    try {
      const { executeTool } = require("../meta_brain_tools");
      const result = await executeTool("atualizar_qualificacao", { categoria }, ctxFor(uniq("conv_com_modelos")));
      expect(result.data.nextAction).toBe("ASK_MODEL");
      expect(result.data.questionContext.availableModelNames).toEqual(["Caixa com tampa de correr", "Caixa monobloco"]);
    } finally {
      await deleteCatalog(categoria);
    }
  });

  test("2. Catálogo com apenas grupos (zero tamanhos — modelo conhecido, sem produto operacional) — NUNCA aparece em availableModelNames", async () => {
    const categoria = uniq("cat_so_grupos");
    await seedCatalog(categoria, [
      { catalogGroupId: "g1", nome: "Caixa com tampa de correr", tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, vitreProductId: "p1", vitreProductSku: "SKU1" }] },
      { catalogGroupId: "g2", nome: "Caixa Veludo (sem SKU ainda)", tamanhos: [] },
    ]);
    try {
      const { executeTool } = require("../meta_brain_tools");
      const result = await executeTool("atualizar_qualificacao", { categoria }, ctxFor(uniq("conv_so_grupos")));
      expect(result.data.questionContext.availableModelNames).toEqual(["Caixa com tampa de correr"]);
      expect(result.data.questionContext.availableModelNames).not.toContain("Caixa Veludo (sem SKU ainda)");
    } finally {
      await deleteCatalog(categoria);
    }
  });

  test("3. Catálogo vazio (nenhuma config para a categoria) — availableModelNames é lista vazia, nunca inventado", async () => {
    const categoria = uniq("cat_vazia_nunca_existiu");
    const { executeTool } = require("../meta_brain_tools");
    const result = await executeTool("atualizar_qualificacao", { categoria }, ctxFor(uniq("conv_vazia")));
    expect(result.data.nextAction).toBe("ASK_MODEL");
    expect(result.data.questionContext.availableModelNames).toEqual([]);
  });

  test("4. Categoria/produto inativo (ativo:false) — tratado como catálogo vazio, nunca usa dado de uma config desativada", async () => {
    const categoria = uniq("cat_inativa");
    await seedCatalog(categoria, [{ catalogGroupId: "g1", nome: "Caixa Desativada", tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, vitreProductId: "p1", vitreProductSku: "SKU1" }] }], false);
    try {
      const { executeTool } = require("../meta_brain_tools");
      const result = await executeTool("atualizar_qualificacao", { categoria }, ctxFor(uniq("conv_inativa")));
      expect(result.data.questionContext.availableModelNames).toEqual([]);
      expect(result.data.questionContext.availableModelNames).not.toContain("Caixa Desativada");
    } finally {
      await deleteCatalog(categoria);
    }
  });

  test("5. Grupo de outra categoria — quando a categoria ainda não foi identificada (null), availableModelNames NUNCA mistura grupos de categorias diferentes", async () => {
    const catA = uniq("cat_a");
    const catB = uniq("cat_b");
    await seedCatalog(catA, [{ catalogGroupId: "ga", nome: "Modelo da categoria A", tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, vitreProductId: "pa", vitreProductSku: "SKUA" }] }]);
    await seedCatalog(catB, [{ catalogGroupId: "gb", nome: "Modelo da categoria B", tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, vitreProductId: "pb", vitreProductSku: "SKUB" }] }]);
    try {
      const { executeTool } = require("../meta_brain_tools");
      // Nenhuma `categoria` informada — getAllActiveCatalogConfigs() devolveria grupos de A e B misturados se não houvesse a proteção.
      const result = await executeTool("atualizar_qualificacao", {}, ctxFor(uniq("conv_sem_categoria")));
      expect(result.data.questionContext.availableModelNames).toBeNull();
    } finally {
      await deleteCatalog(catA);
      await deleteCatalog(catB);
    }
  });

  test("6. Pedido explicitamente personalizado — nunca chega a ASK_MODEL (roteado para personalizado), availableModelNames é irrelevante aqui", async () => {
    const categoria = uniq("cat_personalizado");
    await seedCatalog(categoria, [{ catalogGroupId: "g1", nome: "Modelo Catálogo", tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, vitreProductId: "p1", vitreProductSku: "SKU1" }] }]);
    try {
      const { executeTool } = require("../meta_brain_tools");
      const result = await executeTool("atualizar_qualificacao", { categoria, customerExplicitlyRequestsCustom: true }, ctxFor(uniq("conv_personalizado")));
      expect(result.data.nextAction).not.toBe("ASK_MODEL");
    } finally {
      await deleteCatalog(categoria);
    }
  });

  test("7. Cliente que já informou o modelo (groupNameOrAlias casa com um grupo real) — avança para ASK_SIZE com o groupName REAL, nunca repete ASK_MODEL", async () => {
    const categoria = uniq("cat_modelo_informado");
    await seedCatalog(categoria, [{ catalogGroupId: "g1", nome: "Caixa com tampa de correr", aliases: ["tampa de correr"], tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, vitreProductId: "p1", vitreProductSku: "SKU1" }] }]);
    try {
      const { executeTool } = require("../meta_brain_tools");
      const result = await executeTool("atualizar_qualificacao", { categoria, groupNameOrAlias: "tampa de correr" }, ctxFor(uniq("conv_modelo_informado")));
      expect(result.data.nextAction).toBe("ASK_SIZE");
      expect(result.data.questionContext.groupName).toBe("Caixa com tampa de correr");
    } finally {
      await deleteCatalog(categoria);
    }
  });

  test("8. Cliente que desconhece o modelo (nenhum sinal de grupo) — ASK_MODEL com a lista real completa, para a Valéria apresentar/perguntar", async () => {
    const categoria = uniq("cat_cliente_nao_sabe");
    await seedCatalog(categoria, [{ catalogGroupId: "g1", nome: "Caixa Simples", tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, vitreProductId: "p1", vitreProductSku: "SKU1" }] }]);
    try {
      const { executeTool } = require("../meta_brain_tools");
      const result = await executeTool("atualizar_qualificacao", { categoria }, ctxFor(uniq("conv_cliente_nao_sabe")));
      expect(result.data.nextAction).toBe("ASK_MODEL");
      expect(result.data.questionContext.availableModelNames).toEqual(["Caixa Simples"]);
    } finally {
      await deleteCatalog(categoria);
    }
  });

  test("9. Múltiplas opções disponíveis — teto de segurança: nunca mais de 10 nomes repassados ao LLM de uma vez", async () => {
    const categoria = uniq("cat_muitas_opcoes");
    const grupos = Array.from({ length: 15 }, (_, i) => ({
      catalogGroupId: `g${i}`,
      nome: `Modelo ${i}`,
      tamanhos: [{ tamanho: "M", larguraCm: 15, alturaCm: 20, vitreProductId: `p${i}`, vitreProductSku: `SKU${i}` }],
    }));
    await seedCatalog(categoria, grupos);
    try {
      const { executeTool } = require("../meta_brain_tools");
      const result = await executeTool("atualizar_qualificacao", { categoria }, ctxFor(uniq("conv_muitas_opcoes")));
      expect(result.data.questionContext.availableModelNames.length).toBeLessThanOrEqual(10);
    } finally {
      await deleteCatalog(categoria);
    }
  });

  test("10. Nenhuma opção confiável (catálogo existe, mas todos os grupos são só 'conhecidos', sem produto) — availableModelNames vazio, nunca um fallback inventado", async () => {
    const categoria = uniq("cat_nenhuma_confiavel");
    await seedCatalog(categoria, [
      { catalogGroupId: "g1", nome: "Modelo Só Catálogo A", tamanhos: [] },
      { catalogGroupId: "g2", nome: "Modelo Só Catálogo B", tamanhos: [] },
    ]);
    try {
      const { executeTool } = require("../meta_brain_tools");
      const result = await executeTool("atualizar_qualificacao", { categoria }, ctxFor(uniq("conv_nenhuma_confiavel")));
      expect(result.data.questionContext.availableModelNames).toEqual([]);
    } finally {
      await deleteCatalog(categoria);
    }
  });
});
