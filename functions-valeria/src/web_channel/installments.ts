/**
 * Regra OFICIAL de parcelamento da Vitre Decor (checkout Yever, confirmada pelo Gabriel em 2026-12-09):
 *   até 6x sem juros, parcela mínima de R$ 70,00, 1x pré-selecionada. O desconto do Pix vem da configuração comercial da Vitre (cfg.pixDescontoLojaPct).
 * Fonte única no backend. Os parâmetros vêm da configuração do ambiente (erp_vr/valeria_web_config.installments);
 * estes são os padrões. O MESMO cálculo existe no tema (snippets/vitre-parcelas.liquid + assets/vitre-parcelas.js),
 * validado pelos mesmos casos de fronteira (scripts/vitre_web_chat/parcelamento_casos.json).
 * O checkout é a fonte definitiva: frete, cupons e descontos aplicados lá podem mudar o valor final.
 */
export interface InstallmentRule { maxParcelas: number; minParcelaCents: number }
export const INSTALLMENT_RULE_DEFAULT: InstallmentRule = { maxParcelas: 6, minParcelaCents: 7000 };

export function parseInstallmentRule(raw: unknown): InstallmentRule {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const max = Number(r.maxParcelas), min = Number(r.minParcelaCents);
  return {
    maxParcelas: Number.isInteger(max) && max >= 1 && max <= 24 ? max : INSTALLMENT_RULE_DEFAULT.maxParcelas,
    minParcelaCents: Number.isInteger(min) && min >= 100 && min <= 1_000_000 ? min : INSTALLMENT_RULE_DEFAULT.minParcelaCents,
  };
}

/** Número máximo de parcelas sem juros para um valor (centavos inteiros; nunca ponto flutuante). */
export function maxInstallments(totalCents: number, rule: InstallmentRule = INSTALLMENT_RULE_DEFAULT): number {
  if (!Number.isFinite(totalCents) || totalCents <= 0) return 1;
  return Math.max(1, Math.min(rule.maxParcelas, Math.floor(Math.round(totalCents) / rule.minParcelaCents)));
}

export interface InstallmentPlan { parcelas: number; parcelaCents: number; totalCents: number; parcelavel: boolean }
/** Plano exibível: parcelas ≥ 2 = "Nx de R$ X sem juros"; parcelas = 1 = pagamento integral (o site oculta a linha). */
export function installmentPlan(totalCents: number, rule: InstallmentRule = INSTALLMENT_RULE_DEFAULT): InstallmentPlan {
  const total = Math.round(totalCents);
  const n = maxInstallments(total, rule);
  return { parcelas: n, parcelaCents: Math.round(total / n), totalCents: total, parcelavel: n >= 2 };
}

/** Quanto falta (centavos) para a próxima faixa de parcelas; null se já está no máximo. */
export function centsToNextTier(totalCents: number, rule: InstallmentRule = INSTALLMENT_RULE_DEFAULT): number | null {
  const n = maxInstallments(totalCents, rule);
  if (n >= rule.maxParcelas) return null;
  return (n + 1) * rule.minParcelaCents - Math.round(totalCents);
}

export const PARCEL_INTENT_RE = /\b(parcel|parcela|parcelas|parcelar|parcelado|parcelamento|vezes|sem juros|em quantas|\d{1,2}\s?x)\b/i;
