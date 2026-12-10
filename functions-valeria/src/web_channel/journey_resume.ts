/**
 * web_channel/journey_resume.ts — retomada da jornada DENTRO do site (2026-12-10). DESLIGADA por padrão
 * (features.journeyResume). Sem mensagem externa, sem Yever: só lembra, no próprio site, os produtos que o chat já
 * mostrou nesta conversa (verificados no catálogo, disponíveis). Nunca devolve texto da conversa nem dados pessoais
 * além do primeiro nome que o visitante informou.
 */
import type { CatalogProduct } from "./shopify_catalog";
import { findProduct } from "./shopify_catalog";

export interface ResumePayload { ok: true; produtos: Array<{ productId: string; titulo: string; url: string; imageUrl: string | null }>; nome: string | null }

export function buildResumePayload(ultimosProdutosIds: string[], produtos: CatalogProduct[], nome: string | null, max = 2): ResumePayload {
  const out: ResumePayload["produtos"] = [];
  for (const id of ultimosProdutosIds) {
    const p = findProduct(produtos, id);
    if (!p || !p.available) continue;
    out.push({ productId: p.productId, titulo: p.title.split(" | ")[0], url: p.url, imageUrl: p.images[0] ?? null });
    if (out.length >= max) break;
  }
  return { ok: true, produtos: out, nome: nome ? nome.split(" ")[0] : null };
}
