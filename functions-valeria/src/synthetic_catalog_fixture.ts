/**
 * synthetic_catalog_fixture.ts — Fase 3.6I (2026-10-22).
 *
 * Catálogo SINTÉTICO (nunca dados comerciais reais da VR Marcas) para
 * testar seleção de produto/qualificação comercial sem depender de
 * `valeria_catalogos`/`vitre_produtos` reais (que o Piloto 02 nunca teve
 * disponíveis no Firestore Emulator — achado da Fase 3.6H.2/3.6H.3).
 *
 * REGRAS (seção 1 do pedido, nunca relaxadas):
 *  - Usa a categoria REAL "caixas" (reconhecida pelo motor comercial —
 *    `caixas`/`trofeus`/`placas`, nunca uma categoria inventada que os
 *    validadores rejeitariam) — mas todo NOME e SKU visível carrega o
 *    marcador `[TESTE]`/prefixo `SINT_`, nunca parecido com um produto
 *    real disponível ao cliente.
 *
 *  FASE 3.6L — correção (auditoria CATEGORIA_PARA_RECEITA, 2026-10-22):
 *  esta categoria era "caixa" (singular) até esta fase — mesmo erro que o
 *  description da Tool `atualizar_qualificacao` tinha (ver
 *  meta_brain_tools.ts), copiado daqui sem verificar contra o pipeline
 *  legado. Todos os testes pré-existentes do pipeline V1/V2 (nunca
 *  alterados) sempre usaram "caixas" (plural) — essa é a convenção real.
 *  Corrigido para "caixas" nesta fase.
 *  - Respeita EXATAMENTE os schemas reais de `catalog.ts`
 *    (`CatalogConfig`/`CatalogConfigGroup`) e `vitre_produtos` (campos
 *    `sku`/`nome`/`status`/`precoVenda`/`larguraCm`/`alturaCm`) — nunca
 *    um shape inventado (ver teste de conformidade, que compara campo a
 *    campo com `validateCatalogConfig`).
 *  - Fail-closed: `seedSyntheticCaixaCatalog`/`clearSyntheticCaixaCatalog`
 *    SÓ executam com `FIRESTORE_EMULATOR_HOST` configurado — nunca
 *    escrevem no projeto de homologação real, mesmo que
 *    `GCLOUD_PROJECT` aponte pra lá (mesma disciplina de
 *    `local_shadow_harness.ts::assertRealCallPreconditions`).
 */
import * as admin from "firebase-admin";
import { validateCatalogConfig, type CatalogConfig } from "./catalog";

export const SYNTHETIC_MARKER = "[TESTE]";
/** Categoria REAL reconhecida pelo motor comercial — nunca uma categoria inventada (ver forceCustomForCategory/CATEGORIA_PARA_RECEITA em meta_brain_tools.ts, que só conhecem "caixas"/"trofeus"/"placas"). */
export const SYNTHETIC_CATEGORIA = "caixas";

export type SyntheticGuardFailureReason = "EMULATOR_HOST_MISSING" | "HOMOLOG_REAL_REFUSED";

function assertEmulatorOnly(): { ok: true } | { ok: false; reason: SyntheticGuardFailureReason; message: string } {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    return { ok: false, reason: "EMULATOR_HOST_MISSING", message: "FIRESTORE_EMULATOR_HOST não configurado — o catálogo sintético nunca pode ser semeado fora do Firestore Emulator." };
  }
  if (process.env.GCLOUD_PROJECT === "erp-vrmarcas-homolog") {
    return { ok: false, reason: "HOMOLOG_REAL_REFUSED", message: "GCLOUD_PROJECT aponta para o projeto de homologação real — mesmo com FIRESTORE_EMULATOR_HOST presente, esta combinação é recusada (nunca misturar sinais)." };
  }
  return { ok: true };
}

/**
 * IDs/SKUs/nomes de cada cenário pedido (seção 1): produto elegível,
 * grupo com tamanhos diferentes, grupo sem SKU operacional, produto
 * inativo, nenhum produto correspondente (cenário "sem match" não
 * precisa de dado — basta pedir algo fora desta lista). "Pedido
 * explicitamente personalizado" também não depende do catálogo (a
 * personalização ignora os grupos) — testado separadamente.
 */
