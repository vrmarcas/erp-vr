/**
 * Fase 5B · 5.10 — conferência da cotação das 29 caixas (script) + lacunas de custo de embalagem/margem mínima no simulador e na aprovação.
 * 100% fictício: nenhum custo aqui é cotação real; nenhum cupom é criado; PRIMEIRA10 e preços da loja não são tocados.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { spawnSync } from "child_process";
import { aplicarAcaoRegra, CUSTOS_NAO_INFORMADOS, type CustosComerciais } from "../inteligencia/incentivos_core";
import { PRODUTOS_DEMO, regrasIniciaisDemo } from "../inteligencia/incentivos_callable";
import { calcularVariante, custosParaIncentivos, normCaixa, PARAMETROS_DEMO, type ParametrosFinanceirosVitre } from "../inteligencia/vitre_financeiro_core";
import { limparGravaveis } from "../inteligencia/vitre_financeiro_real";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const SCRIPT = path.join(__dirname, "..", "..", "..", "scripts", "vitre_web_chat", "conferir_cotacao_caixas.js");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { conferirCotacao, parseCsv, parseCustoCents, normCaixa: normScript, CAIXAS_ESPERADAS, CABECALHO_MODELO } = require(SCRIPT) as {
  conferirCotacao: (t: string) => { pronto: boolean; erros: Array<Record<string, unknown>>; avisos: Array<Record<string, unknown>>; embalagemPorCaixaCents: Record<string, number>; textoCentral: string; resumo: Record<string, number> };
  parseCsv: (t: string) => string[][]; parseCustoCents: (s: string) => { cents: number | null; motivo: string | null };
  normCaixa: (s: string | null) => string | null; CAIXAS_ESPERADAS: string[]; CABECALHO_MODELO: string;
};
const MODELO = path.join(__dirname, "..", "..", "..", "scripts", "vitre_web_chat", "avaliacao", "Vitre_embalagens_para_preenchimento_2026-12-11.csv");

const TAMANHOS_PEDIDOS = ["14X40X30", "16X11X4", "19.5X19.5X20", "20X20X20", "24X18X13", "27X18X9", "30X15X25", "30X20X20", "32X32X26", "33X22X12", "33X24X40", "35X30X12", "38.5X32.5X10", "40X30X14", "46X32X25", "46X32X32", "48X37X12", "53X35X8", "53X35X15", "53X35X25", "53X35X35", "65X35X25", "65X35X35", "70X40X40", "70X50X15", "70X50X40", "70X50X50", "70X50X80", "90X55X15"];
const vol = (c: string) => c.split("X").reduce((a, n) => a * Number(n), 1);
/** Custo fictício crescente com o volume (centavos). */
const custoFicticio = (c: string) => 300 + Math.round(vol(c) / 40);
const brl = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
const csv = (linhas: Array<[string, string, string?, string?]>) => [CABECALHO_MODELO, ...linhas.map(([cx, custo, forn = "Fornecedor Fictício", desc = ""]) => `${cx};;;${custo};${forn};${desc}`)].join("\n") + "\n";
const completo = () => TAMANHOS_PEDIDOS.map((c) => [c, brl(custoFicticio(c))] as [string, string]);

