/**
 * catalog_snapshot_adapter.ts — Etapa 9G (2026-10-27).
 *
 * Transforma um `CatalogSnapshot` JÁ VALIDADO (`catalog_snapshot_validator.ts`)
 * nos documentos EXATOS que os leitores reais esperam — nunca um formato
 * alternativo "equivalente". Funções de transformação são PURAS (sem
 * Firestore); só `importCatalogSnapshot` toca I/O, e mesmo essa:
 *  - NUNCA aceita um `projectId`/instância de Firestore externa — sempre
 *    `admin.firestore()` do app já inicializado pelo runtime (mesmo
 *    princípio de `pricing.ts::loadErpConfig`/`catalog.ts`, que nunca
 *    permitem o chamador escolher o destino).
 *  - Recusa escrever se `validateCatalogSnapshot` encontrar qualquer
 *    issue — fail-closed, nunca escreve um snapshot parcialmente válido.
 *  - Idempotente: todos os ids de documento são determinísticos
 *    (categoria, id de produto, "erp_config") — reimportar o MESMO
 *    snapshot sobrescreve os MESMOS documentos, nunca duplica.
 *
 * NUNCA chamada fora de testes nesta etapa (Etapa 9G autoriza só
 * Firestore Emulator) — a operação de importação real para
 * `erp-vrmarcas-cia-interna` exige uma etapa futura dedicada.
 */
import * as admin from "firebase-admin";
import type { CatalogSnapshot } from "./catalog_snapshot_schema";
import { validateCatalogSnapshot, type SnapshotValidationIssue } from "./catalog_snapshot_validator";
import type { ErpConfig } from "./types";
import type { CatalogConfig } from "./catalog";

const KV_COL = "erp_vr";
const CATALOGOS_COL = "valeria_catalogos";
const PRODUTOS_COL = "vitre_produtos";

export interface AdaptedDocument {
  collection: string;
  docId: string;
  data: Record<string, unknown>;
}

/** erp_vr/erp_config — MESMO formato de kv_store.fsWrite (nunca o JSON cru). */
export function buildErpConfigDocument(snapshot: CatalogSnapshot): AdaptedDocument {
  const payload: ErpConfig = {
    financeiro: { ...snapshot.financeiro },
    // Etapa 9G — a ORDEM deste array É a identidade de cada material
    // (matKey = `cfg_${índice}`, ver pricing.ts::getMaterialPriceM2) —
    // o adaptador preserva a ordem do snapshot EXATAMENTE, nunca
    // reordena/filtra (mesmo um material `ativo:false` mantém seu
    // índice — removê-lo do array deslocaria todos os índices
    // seguintes e quebraria referências já persistidas em conversas
    // anteriores).
    materiais: snapshot.materiais.map((m) => ({
      nome: m.nome,
      rsm2: m.rsm2,
      custo: m.custo,
      comp: m.comp,
      larg: m.larg,
    })),
  };
  return {
    collection: KV_COL,
    docId: "erp_config",
    data: { data: JSON.stringify(payload), ts: snapshot.updatedAt },
  };
}

/** valeria_catalogos/{categoria} — um documento por categoria, id = categoria (plural). */
export function buildCatalogConfigDocuments(snapshot: CatalogSnapshot): AdaptedDocument[] {
  return snapshot.catalogos.map((c) => {
    const payload: CatalogConfig = {
      categoria: c.categoria,
      titulo: `Catálogo — ${c.categoria} (homologação isolada, ${snapshot.catalogVersion})`,
      urlCatalogo: null, // Etapa 9G — nunca inventa um link (ver catalog.ts, "NUNCA inventar/gerar uma URL aqui").
      sourcePdf: null,
      ativo: c.ativo,
      version: 1,
      validUntil: null,
      grupos: c.grupos.map((g) => ({
        catalogGroupId: g.catalogGroupId,
        nome: g.nome,
        aliases: g.aliases ?? [],
        tamanhos: g.tamanhos.map((t) => ({
          tamanho: t.tamanho,
          larguraCm: t.larguraCm,
          alturaCm: t.alturaCm,
          profundidadeCm: t.profundidadeCm ?? null,
          vitreProductId: t.vitreProductId,
          vitreProductSku: t.vitreProductSku,
        })),
      })),
      updatedAt: snapshot.updatedAt,
    };
    return { collection: CATALOGOS_COL, docId: c.categoria, data: payload as unknown as Record<string, unknown> };
  });
}

/** vitre_produtos/{id} — mesmo shape mínimo já usado por synthetic_catalog_fixture.ts (campos reais lidos por product_resolution.ts/vitre_draft_writer.ts). */
export function buildVitreProdutoDocuments(snapshot: CatalogSnapshot): AdaptedDocument[] {
  return snapshot.produtos.map((p) => ({
    collection: PRODUTOS_COL,
    docId: p.id,
    data: { sku: p.sku, nome: p.nome, status: p.status, precoVenda: p.precoVenda, larguraCm: p.larguraCm, alturaCm: p.alturaCm },
  }));
}

/** Transformação PURA e completa — nunca toca Firestore. Usada tanto pela pré-visualização quanto pela importação real. */
export function adaptSnapshotToDocuments(snapshot: CatalogSnapshot): AdaptedDocument[] {
  return [buildErpConfigDocument(snapshot), ...buildCatalogConfigDocuments(snapshot), ...buildVitreProdutoDocuments(snapshot)];
}

export type ImportOutcome =
  | { ok: true; documentsWritten: AdaptedDocument[] }
  | { ok: false; reason: "VALIDATION_FAILED"; issues: SnapshotValidationIssue[] };

/**
 * Único ponto de escrita. Sempre valida primeiro (fail-closed). Nunca
 * aceita um destino — opera exclusivamente no Firestore do app já
 * inicializado pelo runtime atual (mesmo padrão de todo o resto do
 * código real). Idempotente: usa `.set()` com ids determinísticos —
 * reimportar o mesmo snapshot nunca duplica nada.
 */
export async function importCatalogSnapshot(snapshot: CatalogSnapshot): Promise<ImportOutcome> {
  const validation = validateCatalogSnapshot(snapshot);
  if (!validation.ok) {
    return { ok: false, reason: "VALIDATION_FAILED", issues: validation.issues };
  }
  const documents = adaptSnapshotToDocuments(snapshot);
  const db = admin.firestore();
  const batch = db.batch();
  for (const doc of documents) {
    batch.set(db.collection(doc.collection).doc(doc.docId), doc.data);
  }
  await batch.commit();
  return { ok: true, documentsWritten: documents };
}
