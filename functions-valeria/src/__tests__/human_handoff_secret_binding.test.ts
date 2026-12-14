/**
 * Fase 5B — vínculo do segredo `VALERIA_HANDOFF_SECRET` (teste estático "estilo manifesto") + falha fechada.
 *
 * Em Gen1, `runWith({ secrets })` é o que injeta o secret no ambiente. A Function que (transitivamente) chama
 * `human_handoff.requestQuoteReview` precisa declará-lo; as demais não devem ter acesso (menor privilégio); e NENHUMA Function
 * de produção pode depender da credencial legada do ChatVolt. Sem rede, sem Firestore, sem credenciais reais.
 */
import * as fs from "fs";
import * as path from "path";

const SRC = path.join(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");
const SECRET = "VALERIA_HANDOFF_SECRET";

/** Funções exportadas pelo index de produção que ALCANÇAM requestQuoteReview (análise estática abaixo) e declaram o secret. */
const HANDOFF_FUNCTIONS: Array<{ nome: string; arquivo: string }> = [
  { nome: "valeriaUpdateCatalogQualification", arquivo: "catalog_tools.ts" },
];
/**
 * `valeriaWebhookChatvolt` (webhook.ts) também alcança `requestQuoteReview` (import dinâmico de active_pilot_runner →
 * commercial_quote_orchestrator), mas é o webhook APOSENTADO do ChatVolt (sem acesso público, 0 execuções). Decisão deliberada:
 * NÃO ganha o secret novo — o caminho de handoff dele falha fechado (`SHARED_SECRET_NOT_CONFIGURED`). É também a única Function
 * que ainda declara CHATVOLT_API_KEY (vínculo preservado: scripts/assert_chatvolt_fechado.js / verify_valeria_web_prod.js).
 */
const WEBHOOK_LEGADO = "webhook.ts";

function listarFontes(dir = SRC, rel = ""): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "__tests__") continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listarFontes(path.join(dir, e.name), r));
    else if (e.name.endsWith(".ts")) out.push(r);
  }
  return out;
}
function importsDe(rel: string): string[] {
  const t = read(rel);
  const res: string[] = [];
  for (const m of t.matchAll(/(?:from\s+|import\s*\(\s*|require\(\s*)["'](\.[^"']+)["']/g)) {
    const base = path.resolve(path.dirname(path.join(SRC, rel)), m[1]);
    for (const c of [`${base}.ts`, path.join(base, "index.ts")]) if (fs.existsSync(c)) { res.push(path.relative(SRC, c)); break; }
  }
  return res;
}
function alcanca(inicio: string, alvo: string): boolean {
  const vistos = new Set([inicio]); const fila = [inicio];
  while (fila.length) { const f = fila.pop()!; if (f === alvo) return true; for (const g of importsDe(f)) if (!vistos.has(g)) { vistos.add(g); fila.push(g); } }
  return false;
}
/** Texto da declaração `const X = functions.runWith({...})` usada por `export const <nome> = X.https...`. */
function runWithDe(arquivo: string, nome: string): string {
  const t = read(arquivo);
  const m = t.match(new RegExp(`export const ${nome}\\s*=\\s*([A-Za-z_]+)\\.`));
  if (!m) throw new Error(`export ${nome} não encontrado em ${arquivo}`);
  const d = t.match(new RegExp(`const ${m[1]}\\s*=\\s*functions\\.runWith\\(\\{[\\s\\S]*?\\}\\);`));
  if (!d) throw new Error(`runWith de ${nome} não encontrado`);
  return d[0];
}

describe("quais Functions de produção chamam requestQuoteReview (análise estática dos imports)", () => {
  const index = read("index.ts");
  const modulosExportados = [...index.matchAll(/from\s+"(\.[^"]+)"/g)].map((m) => `${m[1].replace(/^\.\//, "")}.ts`);
  test("exatamente catalog_tools.ts e webhook.ts alcançam human_handoff.ts — qualquer novo consumidor exige decisão explícita", () => {
    const alcancam = modulosExportados.filter((m) => alcanca(m, "human_handoff.ts")).sort();
    expect(alcancam).toEqual(["catalog_tools.ts", WEBHOOK_LEGADO].sort());
  });
  test("só catalog_tools.ts chama requestQuoteReview diretamente em handler exportado (além do orquestrador interno)", () => {
    const diretos = listarFontes().filter((f) => /requestQuoteReview\(/.test(read(f)) && f !== "human_handoff.ts").sort();
    expect(diretos).toEqual(["catalog_tools.ts", "commercial_quote_orchestrator.ts"]);
  });
});

describe("vínculo do secret", () => {
  test.each(HANDOFF_FUNCTIONS)("$nome declara $SECRET em runWith({ secrets })", ({ nome, arquivo }) => {
    const decl = runWithDe(arquivo, nome);
    expect(decl).toMatch(/secrets\s*:/);
    expect(decl).toMatch(/HANDOFF_SECRET_NAME|VALERIA_HANDOFF_SECRET/);
  });
  test("a constante HANDOFF_SECRET_NAME vale VALERIA_HANDOFF_SECRET (nome do Secret Manager)", () => {
    expect(read("human_handoff.ts")).toContain(`export const HANDOFF_SECRET_NAME = "${SECRET}"`);
  });
  test("menor privilégio: valeriaGetCatalog (mesmo arquivo, não chama handoff) NÃO recebe o secret", () => {
    expect(runWithDe("catalog_tools.ts", "valeriaGetCatalog")).not.toMatch(/HANDOFF_SECRET_NAME|VALERIA_HANDOFF_SECRET/);
  });
  test("o webhook legado do ChatVolt NÃO recebe o secret novo", () => {
    expect(runWithDe(WEBHOOK_LEGADO, "valeriaWebhookChatvolt")).not.toMatch(/HANDOFF_SECRET_NAME|VALERIA_HANDOFF_SECRET/);
  });
  test("nenhuma outra Function do index declara o secret de handoff", () => {
    const comSecret = listarFontes().filter((f) => f !== "human_handoff.ts" && /VALERIA_HANDOFF_SECRET|HANDOFF_SECRET_NAME/.test(read(f)));
    expect(comSecret).toEqual(["catalog_tools.ts"]);
  });
});

describe("nenhuma Function depende de credencial legada do ChatVolt", () => {
  const fontes = () => listarFontes();
  test("CHATVOLT_* só é vinculado por valeriaWebhookChatvolt (legado aposentado); nenhuma outra Function o declara em secrets", () => {
    const comBind = fontes().filter((f) => {
      const t = read(f);
      return /runWith\(/.test(t) && /(SECRET_NAMES\s*=\s*\[[^\]]*CHATVOLT|secrets\s*:\s*\[[^\]]*CHATVOLT)/i.test(t);
    });
    expect(comBind).toEqual([WEBHOOK_LEGADO]);
  });
  test("nenhum código de produção lê erp_vr/valeria_config (credencial legada do handoff)", () => {
    const leem = fontes().filter((f) => /valeria_config["']/.test(read(f)) && !/valeria_web_config|valeria_seguranca_config/.test(read(f).match(/valeria_config["']/)?.[0] ?? ""));
    expect(leem).toEqual([]);
  });
  test("human_handoff.ts não importa firebase-admin nem tem fallback legado", () => {
    const t = read("human_handoff.ts");
    expect(t).not.toMatch(/from\s+["']firebase-admin["']/);
    expect(t).not.toMatch(/loadLegacySecret|collection\(["']erp_vr["']\)/);
  });
});