describe("modelo CSV e lista das 29 caixas", () => {
  test("a lista do script tem exatamente as 29 caixas pedidas, sem repetição", () => {
    expect(CAIXAS_ESPERADAS).toEqual(TAMANHOS_PEDIDOS); expect(new Set(CAIXAS_ESPERADAS).size).toBe(29);
  });
  test("o modelo versionado tem o cabeçalho combinado e 29 linhas com custo vazio (e é reprovado pelo conferidor)", () => {
    const linhas = fs.readFileSync(MODELO, "utf8").trim().split("\n");
    expect(linhas[0]).toBe("Caixa (CxLxA cm);Variantes da loja;Produtos no ERP;Custo unitario (R$);Fornecedor;Desconto por volume");
    expect(linhas.slice(1).map((l) => l.split(";")[0])).toEqual(TAMANHOS_PEDIDOS); expect(linhas).toHaveLength(30);
    const r = conferirCotacao(fs.readFileSync(MODELO, "utf8"));
    expect(r.pronto).toBe(false); expect(r.erros.filter((e) => e.tipo === "custo_ausente")).toHaveLength(29); expect(r.embalagemPorCaixaCents).toEqual({});
  });
  test("normalização de chave idêntica à normCaixa do núcleo financeiro", () => {
    for (const s of ["27x18x9", " 19,5 x 19,5 x 20 ", "38,5X32,5X10", "70X50X80"]) expect(normScript(s)).toBe(normCaixa(s));
    expect(normScript("27×18×9")).toBe("27X18X9"); expect(normScript("")).toBeNull();
  });
});

describe("conferirCotacao — CSV fictício preenchido", () => {
  const r = conferirCotacao(csv(completo()));
  test("29/29 válidas ⇒ pronto, sem erros, mapa com as 29 chaves em centavos inteiros", () => {
    expect(r.pronto).toBe(true); expect(r.erros).toEqual([]); expect(Object.keys(r.embalagemPorCaixaCents)).toEqual(TAMANHOS_PEDIDOS);
    for (const c of TAMANHOS_PEDIDOS) expect(r.embalagemPorCaixaCents[c]).toBe(custoFicticio(c));
    expect(Object.values(r.embalagemPorCaixaCents).every((v) => Number.isInteger(v) && v > 0)).toBe(true);
  });
  test("textoCentral no formato `caixa=centavos; ...` e reconstrói exatamente o mapa", () => {
    expect(r.textoCentral.split("; ")).toHaveLength(29); expect(r.textoCentral.startsWith("14X40X30=")).toBe(true);
    const volta = Object.fromEntries(r.textoCentral.split("; ").map((p) => { const [k, v] = p.split("="); return [k, Number(v)]; }));
    expect(volta).toEqual(r.embalagemPorCaixaCents);
  });
  test("o mapa gerado passa pela higienização do ERP sem perder chave e alimenta o cálculo e os incentivos", () => {
    const g = limparGravaveis({ ...PARAMETROS_DEMO, embalagemPorCaixaCents: r.embalagemPorCaixaCents });
    expect(Object.keys(g.embalagemPorCaixaCents ?? {}).sort()).toEqual([...TAMANHOS_PEDIDOS].sort());
    const p: ParametrosFinanceirosVitre = { ...PARAMETROS_DEMO, embalagemPorCaixaCents: r.embalagemPorCaixaCents };
    const c = custosParaIncentivos(p)!; expect(c.embalagemCents).toBe(Math.max(...Object.values(r.embalagemPorCaixaCents))); // pior caixa (conservador)
    const v = calcularVariante({ sku: "DEMO-X", nome: "Fictício", variante: null, precoLojaCents: 20000, custoCents: 3000, caixa: "19,5x19,5x20" }, p);
    expect(v.situacao).toBe("completa"); // chave com vírgula/minúscula resolve a mesma caixa
  });
  test("formatos de custo: R$, milhar, vírgula, ponto com 2 casas; ambíguos e lixo são recusados", () => {
    expect(parseCustoCents("R$ 12,50").cents).toBe(1250); expect(parseCustoCents("1.234,56").cents).toBe(123456); expect(parseCustoCents("7,5").cents).toBe(750);
    expect(parseCustoCents("12.50").cents).toBe(1250); expect(parseCustoCents("8").cents).toBe(800);
    for (const ruim of ["1.234", "abc", "12,50,3", "", "R$"]) expect(parseCustoCents(ruim).cents).toBeNull();
  });
  test("CSV com BOM, CRLF, aspas e chaves com vírgula/minúscula é lido igual", () => {
    const base = completo().map(([c, v]) => [c === "19.5X19.5X20" ? "19,5 x 19,5 x 20" : c.toLowerCase(), `"${v}"`] as [string, string]);
    const x = conferirCotacao("﻿" + csv(base).replace(/\n/g, "\r\n"));
    expect(x.pronto).toBe(true); expect(x.embalagemPorCaixaCents).toEqual(r.embalagemPorCaixaCents);
  });
  test("parseCsv respeita aspas com ';' e '\"\"' dentro", () => {
    expect(parseCsv('a;"b;c";"d""e"\n')).toEqual([["a", "b;c", 'd"e']]);
  });
});

