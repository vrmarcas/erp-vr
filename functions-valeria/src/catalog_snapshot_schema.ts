/**
 * catalog_snapshot_schema.ts — Etapa 9G (2026-10-27).
 *
 * Contrato de ENTRADA para o primeiro catálogo comercial isolado da
 * Central (`erp-vrmarcas-cia-interna`). NUNCA o formato de armazenamento
 * real do Firestore (ver `catalog_snapshot_adapter.ts` para a conversão)
 * — este é o formato que um humano revisa/aprova ANTES de qualquer
 * escrita, pensado para ser legível e auditável.
 *
 * ACHADO REAL (Etapa 9G, investigação do contrato efetivo — corrige a
 * proposta ilustrativa da Etapa 9F):
 *  1. `matKey` NUNCA é um id estável de negócio — é posicional
 *     (`cfg_${índice}` no array `materiais`, ver
 *     `technical_briefing.ts::materiaisParaResolucao` e
 *     `pricing.ts::getMaterialPriceM2`, que só reconhece prefixo
 *     `"cfg_"`). O snapshot abaixo modela `materiais` como ARRAY
 *     ORDENADO de propósito — a ORDEM é a identidade, nunca um campo
 *     "id" solto que o adaptador poderia reordenar.
 *  2. A categoria usada como id de documento em `valeria_catalogos` é
 *     SEMPRE PLURAL (`"caixas"|"trofeus"|"placas"`, ver
 *     `meta_brain_tools.ts:1516`) — DIFERENTE de `categoriaComercial`
 *     (singular, campo interno do `TechnicalBriefing`). Nunca confundir
 *     os dois vocabulários.
 *  3. `vitre_produtos/{id}` exige `status === "ativo"` (string literal
 *     exata) para ser considerado disponível — qualquer outro valor é
 *     tratado como inativo (`vitre_draft_writer.ts:200`).
 *  4. `erp_vr/erp_config` e `erp_vr/{qualquer chave}` NUNCA armazenam o
 *     JSON diretamente — sempre `{ data: JSON.stringify(payload), ts }`
 *     (`kv_store.ts`/`pricing.ts::loadErpConfig`). O adaptador cuida
 *     dessa serialização — este schema nunca a expõe.
 */

export const CATEGORIAS_VALIDAS = ["caixas", "trofeus", "placas"] as const;
export type CategoriaCatalogo = (typeof CATEGORIAS_VALIDAS)[number];

/** Espelha `ErpConfig["financeiro"]` (types.ts) — só os campos efetivamente lidos por pricing.ts. */
export interface SnapshotFinanceiro {
  overhead: number;
  vrml: number;
  impostos: number;
}

/**
 * Espelha `MaterialConfig` (types.ts) — `nome` é o ÚNICO campo usado para
 * resolução textual (`resolveMaterialId`); a espessura vive embutida no
 * nome (ex.: "MDF 6mm"), nunca um campo separado — ver
 * `technical_briefing.ts::resolveMaterialId`.
 */
export interface SnapshotMaterial {
  nome: string;
  /** R$/m², fonte preferencial — ver `getMaterialPriceM2`. */
  rsm2?: number;
  /** Fallback: custo total da chapa (usado só se `rsm2` ausente/0 — exige também `comp`+`larg`). */
  custo?: number;
  comp?: number;
  larg?: number;
  ativo: boolean;
}

export interface SnapshotProduto {
  /** ID do documento em `vitre_produtos` — na implementação atual, igual ao SKU (ver nota de product_resolution.ts). */
  id: string;
  sku: string;
  nome: string;
  precoVenda: number;
  larguraCm: number;
  alturaCm: number;
  status: "ativo" | "inativo";
}

export interface SnapshotCatalogSizeOption {
  tamanho: string;
  larguraCm: number;
  alturaCm: number;
  profundidadeCm?: number | null;
  /** DEVE existir em `produtos[].id` deste mesmo snapshot — validado por `catalog_snapshot_validator.ts`. */
  vitreProductId: string;
  vitreProductSku: string;
}

export interface SnapshotCatalogGroup {
  catalogGroupId: string;
  nome: string;
  aliases: string[];
  tamanhos: SnapshotCatalogSizeOption[];
}

export interface SnapshotCatalogo {
  categoria: CategoriaCatalogo;
  ativo: boolean;
  grupos: SnapshotCatalogGroup[];
}

/** Contrato raiz — tudo que uma importação precisa declarar explicitamente, nunca um valor presumido. */
export interface CatalogSnapshot {
  catalogVersion: string;
  updatedAt: number;
  /** Nunca um dado comercial em si — só rastreabilidade de quem/quando aprovou. */
  sourceDeclaration: string;
  financeiro: SnapshotFinanceiro;
  materiais: SnapshotMaterial[];
  catalogos: SnapshotCatalogo[];
  produtos: SnapshotProduto[];
}