export const SYNTHETIC_IDS = {
  grupoElegivel: "sint_grupo_elegivel",
  produtoElegivel: "sint_prod_elegivel_m",
  skuElegivel: "SINT-TESTE-ELEGIVEL-M",

  grupoTamanhos: "sint_grupo_tamanhos",
  produtoTamanhosP: "sint_prod_tamanhos_p",
  skuTamanhosP: "SINT-TESTE-TAMANHOS-P",
  produtoTamanhosM: "sint_prod_tamanhos_m",
  skuTamanhosM: "SINT-TESTE-TAMANHOS-M",
  produtoTamanhosG: "sint_prod_tamanhos_g",
  skuTamanhosG: "SINT-TESTE-TAMANHOS-G",

  grupoSemSku: "sint_grupo_sem_sku",

  grupoProdutoInativo: "sint_grupo_inativo",
  produtoInativo: "sint_prod_inativo_m",
  skuInativo: "SINT-TESTE-INATIVO-M",
} as const;

/** Monta a `CatalogConfig` sintética completa — nunca escrita direto sem passar por `validateCatalogConfig` primeiro (ver `seedSyntheticCaixaCatalog`). */
export function buildSyntheticCaixaCatalogConfig(): CatalogConfig {
  return {
    categoria: SYNTHETIC_CATEGORIA,
    titulo: `${SYNTHETIC_MARKER} Catálogo Sintético de Caixas (Fase 3.6I — nunca produção)`,
    urlCatalogo: null,
    sourcePdf: null,
    ativo: true,
    version: 1,
    validUntil: null,
    grupos: [
      {
        // 1. Produto de catálogo elegível — 1 tamanho, produto operacional ativo.
        catalogGroupId: SYNTHETIC_IDS.grupoElegivel,
        nome: `${SYNTHETIC_MARKER} Modelo Elegível`,
        aliases: [`${SYNTHETIC_MARKER.toLowerCase()} modelo elegível`, "modelo elegivel sintetico"],
        tamanhos: [{ tamanho: "M", larguraCm: 20, alturaCm: 15, profundidadeCm: 10, vitreProductId: SYNTHETIC_IDS.produtoElegivel, vitreProductSku: SYNTHETIC_IDS.skuElegivel }],
        materialPadrao: "Acrílico Cristal 3mm",
        espessuraPadraoMm: 3,
      },
      {
        // 2. Grupo com tamanhos diferentes (P/M/G), todos operacionais.
        catalogGroupId: SYNTHETIC_IDS.grupoTamanhos,
        nome: `${SYNTHETIC_MARKER} Modelo Vários Tamanhos`,
        aliases: [`${SYNTHETIC_MARKER.toLowerCase()} modelo vários tamanhos`],
        tamanhos: [
          { tamanho: "P", larguraCm: 15, alturaCm: 10, profundidadeCm: 8, vitreProductId: SYNTHETIC_IDS.produtoTamanhosP, vitreProductSku: SYNTHETIC_IDS.skuTamanhosP },
          { tamanho: "M", larguraCm: 25, alturaCm: 18, profundidadeCm: 12, vitreProductId: SYNTHETIC_IDS.produtoTamanhosM, vitreProductSku: SYNTHETIC_IDS.skuTamanhosM },
          { tamanho: "G", larguraCm: 35, alturaCm: 25, profundidadeCm: 15, vitreProductId: SYNTHETIC_IDS.produtoTamanhosG, vitreProductSku: SYNTHETIC_IDS.skuTamanhosG },
        ],
        materialPadrao: "Acrílico Cristal 3mm",
        espessuraPadraoMm: 3,
      },
      {
        // 3. Grupo conhecido do catálogo comercial, SEM produto operacional
        // (CATALOG_KNOWN_NO_OPERATIONAL_MATCH — nunca aparece em
        // availableModelNames, ver meta_brain_tools.ts).
        catalogGroupId: SYNTHETIC_IDS.grupoSemSku,
        nome: `${SYNTHETIC_MARKER} Modelo Sem SKU Operacional`,
        aliases: [`${SYNTHETIC_MARKER.toLowerCase()} modelo sem sku`],
        tamanhos: [],
      },
      {
        // 4. Grupo cujo único produto está INATIVO em vitre_produtos —
        // nunca removido do catálogo em si (o grupo/tamanho existe), mas
        // a revalidação real (validateMatchedProduct) deve rejeitar o
        // match quando esse tamanho é escolhido.
        catalogGroupId: SYNTHETIC_IDS.grupoProdutoInativo,
        nome: `${SYNTHETIC_MARKER} Modelo Produto Inativo`,
        aliases: [`${SYNTHETIC_MARKER.toLowerCase()} modelo produto inativo`],
        tamanhos: [{ tamanho: "M", larguraCm: 20, alturaCm: 15, profundidadeCm: 10, vitreProductId: SYNTHETIC_IDS.produtoInativo, vitreProductSku: SYNTHETIC_IDS.skuInativo }],
      },
    ],
  };
}

