import * as fs from "fs";
import * as path from "path";
import { installmentPlan, maxInstallments, centsToNextTier, parseInstallmentRule, INSTALLMENT_RULE_DEFAULT } from "../web_channel/installments";

const ROOT = path.join(__dirname, "..", "..", "..");
const casos = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/vitre_web_chat/parcelamento_casos.json"), "utf8"));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const temaJs = require(path.join(ROOT, "theme-vitre/vitre-parcelas.js"));

describe("parcelamento oficial (Yever: até 6x, parcela mínima R$ 70)", () => {
  test("regra padrão = configuração confirmada", () => { expect(INSTALLMENT_RULE_DEFAULT).toEqual({ maxParcelas: casos.regra.maxParcelas, minParcelaCents: casos.regra.minParcelaCents }); });
  test.each(casos.casos)("backend: %j", (c: { cents: number; parcelas: number; parcelaCents?: number }) => {
    const p = installmentPlan(c.cents);
    expect(p.parcelas).toBe(c.parcelas); expect(p.parcelavel).toBe(c.parcelas >= 2);
    if (c.parcelaCents) expect(p.parcelaCents).toBe(c.parcelaCents);
  });
  test.each(casos.casos)("tema (mesmo JS do navegador): %j", (c: { cents: number; parcelas: number; parcelaCents?: number }) => {
    const p = temaJs.plano(c.cents);
    expect(p.parcelas).toBe(c.parcelas); if (c.parcelaCents) expect(p.parcelaCents).toBe(c.parcelaCents);
  });
  test("carrinho: soma de itens baratos atinge faixa; falta para a próxima faixa", () => {
    expect(maxInstallments(1300)).toBe(1); expect(maxInstallments(1300 * 11)).toBe(2);
    expect(centsToNextTier(1300)).toBe(14000 - 1300); expect(centsToNextTier(42000)).toBeNull();
  });
  test("config inválida cai no padrão; config válida altera sem editar código", () => {
    expect(parseInstallmentRule({ maxParcelas: "x" })).toEqual(INSTALLMENT_RULE_DEFAULT);
    expect(installmentPlan(30000, parseInstallmentRule({ maxParcelas: 10, minParcelaCents: 5000 })).parcelas).toBe(6);
  });
  test("formatação BRL do tema", () => { expect(temaJs.brl(8833)).toBe("R$ 88,33"); expect(temaJs.brl(170000)).toBe("R$ 1.700,00"); });
});