describe("conferirCotacao — o que NÃO pode passar", () => {
  const sem = (c: string) => completo().filter(([x]) => x !== c);
  test("caixa faltando ⇒ não pronto, nomeia a caixa e não inclui no mapa", () => {
    const x = conferirCotacao(csv(sem("70X50X80")));
    expect(x.pronto).toBe(false); expect(x.erros).toContainEqual(expect.objectContaining({ tipo: "caixa_faltando", caixa: "70X50X80" })); expect(x.embalagemPorCaixaCents["70X50X80"]).toBeUndefined(); expect(x.resumo.validas).toBe(28);
  });
  test.each([["0", "custo_nao_positivo"], ["0,00", "custo_nao_positivo"], ["-3,00", "custo_nao_positivo"], ["", "custo_ausente"], ["abc", "custo_invalido"], ["1.234", "custo_invalido"]])("custo %p ⇒ erro %s", (custo, tipo) => {
    const x = conferirCotacao(csv([...sem("20X20X20"), ["20X20X20", custo]]));
    expect(x.pronto).toBe(false); expect(x.erros).toContainEqual(expect.objectContaining({ tipo, caixa: "20X20X20" })); expect(x.embalagemPorCaixaCents["20X20X20"]).toBeUndefined();
  });
  test("duplicada com custos diferentes ⇒ erro; duplicada idêntica ⇒ só aviso", () => {
    const dif = conferirCotacao(csv([...completo(), ["20x20x20", "99,00"]]));
    expect(dif.pronto).toBe(false); expect(dif.erros).toContainEqual(expect.objectContaining({ tipo: "duplicada_conflito", caixa: "20X20X20" }));
    const ig = conferirCotacao(csv([...completo(), ["20X20X20", brl(custoFicticio("20X20X20"))]]));
    expect(ig.pronto).toBe(true); expect(ig.avisos).toContainEqual(expect.objectContaining({ tipo: "duplicada_igual", caixa: "20X20X20" }));
  });
  test("tamanho fora do padrão CxLxA ⇒ erro; caixa extra válida ⇒ aviso e fora do mapa", () => {
    expect(conferirCotacao(csv([...completo(), ["grande", "10,00"]])).erros).toContainEqual(expect.objectContaining({ tipo: "chave_invalida" }));
    const ex = conferirCotacao(csv([...completo(), ["99X99X99", "10,00"]]));
    expect(ex.pronto).toBe(true); expect(ex.avisos).toContainEqual(expect.objectContaining({ tipo: "caixa_fora_das_esperadas", caixa: "99X99X99" })); expect(ex.embalagemPorCaixaCents["99X99X99"]).toBeUndefined();
  });
  test("avisos: custo suspeito (baixo/alto), desconto por volume e incoerência com o tamanho", () => {
    const l = completo().map(([c, v]) => (c === "16X11X4" ? [c, "0,10"] : c === "90X55X15" ? [c, "500,00"] : c === "70X50X80" ? [c, "2,00"] : [c, v]) as [string, string, string?, string?]);
    l.push(["53X35X8", brl(custoFicticio("53X35X8")), "Fornecedor Fictício", "5% acima de 500"]); l.splice(l.findIndex((x) => x[0] === "53X35X8"), 1);
    const x = conferirCotacao(csv(l));
    const tipos = x.avisos.map((a) => a.tipo);
    expect(tipos).toEqual(expect.arrayContaining(["custo_suspeito_baixo", "custo_suspeito_alto", "desconto_por_volume", "custo_incoerente_com_tamanho"]));
    expect(x.pronto).toBe(true); // avisos não bloqueiam; erros sim
  });
  test("cabeçalho sem as colunas obrigatórias ou arquivo vazio ⇒ não pronto", () => {
    expect(conferirCotacao("Nome;Valor\nA;1\n").erros[0]).toMatchObject({ tipo: "cabecalho" });
    expect(conferirCotacao("").erros[0]).toMatchObject({ tipo: "arquivo_vazio" });
  });
});