export interface SyntheticVitreProduct {
  id: string;
  sku: string;
  nome: string;
  status: "ativo" | "inativo";
  precoVenda: number | null;
  larguraCm: number;
  alturaCm: number;
}

/** Produtos correspondentes aos tamanhos operacionais acima — nunca um preço real, sempre um valor redondo e claramente fictício. */
export function buildSyntheticVitreProdutos(): SyntheticVitreProduct[] {
  return [
    { id: SYNTHETIC_IDS.produtoElegivel, sku: SYNTHETIC_IDS.skuElegivel, nome: `${SYNTHETIC_MARKER} Modelo Elegível M`, status: "ativo", precoVenda: 100, larguraCm: 20, alturaCm: 15 },
    { id: SYNTHETIC_IDS.produtoTamanhosP, sku: SYNTHETIC_IDS.skuTamanhosP, nome: `${SYNTHETIC_MARKER} Modelo Vários Tamanhos P`, status: "ativo", precoVenda: 80, larguraCm: 15, alturaCm: 10 },
    { id: SYNTHETIC_IDS.produtoTamanhosM, sku: SYNTHETIC_IDS.skuTamanhosM, nome: `${SYNTHETIC_MARKER} Modelo Vários Tamanhos M`, status: "ativo", precoVenda: 120, larguraCm: 25, alturaCm: 18 },
    { id: SYNTHETIC_IDS.produtoTamanhosG, sku: SYNTHETIC_IDS.skuTamanhosG, nome: `${SYNTHETIC_MARKER} Modelo Vários Tamanhos G`, status: "ativo", precoVenda: 160, larguraCm: 35, alturaCm: 25 },
    // 4. Produto INATIVO de propósito — nunca selecionável de verdade.
    { id: SYNTHETIC_IDS.produtoInativo, sku: SYNTHETIC_IDS.skuInativo, nome: `${SYNTHETIC_MARKER} Modelo Produto Inativo M`, status: "inativo", precoVenda: 100, larguraCm: 20, alturaCm: 15 },
  ];
}

export type SeedSyntheticCatalogResult = { ok: true } | { ok: false; reason: SyntheticGuardFailureReason | "SCHEMA_INVALID"; message: string };

/**
 * Semeia o catálogo sintético completo (categoria real "caixas",
 * `valeria_catalogos` + `vitre_produtos`) — SÓ contra o Firestore
 * Emulator (fail-closed, ver `assertEmulatorOnly`). Valida a config com
 * `validateCatalogConfig` (o MESMO validador real) antes de escrever —
 * nunca um shape que os validadores reais rejeitariam.
 */
export async function seedSyntheticCaixaCatalog(): Promise<SeedSyntheticCatalogResult> {
  const guard = assertEmulatorOnly();
  if (!guard.ok) return guard;

  const config = buildSyntheticCaixaCatalogConfig();
  const issues = validateCatalogConfig(config);
  if (issues.length > 0) {
    return { ok: false, reason: "SCHEMA_INVALID", message: `catálogo sintético reprovado pelo validador real: ${JSON.stringify(issues)}` };
  }

  const db = admin.firestore();
  await db.collection("valeria_catalogos").doc(SYNTHETIC_CATEGORIA).set(config);

  const produtos = buildSyntheticVitreProdutos();
  await Promise.all(produtos.map((p) => db.collection("vitre_produtos").doc(p.id).set({ sku: p.sku, nome: p.nome, status: p.status, precoVenda: p.precoVenda, larguraCm: p.larguraCm, alturaCm: p.alturaCm })));

  return { ok: true };
}

/** Remove tudo que `seedSyntheticCaixaCatalog` escreveu — nunca deixa dado sintético para trás entre execuções/testes. */
export async function clearSyntheticCaixaCatalog(): Promise<SeedSyntheticCatalogResult> {
  const guard = assertEmulatorOnly();
  if (!guard.ok) return guard;

  const db = admin.firestore();
  await db.collection("valeria_catalogos").doc(SYNTHETIC_CATEGORIA).delete();
  const produtos = buildSyntheticVitreProdutos();
  await Promise.all(produtos.map((p) => db.collection("vitre_produtos").doc(p.id).delete()));
  return { ok: true };
}
