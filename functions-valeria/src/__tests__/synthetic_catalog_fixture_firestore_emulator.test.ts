/**
 * synthetic_catalog_fixture_firestore_emulator.test.ts — Fase 3.6I
 * (2026-10-22).
 *
 * Prova, contra o Firestore Emulator real: (1) o catálogo sintético
 * respeita os schemas reais (`validateCatalogConfig` + shape de
 * `vitre_produtos`); (2) os 6 cenários pedidos funcionam ponta a ponta
 * via `executeTool("atualizar_qualificacao", ...)`, sem mock de regra
 * de negócio. Pula automaticamente se FIRESTORE_EMULATOR_HOST não
 * estiver configurado.
 */
import { validateCatalogConfig } from "../catalog";
import { buildSyntheticCaixaCatalogConfig, buildSyntheticVitreProdutos, SYNTHETIC_CATEGORIA, SYNTHETIC_MARKER, SYNTHETIC_IDS } from "../synthetic_catalog_fixture";

const EMULATOR_HOST5 = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL5 = !!EMULATOR_HOST5;
const d = RUN_REAL5 ? describe : describe.skip;

if (!RUN_REAL5) {
  // eslint-disable-next-line no-console
  console.warn("[synthetic_catalog_fixture_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

describe("buildSyntheticCaixaCatalogConfig — conformidade com o schema real (nunca precisa do Emulator)", () => {
  test("validateCatalogConfig (o MESMO validador real) aprova a config sintética sem nenhum issue", () => {
    const issues = validateCatalogConfig(buildSyntheticCaixaCatalogConfig());
    expect(issues).toEqual([]);
  });

  test("usa a categoria REAL 'caixas' — nunca uma categoria inventada", () => {
    expect(buildSyntheticCaixaCatalogConfig().categoria).toBe(SYNTHETIC_CATEGORIA);
    expect(SYNTHETIC_CATEGORIA).toBe("caixas");
  });

  test("todo nome de grupo/produto carrega o marcador [TESTE] — nunca parecido com produto real", () => {
    const config = buildSyntheticCaixaCatalogConfig();
    for (const grupo of config.grupos) {
      expect(grupo.nome).toContain(SYNTHETIC_MARKER);
    }
    for (const produto of buildSyntheticVitreProdutos()) {
      expect(produto.nome).toContain(SYNTHETIC_MARKER);
      expect(produto.sku).toMatch(/^SINT-TESTE-/);
    }
  });

  test("grupo 'sem SKU operacional' tem tamanhos:[] (CATALOG_KNOWN_NO_OPERATIONAL_MATCH), validador aceita (grupo com 0 tamanhos é válido de propósito)", () => {
    const config = buildSyntheticCaixaCatalogConfig();
    const grupoSemSku = config.grupos.find((g) => g.catalogGroupId === SYNTHETIC_IDS.grupoSemSku);
    expect(grupoSemSku?.tamanhos).toEqual([]);
  });
});

d("catálogo sintético — 6 cenários pedidos, Firestore Emulator real (Fase 3.6I)", () => {
  let admin: typeof import("firebase-admin");

  beforeAll(async () => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) {
      admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    }
    const { seedSyntheticCaixaCatalog } = require("../synthetic_catalog_fixture");
    const result = await seedSyntheticCaixaCatalog();
    if (!result.ok) throw new Error(`seedSyntheticCaixaCatalog falhou: ${JSON.stringify(result)}`);
  });

  afterAll(async () => {
    const { clearSyntheticCaixaCatalog } = require("../synthetic_catalog_fixture");
    await clearSyntheticCaixaCatalog();
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function ctxFor(from: string) {
    const phoneNumberId = "123";
    return { conversationId: `${phoneNumberId}__${from}`, organizationId: "org_teste", phoneNumberId, from };
  }

  test("1. Produto de catálogo elegível — groupNameOrAlias casa, grupo com 1 tamanho resolve o produto sintético direto (nunca inventado)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_sint_elegivel"));
    const result = await executeTool("atualizar_qualificacao", { categoria: SYNTHETIC_CATEGORIA, groupNameOrAlias: "modelo elegivel sintetico" }, context);
    expect(result.ok).toBe(true);
    // Grupo com exatamente 1 tamanho resolve direto (regra "7b" de
    // product_resolution.ts) — a próxima pergunta já é sobre quantidade,
    // citando o nome do produto sintético real.
    expect(result.data.nextAction).toBe("ASK_QUANTITY");
    expect(result.data.questionContext.productName).toBe(`${SYNTHETIC_MARKER} Modelo Elegível M`);
  });

  test("2. Grupo com tamanhos diferentes — availableModelNames inclui o grupo real; citar a dimensão exata de um tamanho resolve o SKU sintético correto", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_sint_tamanhos"));
    const semModelo = await executeTool("atualizar_qualificacao", { categoria: SYNTHETIC_CATEGORIA }, context);
    expect(semModelo.data.questionContext.availableModelNames).toContain(`${SYNTHETIC_MARKER} Modelo Vários Tamanhos`);

    // Tamanho "P" sintético = 15x10cm (ver synthetic_catalog_fixture.ts) — dimensão exata resolve o SKU certo.
    const comModelo = await executeTool(
      "atualizar_qualificacao",
      { categoria: SYNTHETIC_CATEGORIA, groupNameOrAlias: `${SYNTHETIC_MARKER.toLowerCase()} modelo vários tamanhos`, customDimensions: { larguraCm: 15, alturaCm: 10 } },
      context
    );
    expect(comModelo.ok).toBe(true);
    expect(comModelo.data.questionContext.productName).toBe(`${SYNTHETIC_MARKER} Modelo Vários Tamanhos P`);
  });

  test("3. Grupo sem SKU operacional — NUNCA aparece em availableModelNames, resolução vira QUALIFYING_CATALOG_UNMAPPED/READY_FOR_PRODUCT_MAPPING_REVIEW quando citado diretamente (nunca READY_CATALOG_DRAFT)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_sint_sem_sku"));
    const semModelo = await executeTool("atualizar_qualificacao", { categoria: SYNTHETIC_CATEGORIA }, context);
    expect(semModelo.data.questionContext.availableModelNames).not.toContain(`${SYNTHETIC_MARKER} Modelo Sem SKU Operacional`);

    const citado = await executeTool("atualizar_qualificacao", { categoria: SYNTHETIC_CATEGORIA, groupNameOrAlias: `${SYNTHETIC_MARKER.toLowerCase()} modelo sem sku`, quantity: 2 }, context);
    expect(citado.data.qualificationStatus).not.toBe("READY_CATALOG_DRAFT");
    expect(["QUALIFYING_CATALOG_UNMAPPED", "READY_FOR_PRODUCT_MAPPING_REVIEW"]).toContain(citado.data.qualificationStatus);
  });

  test("4. Produto inativo — citar o modelo e o tamanho único (M) NUNCA resulta em EXACT_CATALOG_MATCH (revalidação real rejeita)", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_sint_inativo"));
    const result = await executeTool("atualizar_qualificacao", { categoria: SYNTHETIC_CATEGORIA, groupNameOrAlias: `${SYNTHETIC_MARKER.toLowerCase()} modelo produto inativo` }, context);
    expect(result.ok).toBe(true);
    // Único tamanho (M) do grupo é resolvido automaticamente (regra "7b"
    // de product_resolution.ts) — mas o produto está inativo, então a
    // revalidação real (meta_brain_tools.ts, usando vitre_produtos de
    // verdade) rejeita o match.
    expect(result.data.qualificationStatus).not.toBe("READY_CATALOG_DRAFT");
  });

  test("5. Pedido explicitamente personalizado — ignora o catálogo sintético disponível, vai para ROUTED_TO_CUSTOM", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_sint_personalizado"));
    const result = await executeTool(
      "atualizar_qualificacao",
      { categoria: SYNTHETIC_CATEGORIA, customerExplicitlyRequestsCustom: true, quantity: 3, customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 } },
      context
    );
    expect(result.data.qualificationStatus).toBe("ROUTED_TO_CUSTOM");
  });

  test("6. Nenhum produto correspondente — dimensão que não bate com nenhum tamanho sintético vira personalização, nunca um match inventado", async () => {
    const { executeTool } = require("../meta_brain_tools");
    const context = ctxFor(uniq("conv_sint_sem_match"));
    const result = await executeTool(
      "atualizar_qualificacao",
      { categoria: SYNTHETIC_CATEGORIA, groupNameOrAlias: "modelo elegivel sintetico", customDimensions: { larguraCm: 999, alturaCm: 999, profundidadeCm: 999 } },
      context
    );
    expect(result.ok).toBe(true);
    expect(result.data.qualificationStatus).not.toBe("READY_CATALOG_DRAFT");
  });

  test("Nunca mistura dados sintéticos com produção — os produtos sintéticos SÓ existem sob os ids SINT_/sint_ marcados", async () => {
    const snap = await admin.firestore().collection("vitre_produtos").get();
    const idsSinteticos = new Set(Object.values(SYNTHETIC_IDS));
    for (const doc of snap.docs) {
      const nome = (doc.data() as { nome?: string }).nome ?? "";
      if (nome.includes(SYNTHETIC_MARKER)) {
        expect(idsSinteticos.has(doc.id as never)).toBe(true);
      }
    }
  });
});
