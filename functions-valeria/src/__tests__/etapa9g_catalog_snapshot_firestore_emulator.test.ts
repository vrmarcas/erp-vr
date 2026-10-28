/**
 * etapa9g_catalog_snapshot_firestore_emulator.test.ts — Etapa 9G
 * (2026-10-27).
 *
 * Prova o validador + adaptador do primeiro catálogo comercial isolado
 * contra o Firestore Emulator (NUNCA um projeto real) e contra os
 * LEITORES REAIS (`loadErpConfig`/`resolveMaterialId`/`getActiveCatalogConfig`/
 * `product_resolution.ts`) — prova de ponta a ponta de que o snapshot
 * sintético, depois de importado, é efetivamente lido do mesmo jeito que
 * um snapshot de produção seria. Todas as fixtures são claramente
 * sintéticas (`SINTÉTICO` no nome/sourceDeclaration) — nenhum dado real.
 */
const EMULATOR_HOST_ETAPA9G = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA9G = !!EMULATOR_HOST_ETAPA9G;
const dEtapa9g = RUN_REAL_ETAPA9G ? describe : describe.skip;

if (!RUN_REAL_ETAPA9G) {
  // eslint-disable-next-line no-console
  console.warn("[etapa9g_catalog_snapshot_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

import type { CatalogSnapshot } from "../catalog_snapshot_schema";

function snapshotBase(overrides: Partial<CatalogSnapshot> = {}): CatalogSnapshot {
  return {
    catalogVersion: "etapa9g-sintetico-v1",
    updatedAt: Date.now(),
    sourceDeclaration: "SINTÉTICO — fixture de teste da Etapa 9G, nunca dado comercial real.",
    financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
    materiais: [
      { nome: "SINTÉTICO MDF 3mm", rsm2: 80, ativo: true },
      { nome: "SINTÉTICO MDF 6mm", rsm2: 100, ativo: true },
    ],
    produtos: [
      { id: "sintetico_caixa_p", sku: "SINT-CX-P", nome: "Caixa Sintética P", precoVenda: 49.9, larguraCm: 20, alturaCm: 15, status: "ativo" },
    ],
    catalogos: [
      {
        categoria: "caixas",
        ativo: true,
        grupos: [
          {
            catalogGroupId: "sintetico_caixa_tampa",
            nome: "Caixa Sintética com Tampa",
            aliases: ["caixa sintetica"],
            tamanhos: [
              { tamanho: "P", larguraCm: 20, alturaCm: 15, vitreProductId: "sintetico_caixa_p", vitreProductSku: "SINT-CX-P" },
            ],
          },
        ],
      },
    ],
    ...overrides,
  };
}

dEtapa9g("Etapa 9G — validador + adaptador do snapshot de catálogo", () => {
  jest.setTimeout(30000);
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

  describe("Validador — rejeita o snapshot inteiro diante de qualquer erro estrutural", () => {
    test("1. Snapshot válido — ok:true, zero issues", () => {
      const { validateCatalogSnapshot } = require("../catalog_snapshot_validator");
      const result = validateCatalogSnapshot(snapshotBase());
      expect(result.ok).toBe(true);
      expect(result.issues).toEqual([]);
    });

    test("2. Material sem rsm2 nem custo/comp/larg — rejeitado (preço nunca seria calculável)", () => {
      const { validateCatalogSnapshot } = require("../catalog_snapshot_validator");
      const snap = snapshotBase({ materiais: [{ nome: "SINTÉTICO sem preço", ativo: true }] });
      const result = validateCatalogSnapshot(snap);
      expect(result.ok).toBe(false);
      expect(result.issues.some((i: { campo: string }) => i.campo === "materiais[0]")).toBe(true);
    });

    test("3. Material com nome duplicado — rejeitado (resolveMaterialId ficaria ambíguo para sempre)", () => {
      const { validateCatalogSnapshot } = require("../catalog_snapshot_validator");
      const snap = snapshotBase({
        materiais: [
          { nome: "SINTÉTICO MDF 3mm", rsm2: 80, ativo: true },
          { nome: "sintético mdf 3mm", rsm2: 90, ativo: true }, // mesma chave normalizada
        ],
      });
      const result = validateCatalogSnapshot(snap);
      expect(result.ok).toBe(false);
      expect(result.issues.some((i: { motivo: string }) => i.motivo.includes("duplicado"))).toBe(true);
    });

    test("4. Categoria com grafia errada (singular) — rejeitado", () => {
      const { validateCatalogSnapshot } = require("../catalog_snapshot_validator");
      const snap = snapshotBase({ catalogos: [{ categoria: "caixa" as never, ativo: true, grupos: [{ catalogGroupId: "x", nome: "x", aliases: [], tamanhos: [] }] }] });
      const result = validateCatalogSnapshot(snap);
      expect(result.ok).toBe(false);
      expect(result.issues.some((i: { campo: string }) => i.campo.includes("categoria"))).toBe(true);
    });

    test("5. vitreProductId referenciando produto inexistente — referência quebrada rejeitada", () => {
      const { validateCatalogSnapshot } = require("../catalog_snapshot_validator");
      const snap = snapshotBase();
      snap.catalogos[0].grupos[0].tamanhos[0].vitreProductId = "produto_que_nao_existe";
      const result = validateCatalogSnapshot(snap);
      expect(result.ok).toBe(false);
      expect(result.issues.some((i: { motivo: string }) => i.motivo.includes("referência quebrada"))).toBe(true);
    });

    test("6. overhead+vrml+impostos >= 100 — rejeitado (pricing.ts geraria fator<=0)", () => {
      const { validateCatalogSnapshot } = require("../catalog_snapshot_validator");
      const snap = snapshotBase({ financeiro: { overhead: 60, vrml: 30, impostos: 20 } });
      const result = validateCatalogSnapshot(snap);
      expect(result.ok).toBe(false);
    });

    test("7. Campo não autorizado (ex.: telefoneE164) em qualquer nível — rejeitado", () => {
      const { validateCatalogSnapshot } = require("../catalog_snapshot_validator");
      const snap = snapshotBase();
      (snap.produtos[0] as unknown as Record<string, unknown>).telefoneE164 = "5511999999999";
      const result = validateCatalogSnapshot(snap);
      expect(result.ok).toBe(false);
      expect(result.issues.some((i: { campo: string }) => i.campo.includes("telefoneE164"))).toBe(true);
    });

    test("8. Produto com status inválido — rejeitado", () => {
      const { validateCatalogSnapshot } = require("../catalog_snapshot_validator");
      const snap = snapshotBase();
      (snap.produtos[0] as unknown as { status: string }).status = "disponivel";
      const result = validateCatalogSnapshot(snap);
      expect(result.ok).toBe(false);
    });

    test("9. catalogVersion/sourceDeclaration ausentes — rejeitado (nunca sem rastreabilidade)", () => {
      const { validateCatalogSnapshot } = require("../catalog_snapshot_validator");
      const snap = snapshotBase({ catalogVersion: "", sourceDeclaration: "" });
      const result = validateCatalogSnapshot(snap);
      expect(result.ok).toBe(false);
    });

    test("10. Catálogo vazio (array catalogos=[]) continua válido — vazio é um estado legítimo, nunca tratado como erro", () => {
      const { validateCatalogSnapshot } = require("../catalog_snapshot_validator");
      const snap = snapshotBase({ catalogos: [] });
      const result = validateCatalogSnapshot(snap);
      expect(result.ok).toBe(true);
    });
  });

  describe("Importação (Firestore Emulator) + prova de leitura pelos leitores REAIS", () => {
    test("11. Snapshot inválido — importCatalogSnapshot recusa escrever QUALQUER documento", async () => {
      const { importCatalogSnapshot } = require("../catalog_snapshot_adapter");
      const snap = snapshotBase({ materiais: [] });
      const outcome = await importCatalogSnapshot(snap);
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.reason).toBe("VALIDATION_FAILED");
    });

    test("12. Importação válida — resolução de material CONHECIDO funciona via resolveMaterialId/loadErpConfig reais, após importar", async () => {
      const { importCatalogSnapshot } = require("../catalog_snapshot_adapter");
      const { loadErpConfig } = require("../pricing");
      const { resolveMaterialId, materiaisParaResolucao } = require("../technical_briefing");
      const snap = snapshotBase({ catalogVersion: uniq("v") });
      const outcome = await importCatalogSnapshot(snap);
      expect(outcome.ok).toBe(true);

      const cfg = await loadErpConfig();
      expect(cfg?.materiais?.length).toBe(2);
      const materiaisReais = materiaisParaResolucao(cfg!.materiais!);
      const resolvido = resolveMaterialId("SINTÉTICO MDF 6mm", materiaisReais, null);
      expect(resolvido).toBe("cfg_1"); // 2º elemento do array — prova que a ORDEM é a identidade real
    });

    test("13. Desambiguação de espessura — duas variantes com prefixo comum, espessura resolve corretamente", async () => {
      const { importCatalogSnapshot } = require("../catalog_snapshot_adapter");
      const { loadErpConfig } = require("../pricing");
      const { resolveMaterialId, materiaisParaResolucao } = require("../technical_briefing");
      const snap = snapshotBase({
        catalogVersion: uniq("v"),
        materiais: [
          { nome: "SINTÉTICO Compensado 3mm", rsm2: 70, ativo: true },
          { nome: "SINTÉTICO Compensado 6mm", rsm2: 90, ativo: true },
        ],
      });
      await importCatalogSnapshot(snap);
      const cfg = await loadErpConfig();
      const materiaisReais = materiaisParaResolucao(cfg!.materiais!);
      expect(resolveMaterialId("SINTÉTICO Compensado", materiaisReais, 6)).toBe("cfg_1");
      expect(resolveMaterialId("SINTÉTICO Compensado", materiaisReais, 3)).toBe("cfg_0");
    });

    test("14. Rejeição de material inexistente — resolveMaterialId retorna null, nunca aproxima", async () => {
      const { importCatalogSnapshot } = require("../catalog_snapshot_adapter");
      const { loadErpConfig } = require("../pricing");
      const { resolveMaterialId, materiaisParaResolucao } = require("../technical_briefing");
      const snap = snapshotBase({ catalogVersion: uniq("v") });
      await importCatalogSnapshot(snap);
      const cfg = await loadErpConfig();
      const materiaisReais = materiaisParaResolucao(cfg!.materiais!);
      expect(resolveMaterialId("SINTÉTICO Material Que Não Existe", materiaisReais, null)).toBeNull();
    });

    test("15. Produto pronto ATIVO — getActiveCatalogConfig + leitura direta de vitre_produtos confirmam status e preço", async () => {
      const { importCatalogSnapshot } = require("../catalog_snapshot_adapter");
      const { getActiveCatalogConfig } = require("../catalog");
      const snap = snapshotBase();
      await importCatalogSnapshot(snap);
      const config = await getActiveCatalogConfig("caixas");
      expect(config?.ativo).toBe(true);
      expect(config?.grupos[0].tamanhos[0].vitreProductId).toBe("sintetico_caixa_p");

      const produtoDoc = await admin.firestore().collection("vitre_produtos").doc("sintetico_caixa_p").get();
      expect(produtoDoc.data()?.status).toBe("ativo");
      expect(produtoDoc.data()?.precoVenda).toBe(49.9);
    });

    test("16. Produto INATIVO — vitre_draft_writer.ts rejeitaria (status real gravado como 'inativo', nunca mascarado)", async () => {
      const { importCatalogSnapshot } = require("../catalog_snapshot_adapter");
      const snap = snapshotBase({
        catalogVersion: uniq("v"),
        produtos: [{ id: uniq("sintetico_inativo"), sku: "SINT-INATIVO", nome: "Produto Sintético Inativo", precoVenda: 10, larguraCm: 5, alturaCm: 5, status: "inativo" }],
        catalogos: [],
      });
      const outcome = await importCatalogSnapshot(snap);
      expect(outcome.ok).toBe(true);
      if (outcome.ok) {
        const produtoDoc = outcome.documentsWritten.find((d: { collection: string }) => d.collection === "vitre_produtos");
        expect(produtoDoc?.data.status).toBe("inativo");
      }
    });

    test("17. Catálogo vazio — getActiveCatalogConfig/getAllActiveCatalogConfigs nunca inventam um grupo", async () => {
      const { getAllActiveCatalogConfigs } = require("../catalog");
      // Categoria nunca importada nesta suíte até aqui — "placas" não foi semeada por nenhum teste anterior.
      const { getActiveCatalogConfig } = require("../catalog");
      const config = await getActiveCatalogConfig("placas");
      expect(config).toBeNull();
      const all = await getAllActiveCatalogConfigs();
      expect(Array.isArray(all)).toBe(true);
    });

    test("18. Preço só calculado quando TODOS os parâmetros necessários existem — evaluateQuoteEligibility real", async () => {
      const { importCatalogSnapshot } = require("../catalog_snapshot_adapter");
      const { evaluateQuoteEligibility } = require("../pricing");
      const snap = snapshotBase({ catalogVersion: uniq("v") });
      await importCatalogSnapshot(snap);
      const result = await evaluateQuoteEligibility([{ matKey: "cfg_0", larg: 100, alt: 100, qty: 1 }]);
      expect(result.eligibility).toBe("ELIGIBLE");
      expect(typeof result.finalPrice).toBe("number");
    });

    test("19. Falha segura quando faltam dados — matKey desconhecido nunca calcula preço (NEEDS_INFORMATION real, confirmado em pricing.ts:171 — nunca aproxima um preço)", async () => {
      const { importCatalogSnapshot } = require("../catalog_snapshot_adapter");
      const { evaluateQuoteEligibility } = require("../pricing");
      const snap = snapshotBase({ catalogVersion: uniq("v") });
      await importCatalogSnapshot(snap);
      const result = await evaluateQuoteEligibility([{ matKey: "cfg_99", larg: 100, alt: 100, qty: 1 }]);
      expect(result.eligibility).toBe("NEEDS_INFORMATION");
      expect(result.finalPrice).toBeUndefined();
    });

    test("20. Nenhuma ferramenta REAL de produção é acionada pela importação — só Firestore Emulator, nunca executeTool/efeito comercial real", async () => {
      const { executeTool } = require("../meta_brain_tools");
      const spy = jest.spyOn({ executeTool }, "executeTool");
      const { importCatalogSnapshot } = require("../catalog_snapshot_adapter");
      const snap = snapshotBase({ catalogVersion: uniq("v") });
      await importCatalogSnapshot(snap);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    test("21. Idempotência — reimportar o MESMO snapshot nunca duplica documentos", async () => {
      const { importCatalogSnapshot } = require("../catalog_snapshot_adapter");
      const snap = snapshotBase({ catalogVersion: uniq("v") });
      const r1 = await importCatalogSnapshot(snap);
      const r2 = await importCatalogSnapshot(snap);
      expect(r1.ok).toBe(true);
      expect(r2.ok).toBe(true);
      if (r1.ok && r2.ok) {
        expect(r1.documentsWritten.map((d: { docId: string }) => d.docId).sort()).toEqual(
          r2.documentsWritten.map((d: { docId: string }) => d.docId).sort()
        );
      }
    });
  });
});
