/** Retomada da jornada dentro do site (2026-12-10) — desligada por padrão; só produtos já mostrados. */
import * as fs from "fs";
import * as path from "path";
import { normalizeShopifyProduct, type CatalogProduct } from "../web_channel/shopify_catalog";
import { buildResumePayload } from "../web_channel/journey_resume";
import { NO_FEATURES, parseFeatures } from "../web_channel/commerce";
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "vitre_products_raw.json"), "utf8")).products as Record<string, unknown>[];
const products: CatalogProduct[] = raw.map((p) => normalizeShopifyProduct(p as never, "https://vitredecor.com")).filter((p): p is CatalogProduct => !!p);
const disp = products.filter((p) => p.available), indisp = products.find((p) => !p.available);
describe("retomada da jornada", () => {
  test("desligada por padrão e só liga com true explícito", () => {
    expect(NO_FEATURES.journeyResume).toBe(false);
    expect(parseFeatures({ journeyResume: "sim" }).journeyResume).toBe(false);
    expect(parseFeatures({ journeyResume: true }).journeyResume).toBe(true);
  });
  test("versão final: só indica continuidade e quantas peças seguem disponíveis — sem nome, título ou texto", () => {
    const ids = [...(indisp ? [indisp.productId] : []), "nao-existe", disp[0].productId, disp[1].productId];
    const r = buildResumePayload(ids, products);
    expect(r).toEqual({ ok: true, continuidade: true, pecasDisponiveis: 2 });
    expect(JSON.stringify(r)).not.toMatch(/titulo|nome|url/);
  });
  test("sem produtos disponíveis → sem continuidade (o widget não exibe nada)", () => expect(buildResumePayload([], products)).toEqual({ ok: true, continuidade: false, pecasDisponiveis: 0 }));
});