describe("CLI (somente leitura): códigos de saída e saída JSON local opcional", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cotacao-caixas-"));
  const rodar = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  test("completo ⇒ exit 0, imprime o texto da Central e grava o JSON pedido; incompleto ⇒ exit 1; sem argumento ⇒ exit 2", () => {
    const ok = path.join(dir, "ok.csv"), parcial = path.join(dir, "parcial.csv"), out = path.join(dir, "saida.json");
    fs.writeFileSync(ok, csv(completo())); fs.writeFileSync(parcial, csv(completo().slice(0, 10)));
    const a = rodar(ok, "--json-out", out); expect(a.status).toBe(0); expect(a.stdout).toMatch(/Caixas válidas: 29\/29/); expect(a.stdout).toMatch(/Custo de embalagem por caixa/); expect(a.stdout).toMatch(/14X40X30=/);
    expect(JSON.parse(fs.readFileSync(out, "utf8"))).toMatchObject({ pronto: true }); expect(Object.keys(JSON.parse(fs.readFileSync(out, "utf8")).embalagemPorCaixaCents)).toHaveLength(29);
    const b = rodar(parcial); expect(b.status).toBe(1); expect(b.stdout).toMatch(/NÃO PRONTO/); expect(b.stdout).not.toMatch(/Cole em Central/);
    expect(rodar().status).toBe(2); expect(rodar(path.join(dir, "nao_existe.csv")).status).toBe(2);
  });
  test("o script não toca rede nem Firestore e só grava com --json-out", () => {
    const src = fs.readFileSync(SCRIPT, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(src).not.toMatch(/firebase|firestore|fetch\(|https?:\/\/|require\('(http|https|net|child_process)'\)/);
    expect((src.match(/writeFileSync/g) ?? []).length).toBe(1);
  });
});

describe("lacunas: custo de embalagem ou margem mínima ausentes no simulador e na aprovação", () => {
  const regra = regrasIniciaisDemo(Date.parse("2026-12-14T00:00:00-03:00")).find((r) => r.id === "demo_campanha")!;
  const T0 = Date.parse("2026-12-14T00:00:00-03:00");
  const pronta = { ...regra, id: "demo_lac", desconto: { tipo: "percentual" as const, valor: 10 }, descontoMaximoCents: 3000, margemMinimaPct: 30, elegiveis: { produtoIds: [], colecoes: ["demo_maquiagem"] }, validade: { inicio: T0, fim: T0 + 6 * 86400e3 }, limites: { total: 10, porCliente: 1 }, canais: ["chat_site" as const] };
  const aprovar = (custos: CustosComerciais | null, over: Record<string, unknown> = {}) => aplicarAcaoRegra({ ...pronta, ...over, estado: "rascunho" } as typeof regra, { acao: "aprovar" }, "master", PRODUTOS_DEMO, custos ?? CUSTOS_NAO_INFORMADOS, T0);

  test("embalagem ausente na estrutura ⇒ simulador marca a variante 'embalagem_sem_custo' (nenhum cenário calculado) e a aprovação fica bloqueada", () => {
    const p: ParametrosFinanceirosVitre = { ...PARAMETROS_DEMO, embalagemPorCaixaCents: { "99X99X99": 500 } };
    const v = calcularVariante({ sku: "DEMO-PG-P", nome: "F", variante: null, precoLojaCents: 16500, custoCents: 2300, caixa: "27X18X9" }, p);
    expect(v).toMatchObject({ situacao: "embalagem_sem_custo", cenarios: [], precoMinimoCents: null, descontoMaximoPct: null });
    const sem = custosParaIncentivos({ ...PARAMETROS_DEMO, embalagemPorCaixaCents: null });
    expect(sem).toBeNull(); expect(aprovar(sem)).toMatchObject({ ok: false, erro: "MARGEM_NAO_VERIFICADA" });
  });
  test("embalagem null ou ausente dentro de custos comerciais bloqueia citando o campo (nunca zero implícito)", () => {
    const c = custosParaIncentivos(PARAMETROS_DEMO)!;
    for (const falta of [null, undefined, Number.NaN, -1]) {
      const x = aprovar({ ...c, embalagemCents: falta as unknown as number });
      expect(x).toMatchObject({ ok: false, erro: "MARGEM_NAO_VERIFICADA" }); expect(x.ok ? [] : x.detalhes).toEqual(["CUSTOS_COMERCIAIS_NAO_INFORMADOS: embalagemCents"]);
    }
  });
  test("margem mínima ausente: simulador não inventa preço mínimo/desconto máximo e a aprovação cita MARGEM_MINIMA_NAO_DEFINIDA", () => {
    const p: ParametrosFinanceirosVitre = { ...PARAMETROS_DEMO, margemMinimaPct: null };
    const v = calcularVariante({ sku: "DEMO-PG-P", nome: "F", variante: null, precoLojaCents: 16500, custoCents: 2300, caixa: "27X18X9" }, p);
    expect(v.situacao).toBe("completa"); expect(v.precoMinimoCents).toBeNull(); expect(v.descontoMaximoPct).toBeNull();
    for (const c of v.cenarios) { expect(c.calculado).toBe(true); expect(c.precoMinimoCents).toBeNull(); expect(c.descontoMaximoPct).toBeNull(); }
    const x = aprovar(custosParaIncentivos(PARAMETROS_DEMO)!, { margemMinimaPct: null });
    expect(x).toMatchObject({ ok: false, erro: "MARGEM_NAO_VERIFICADA" }); expect(x.ok ? [] : x.detalhes).toEqual(["MARGEM_MINIMA_NAO_DEFINIDA"]);
  });
  test("embalagem E margem mínima ausentes juntas: os dois bloqueios aparecem (nada é compensado)", () => {
    const x = aprovar(CUSTOS_NAO_INFORMADOS, { margemMinimaPct: null });
    expect(x.ok).toBe(false); const d = x.ok ? [] : x.detalhes ?? [];
    expect(d.some((s) => /^CUSTOS_COMERCIAIS_NAO_INFORMADOS: .*embalagemCents/.test(s))).toBe(true); expect(d).toContain("MARGEM_MINIMA_NAO_DEFINIDA");
  });
  test("tabela PARCIAL: o custo de embalagem dos incentivos é o da caixa mais cara INFORMADA (limitação conhecida: caixas sem custo não entram) — por isso o conferidor exige 29/29", () => {
    const parcial = custosParaIncentivos({ ...PARAMETROS_DEMO, embalagemPorCaixaCents: { "14X40X30": 700, "16X11X4": 300 } })!;
    expect(parcial.embalagemCents).toBe(700); // subestima se a caixa 70X50X80 (não informada) for a usada
    const cheia = conferirCotacao(csv(completo())); expect(cheia.pronto).toBe(true);
    const parc = conferirCotacao(csv(completo().slice(0, 2))); expect(parc.pronto).toBe(false); expect(parc.resumo.faltando).toBe(27);
  });
  test("a higienização do ERP descarta custo de embalagem negativo, não numérico e chave inválida (nada vira zero)", () => {
    const g = limparGravaveis({ embalagemPorCaixaCents: { "27x18x9": 600, "20X20X20": -5, "48X37X12": "abc", "grande": 100 } });
    expect(g.embalagemPorCaixaCents).toEqual({ "27X18X9": 600 });
  });
});
