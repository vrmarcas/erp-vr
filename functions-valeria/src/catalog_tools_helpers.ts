/**
 * catalog_tools_helpers.ts — Fase 3.1B (2026-10-21).
 *
 * Extraído de `catalog_tools.ts` (sem NENHUMA mudança de comportamento —
 * só realocação) para quebrar uma dependência transitiva indesejada: o
 * gerador do pacote isolado de homologação
 * (`scripts/prepare_meta_homolog_deploy_package.js`) detectou que
 * importar `catalog_tools.ts` (mesmo só por estas 4 funções, já
 * desenhadas para reuso — ver comentários originais abaixo) também
 * arrasta `./pipeline` (CORS/Bearer auth do Chatvolt) para dentro do
 * fecho transitivo do cérebro Meta, porque `catalog_tools.ts` importa
 * `pipeline.ts` no topo do arquivo para os dois endpoints HTTP
 * (`valeriaGetCatalog`/`valeriaUpdateCatalogQualification`) que
 * continuam lá, inalterados.
 *
 * `catalog_tools.ts` continua exportando estas 4 funções (re-export) —
 * nenhum import existente em `commercial_quote_orchestrator.ts` ou em
 * testes precisou mudar.
 */
import * as admin from "firebase-admin";
import { isCatalogSendable } from "./catalog_validity";
import type { CatalogConfig } from "./catalog";
import type { CatalogGroup } from "./product_resolution";
import type { V2EligibilityProductInput } from "./valeria_v2_eligibility";
import { fsRead } from "./kv_store";
import { encontrarPorTelefone } from "./telefone";
import type { Cliente } from "./types";

const VITRE_COL = "vitre_produtos";

/** Exportada na Fase E.2.35 (antes privada) — reusada por commercial_quote_orchestrator.ts, mesma implementação, nenhuma mudança de comportamento. */
export async function loadVitreProduct(productId: string): Promise<V2EligibilityProductInput | null> {
  const snap = await admin.firestore().collection(VITRE_COL).doc(productId).get();
  if (!snap.exists) return null;
  return { id: snap.id, ...(snap.data() as Omit<V2EligibilityProductInput, "id">) };
}

/** Exportada na Fase E.2.35 (antes privada) — reusada por commercial_quote_orchestrator.ts, mesma implementação, nenhuma mudança de comportamento. */
export function findGroupOf(groups: CatalogGroup[], catalogGroupId: string | null): CatalogGroup | null {
  if (!catalogGroupId) return null;
  return groups.find((g) => g.catalogGroupId === catalogGroupId) || null;
}

/**
 * Decide o que `valeriaGetCatalog` pode expor sobre disponibilidade de
 * envio — função PURA (relógio sempre injetado, nunca `new Date()` aqui
 * dentro), reusa `isCatalogSendable` (catalog_validity.ts) sem reimplementar
 * a regra. `catalogKnown` = o documento existe e está `ativo` (o backend já
 * pode reconhecer/qualificar o modelo); `sendable` = pode ser apresentado
 * como catálogo vigente ao cliente. Decisão mais segura (seção 6, Fase
 * E.1 checkpoint): quando `sendable===false`, `urlCatalogo` NUNCA é
 * devolvido, mesmo que esteja preenchido no documento — o LLM nunca recebe
 * uma URL de catálogo vencido para decidir sozinho se pode mandar.
 */
export function buildCatalogAvailabilityPayload(
  config: Pick<CatalogConfig, "ativo" | "urlCatalogo" | "validUntil">,
  now: Date
): { catalogKnown: boolean; sendable: boolean; urlCatalogo: string | null; validUntil: string | null } {
  const sendable = isCatalogSendable({ ativo: config.ativo, urlCatalogo: config.urlCatalogo, validUntil: config.validUntil }, now);
  return {
    catalogKnown: true,
    sendable,
    urlCatalogo: sendable ? config.urlCatalogo : null,
    validUntil: config.validUntil,
  };
}

/** Exportada na Fase E.2.35 (antes privada) — reusada por commercial_quote_orchestrator.ts, mesma implementação, nenhuma mudança de comportamento. */
export async function resolveClienteNome(channelPhone: string | null | undefined): Promise<string> {
  if (!channelPhone) return "Cliente WhatsApp";
  try {
    const clientes = await fsRead<Cliente[]>("clientes");
    const cliente = clientes ? encontrarPorTelefone(channelPhone, clientes, (c) => c.tel) : null;
    return cliente?.nome || "Cliente WhatsApp";
  } catch {
    return "Cliente WhatsApp";
  }
}
