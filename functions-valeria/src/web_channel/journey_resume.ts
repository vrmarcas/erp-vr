/**
 * web_channel/journey_resume.ts — retomada da jornada DENTRO do site (2026-12-10). DESLIGADA por padrão
 * (features.journeyResume). Sem mensagem externa, sem Yever: só lembra, no próprio site, os produtos que o chat já
 * mostrou nesta conversa (verificados no catálogo, disponíveis). Versão final (2026-12-10): devolve só QUANTOS produtos
 * continuam disponíveis — nenhum nome de cliente, título de produto ou texto da conversa sai fora do chat.
 */
import type { CatalogProduct } from "./shopify_catalog";
import { findProduct } from "./shopify_catalog";

export interface ResumePayload { ok: true; continuidade: boolean; pecasDisponiveis: number }

export function buildResumePayload(ultimosProdutosIds: string[], produtos: CatalogProduct[], max = 3): ResumePayload {
  let n = 0;
  for (const id of ultimosProdutosIds) {
    const p = findProduct(produtos, id);
    if (p && p.available) n++;
    if (n >= max) break;
  }
  return { ok: true, continuidade: n > 0, pecasDisponiveis: n };
}
