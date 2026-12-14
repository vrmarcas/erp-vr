/**
 * Fase 5B — o canal Meta (webhook/ingresso) NÃO pode ser exportado pelo
 * codebase de produção `valeria` por acidente. Esta trava só deve cair numa
 * mudança deliberada, com o webhook publicado de forma consciente (outro PR).
 * Padrão: yever_commerce.test.ts ("nada da Yever no codebase de produção").
 */
import * as fs from "fs";
import * as path from "path";

const src = path.join(__dirname, "..");
const indexTs = fs.readFileSync(path.join(src, "index.ts"), "utf8");

describe("Canal Meta fora do codebase de produção (index.ts)", () => {
  test("index.ts não importa nenhum módulo meta_*", () => {
    expect(/from\s+["']\.\/meta_[a-z_]+["']/.test(indexTs)).toBe(false);
    expect(/require\(\s*["']\.\/meta_/.test(indexTs)).toBe(false);
  });

  test("index.ts não exporta nenhuma Function do webhook Meta", () => {
    expect(/export\s*\{[^}]*meta[A-Za-z]*Webhook/i.test(indexTs)).toBe(false);
    expect(/export\s+\*\s+from\s+["']\.\/meta_/.test(indexTs)).toBe(false);
    expect(/exports\.[A-Za-z]*meta[A-Za-z]*\s*=/i.test(indexTs)).toBe(false);
  });

  test("nenhum arquivo não-meta e não-teste de produção importa meta_* (sem ponta solta até a integração deliberada)", () => {
    const permitidos = new Set<string>(["web_channel/transferencia_whatsapp_meta.ts"]);
    const achados: string[] = [];
    const varrer = (dir: string, rel: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === "__tests__") continue;
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) { varrer(path.join(dir, e.name), r); continue; }
        if (!e.name.endsWith(".ts") || e.name.startsWith("meta_")) continue;
        if (permitidos.has(r)) continue;
        const txt = fs.readFileSync(path.join(dir, e.name), "utf8");
        if (/from\s+["'](\.\.?\/)+meta_[a-z_]+["']/.test(txt)) achados.push(r);
      }
    };
    varrer(src, "");
    expect(achados).toEqual([]);
  });
});
