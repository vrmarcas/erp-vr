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
  /** Desconto OFICIAL confirmado (ex.: Pix 5%): só vale quando a frase também fala do meio de pagamento (Pix). Qualquer outro % ou cupom continua bloqueado. */
  officialPixPercent?: number;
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
    const pct = m[1] ? Number(m[1]) : null; const at = m.index ?? 0; const around = text.slice(Math.max(0, at - 90), at + 110);
    if (pct !== null && facts.officialPixPercent && pct === facts.officialPixPercent && /\bpix\b/i.test(around) && !/cupom/i.test(around)) continue;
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

// ── medidas (achado da homologação real: "34cm x 11cm x 11cm" inventado; a ficha diz 9 x 30 x 17 cm) ──

const MEASURE_RE = /(\d+(?:[.,]\d+)?)\s*(cm|mm|cent[ií]metros|mil[ií]metros)\b/gi;

/** Números de um texto, normalizados ("6,5" → "6.5", "06" → "6"). */
export function numbersIn(text: string): string[] {
  return (String(text).match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => String(Number(n.replace(",", "."))));
}

/**
 * Remove as frases que citam medida (cm/mm) cujo número não aparece nos dados
 * verificados do turno (fichas dos produtos + o que o próprio visitante escreveu).
 */
export function stripUnverifiedMeasures(text: string, verified: Set<string>): { text: string; removed: number } {
  const parts = text.split(/(?<=[.!?])\s+|\n/);
  let removed = 0;
  const kept = parts.filter((sentence) => {
    for (const m of sentence.matchAll(MEASURE_RE)) {
      if (!verified.has(String(Number(m[1].replace(",", "."))))) { removed++; return false; }
    }
    return true;
  });
  return { text: kept.join(" ").replace(/\s{2,}/g, " ").trim(), removed };
}

/** Remove só as frases com valor em R$ não verificado (mantém o resto da resposta útil). */
export function stripUnverifiedPriceSentences(text: string, prices: Set<number>): { text: string; removed: number } {
  const parts = text.split(/(?<=[.!?])\s+|\n/);
  let removed = 0;
  const kept = parts.filter((sentence) => {
    for (const m of sentence.matchAll(PRICE_RE)) {
      const c = parseBrlToCents(m[1]);
      if (c === null || !prices.has(c)) { removed++; return false; }
    }
    return true;
  });
  return { text: kept.join(" ").replace(/\s{2,}/g, " ").trim(), removed };
}
