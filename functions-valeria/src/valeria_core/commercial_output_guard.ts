/**
 * valeria_core/commercial_output_guard.ts — ValerIA Core (2026-12-08).
 *
 * Proteção determinística contra dado comercial inventado no TEXTO final
 * do modelo. Mesma filosofia de `shadow_output_validator.ts` (master): o
 * backend decide, o LLM só redige. Regras:
 *
 *  - Todo valor monetário (R$ …) citado no texto precisa existir entre os
 *    preços VERIFICADOS pelo backend neste turno (resultados de ferramenta
 *    / cartões). Caso contrário a resposta é rejeitada.
 *  - Todo link citado precisa ser exatamente um URL verificado pelo
 *    backend (ou de um domínio explicitamente permitido). Links fora disso
 *    são removidos do texto.
 *  - Percentuais de desconto/cupons nunca são aceitos se não vierem de um
 *    dado verificado (o modelo não concede desconto).
 *
 * Função pura — sem I/O — testada isoladamente.
 */

export interface VerifiedCommercialFacts {
  /** Preços em centavos (inteiros) que o backend verificou neste turno. */
  pricesCents: Set<number>;
  /** URLs absolutas verificadas (produto/página oficial). */
  urls: Set<string>;
  /** Domínios cujos links de páginas institucionais são aceitos (ex.: políticas). */
  allowedPageUrlPrefixes: string[];
}

export type OutputGuardVerdict =
  | { ok: true; text: string; removedLinks: number }
  | { ok: false; reason: "UNVERIFIED_PRICE" | "UNVERIFIED_DISCOUNT"; offending: string };

const PRICE_RE = /R\$\s*([0-9]{1,3}(?:\.[0-9]{3})*(?:,[0-9]{1,2})?|[0-9]+(?:,[0-9]{1,2})?)/gi;
const URL_RE = /https?:\/\/[^\s<>()"']+/gi;
const DISCOUNT_RE = /\b(\d{1,2})\s?%\s*(de\s+)?(desconto|off)\b|\bcupom\b/gi;

/** Valores em reais citados num texto (ex.: o orçamento que o próprio visitante informou: "até R$ 300", "300 reais"). */
export function extractMentionedAmountsCents(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(PRICE_RE)) { const c = parseBrlToCents(m[1]); if (c !== null) out.push(c); }
  for (const m of text.matchAll(/\b([0-9]{1,3}(?:\.[0-9]{3})*(?:,[0-9]{1,2})?|[0-9]+)\s*(?:reais|conto)\b/gi)) { const c = parseBrlToCents(m[1]); if (c !== null) out.push(c); }
  return out;
}

export function parseBrlToCents(raw: string): number | null {
  const norm = raw.replace(/\./g, "").replace(",", ".");
  const v = Number(norm);
  if (!Number.isFinite(v)) return null;
  return Math.round(v * 100);
}

export function guardCommercialOutput(text: string, facts: VerifiedCommercialFacts): OutputGuardVerdict {
  for (const m of text.matchAll(PRICE_RE)) {
    const cents = parseBrlToCents(m[1]);
    if (cents === null || !facts.pricesCents.has(cents)) {
      return { ok: false, reason: "UNVERIFIED_PRICE", offending: m[0] };
    }
  }
  for (const m of text.matchAll(DISCOUNT_RE)) {
    return { ok: false, reason: "UNVERIFIED_DISCOUNT", offending: m[0] };
  }
  let removedLinks = 0;
  const cleaned = text.replace(URL_RE, (url) => {
    const u = url.replace(/[.,;:!?]+$/, "");
    const trailing = url.slice(u.length);
    if (facts.urls.has(u) || facts.allowedPageUrlPrefixes.some((p) => u.startsWith(p))) return u + trailing;
    removedLinks++;
    return "";
  });
  return { ok: true, text: cleaned.replace(/[ \t]{2,}/g, " ").trim(), removedLinks };
}
