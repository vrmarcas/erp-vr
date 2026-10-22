/**
 * vitre_draft_writer_trust_boundary_firestore_emulator.test.ts — Fase 3.6N
 * (2026-10-22).
 *
 * Seção 6 do pedido: "defina e teste a fronteira de confiança necessária
 * para que a Valéria prepare um rascunho Vitre sem contornar validação
 * de SKU/produto ativo/preço canônico". Achado da auditoria: o writer
 * (`vitre_draft_writer.ts`) nunca validava nada por conta própria —
 * confiava inteiramente em `input.produto` já vir correto do chamador.
 * Corrigido nesta fase com `revalidarProdutoAoVivo` (releitura direta de
 * `vitre_produtos/{id}`, defesa em profundidade). Esta suíte prova,
 * contra o Firestore Emulator real, que a rejeição acontece de verdade —
 * nunca só por leitura estática do código.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[vitre_draft_writer_trust_boundary_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("Fronteira de confiança do rascunho Vitre da Valéria (Fase 3.6N)", () => {
  jest.setTimeout(20000);
  let admin: typeof import("firebase-admin");
  // FASE 3.6N — achado real durante esta própria rodada: outra suíte
  // (synthetic_catalog_fixture_firestore_emulator.test.ts) escaneia TODA
  // a coleção `vitre_produtos` em busca de qualquer doc com o marcador
  // `[TESTE]` fora dos ids SINT_/sint_ conhecidos — produtos sintéticos
  // seedados aqui (ids `prod_*`) nunca podem ficar órfãos no Emulator
  // compartilhado entre suítes, senão quebram aquele invariante global.
  const produtosSeedados: string[] = [];

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(produtosSeedados.map((id) => admin.firestore().collection("vitre_produtos").doc(id).delete()));
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async function seedProduto(id: string, overrides: Partial<{ status: string; precoVenda: number }> = {}) {
    produtosSeedados.push(id);
    await admin.firestore().collection("vitre_produtos").doc(id).set({
      id, sku: `SINT_${id}`, nome: `[TESTE] Produto ${id}`,
      status: "ativo", precoVenda: 199.9,
      ...overrides,
    });
  }

  test("1. Produto ativo, preço correto (igual ao lido agora) — rascunho criado normalmente, status:rascunho + revisaoPendente:true (Fase 3.6O)", async () => {
    const { createVitreDraftIfNotExists, draftDocId } = require("../vitre_draft_writer");
    const produtoId = uniq("prod_ok");
    await seedProduto(produtoId, { precoVenda: 199.9 });
    const conversationId = uniq("conv_ok");
    const result = await createVitreDraftIfNotExists({
      conversationId, organizationId: "org_teste", clienteNome: "[TESTE] Cliente",
      produto: { id: produtoId, sku: `SINT_${produtoId}`, nome: "[TESTE] Produto", precoVenda: 199.9 },
      quantity: 2,
    });
    expect(result.jaProcessado).toBe(false);
    expect(result.total).toBeCloseTo(399.8, 2);

    const doc = await admin.firestore().collection("vitre_orcamentos").doc(draftDocId(conversationId)).get();
    expect(doc.data()!.status).toBe("rascunho");
    expect(doc.data()!.revisaoPendente).toBe(true); // FASE 3.6O — nunca comunicado ao cliente até revisão humana
  });

  test("1b. clienteNome vazio — rejeitado, nunca grava rascunho sem identificação do cliente", async () => {
    const { createVitreDraftIfNotExists, VitreDraftRejectedError } = require("../vitre_draft_writer");
    const produtoId = uniq("prod_sem_cliente");
    await seedProduto(produtoId, { precoVenda: 10 });
    let erro: { reason?: string } | null = null;
    try {
      await createVitreDraftIfNotExists({
        conversationId: uniq("conv_sem_cliente"), organizationId: "org_teste", clienteNome: "   ",
        produto: { id: produtoId, sku: `SINT_${produtoId}`, nome: "[TESTE] Produto", precoVenda: 10 },
        quantity: 1,
      });
    } catch (e) {
      erro = e as { reason?: string };
    }
    expect(erro?.reason).toBe("CLIENT_NAME_MISSING");
  });

  test("2. Produto NÃO existe mais em vitre_produtos — rejeitado, nunca grava rascunho com preço inventado", async () => {
    const { createVitreDraftIfNotExists, VitreDraftRejectedError } = require("../vitre_draft_writer");
    const produtoId = uniq("prod_inexistente");
    await expect(
      createVitreDraftIfNotExists({
        conversationId: uniq("conv_inexistente"), organizationId: "org_teste", clienteNome: "[TESTE] Cliente",
        produto: { id: produtoId, sku: `SINT_${produtoId}`, nome: "[TESTE] Produto", precoVenda: 199.9 },
        quantity: 1,
      })
    ).rejects.toThrow(VitreDraftRejectedError);
  });

  test("3. Produto INATIVO — rejeitado, mesmo que o chamador tenha mandado o preço certo", async () => {
    const { createVitreDraftIfNotExists } = require("../vitre_draft_writer");
    const produtoId = uniq("prod_inativo");
    await seedProduto(produtoId, { status: "inativo", precoVenda: 199.9 });
    let erro: { reason?: string } | null = null;
    try {
      await createVitreDraftIfNotExists({
        conversationId: uniq("conv_inativo"), organizationId: "org_teste", clienteNome: "[TESTE] Cliente",
        produto: { id: produtoId, sku: `SINT_${produtoId}`, nome: "[TESTE] Produto", precoVenda: 199.9 },
        quantity: 1,
      });
    } catch (e) {
      erro = e as { reason?: string };
    }
    expect(erro?.reason).toBe("PRODUCT_INACTIVE");
  });

  test("4. Preço informado pelo chamador DIVERGE do preço canônico real — rejeitado, nunca grava preço desatualizado/inventado", async () => {
    const { createVitreDraftIfNotExists } = require("../vitre_draft_writer");
    const produtoId = uniq("prod_preco_divergente");
    await seedProduto(produtoId, { precoVenda: 500 }); // preço REAL atual
    let erro: { reason?: string } | null = null;
    try {
      await createVitreDraftIfNotExists({
        conversationId: uniq("conv_preco_divergente"), organizationId: "org_teste", clienteNome: "[TESTE] Cliente",
        produto: { id: produtoId, sku: `SINT_${produtoId}`, nome: "[TESTE] Produto", precoVenda: 199.9 }, // preço desatualizado/divergente
        quantity: 1,
      });
    } catch (e) {
      erro = e as { reason?: string };
    }
    expect(erro?.reason).toBe("PRICE_MISMATCH");
  });

  test("5. Idempotência preservada — 2ª chamada com os MESMOS dados reconhece o rascunho já criado, nunca cria um segundo", async () => {
    const { createVitreDraftIfNotExists } = require("../vitre_draft_writer");
    const produtoId = uniq("prod_idem");
    await seedProduto(produtoId, { precoVenda: 50 });
    const conversationId = uniq("conv_idem");
    const input = {
      conversationId, organizationId: "org_teste", clienteNome: "[TESTE] Cliente",
      produto: { id: produtoId, sku: `SINT_${produtoId}`, nome: "[TESTE] Produto", precoVenda: 50 },
      quantity: 1,
    };
    const r1 = await createVitreDraftIfNotExists(input);
    const r2 = await createVitreDraftIfNotExists(input);
    expect(r1.jaProcessado).toBe(false);
    expect(r2.jaProcessado).toBe(true);
    expect(r1.id).toBe(r2.id);
  });
});
