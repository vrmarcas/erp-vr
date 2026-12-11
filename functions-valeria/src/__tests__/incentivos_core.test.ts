import { aplicarAcaoRegra, analisarMargem, CUSTOS_NAO_INFORMADOS, ofertaPermitida, validarRegra, registrarEvento, descontoCents, type CustosComerciais, type RegraIncentivo } from "../inteligencia/incentivos_core";
import { PRODUTOS_DEMO, regrasIniciaisDemo } from "../inteligencia/incentivos_callable";

const NOW = Date.parse("2026-12-11T15:00:00Z");
const CUSTOS: CustosComerciais = { taxaGatewayPct: 4, taxaParcelamentoPct: 2, descontoPixPct: 0, impostosPct: 6, embalagemCents: 300, freteSubsidiadoCents: 0, outrosPct: 0 }; // fictícios
const base = () => regrasIniciaisDemo(NOW).find((r) => r.id === "demo_primeira")!;
const comMargem = (r: RegraIncentivo, pct: number): RegraIncentivo => ({ ...r, margemMinimaPct: pct, elegiveis: { produtoIds: [], colecoes: ["demo_maquiagem"] } });
const ctx = (over: Partial<Parameters<typeof ofertaPermitida>[1]> = {}) => ({ canal: "chat_site" as const, produtoIds: ["demo_p1"], colecoesPorProduto: Object.fromEntries(PRODUTOS_DEMO.map((p) => [p.produtoId, p.colecoes])), subtotalCents: 18990, clienteId: null, comprasAnteriores: 0, jaTemPromocao: false, now: NOW + 1000, canaisExternosLiberados: false, consentimentoContato: false, ...over });

describe("Fase 5 — incentivos comerciais (demonstração)", () => {
  test("todas as regras de exemplo nascem em rascunho, sem margem mínima (o Master define) — nada é sugerido", () => {
    for (const r of regrasIniciaisDemo(NOW)) { expect(r.estado).toBe("rascunho"); expect(r.margemMinimaPct).toBeNull(); }
  });

  test("sem custos comerciais informados a aprovação é BLOQUEADA (nunca presume custo zero)", () => {
    const r = comMargem(base(), 40);
    const m = analisarMargem(r, PRODUTOS_DEMO, CUSTOS_NAO_INFORMADOS);
    expect(m.ok).toBe(false); expect(m.bloqueios[0]).toMatch(/^CUSTOS_COMERCIAIS_NAO_INFORMADOS/);
    const a = aplicarAcaoRegra(r, { acao: "aprovar" }, "master", PRODUTOS_DEMO, CUSTOS_NAO_INFORMADOS, NOW);
    expect(a).toMatchObject({ ok: false, erro: "MARGEM_NAO_VERIFICADA" });
  });

  test("margem calculada sobre o líquido (custo + custos variáveis); abaixo do mínimo bloqueia", () => {
    const r = comMargem(base(), 40);
    const m = analisarMargem(r, PRODUTOS_DEMO, CUSTOS);
    const p1 = m.porProduto.find((x) => x.produtoId === "demo_p1")!;
    // 189,90 − 10% (18,99 ≤ teto 30) = 170,91; (170,91 − 42 − 12% de 170,91 − 3) / 170,91 = 61,7%
    expect(p1.precoLiquidoCents).toBe(17091); expect(p1.margemPct).toBeCloseTo(61.7, 1);
    expect(m.ok).toBe(true);
    expect(analisarMargem(comMargem(base(), 70), PRODUTOS_DEMO, CUSTOS).bloqueios.some((b) => b.startsWith("MARGEM_ABAIXO_DO_MINIMO"))).toBe(true);
  });

  test("produto elegível sem custo no ERP bloqueia a regra", () => {
    const r: RegraIncentivo = { ...base(), margemMinimaPct: 10, elegiveis: { produtoIds: [], colecoes: ["demo_lavabo"] } };
    expect(analisarMargem(r, PRODUTOS_DEMO, CUSTOS).bloqueios.some((b) => b.startsWith("PRODUTOS_SEM_CUSTO_NO_ERP"))).toBe(true);
  });

  test("teto do desconto e validações estruturais", () => {
    expect(descontoCents({ ...base(), desconto: { tipo: "percentual", valor: 50 }, descontoMaximoCents: 3000 }, 34990)).toBe(3000);
    expect(validarRegra({ ...base(), descontoMaximoCents: null })).toContain("DESCONTO_MAXIMO_OBRIGATORIO_PARA_PERCENTUAL");
    expect(validarRegra({ ...base(), tipo: "recuperacao_carrinho", canais: ["site_exibicao"] })).toContain("RECUPERACAO_NAO_E_EXIBICAO_PUBLICA");
    expect(validarRegra({ ...base(), tipo: "ticket_medio", valorMinimoCompraCents: null })).toContain("TICKET_MEDIO_EXIGE_VALOR_MINIMO");
    expect(validarRegra({ ...base(), textoOficial: "Ganhe 20% na primeira compra" })).toContain("TEXTO_OFICIAL_DIVERGE_DO_DESCONTO");
  });

  test("ciclo: aprovar → pausar (motivo) → reativar volta a rascunho; auditoria registra quem e quando", () => {
    let r = comMargem(base(), 40);
    const a = aplicarAcaoRegra(r, { acao: "aprovar" }, "uid_master", PRODUTOS_DEMO, CUSTOS, NOW); expect(a.ok).toBe(true); if (!a.ok) return; r = a.regra;
    expect(aplicarAcaoRegra(r, { acao: "pausar", motivo: "" }, "uid_master", PRODUTOS_DEMO, CUSTOS, NOW)).toMatchObject({ ok: false, erro: "MOTIVO_OBRIGATORIO" });
    const p = aplicarAcaoRegra(r, { acao: "pausar", motivo: "fim do estoque" }, "uid_master", PRODUTOS_DEMO, CUSTOS, NOW); if (!p.ok) throw new Error();
    const v = aplicarAcaoRegra(p.regra, { acao: "reativar" }, "uid_master", PRODUTOS_DEMO, CUSTOS, NOW); if (!v.ok) throw new Error();
    expect(v.regra.estado).toBe("rascunho");
    expect(v.regra.auditoria.map((x) => x.acao).slice(-3)).toEqual(["aprovada", "pausada", "voltou_a_rascunho"]);
    expect(v.regra.auditoria.every((x) => x.em && x.por)).toBe(true);
  });

  test("a ValerIA só oferece regra APROVADA, vigente, no canal certo — e devolve só o texto oficial", () => {
    const rasc = comMargem(base(), 40);
    expect(ofertaPermitida([rasc], ctx())).toBeNull(); // rascunho nunca
    const a = aplicarAcaoRegra(rasc, { acao: "aprovar" }, "m", PRODUTOS_DEMO, CUSTOS, NOW); if (!a.ok) throw new Error();
    expect(ofertaPermitida([a.regra], ctx())).toEqual({ regraId: "demo_primeira", textoOficial: a.regra.textoOficial, codigoCupomExterno: null });
    expect(ofertaPermitida([a.regra], ctx({ now: NOW + 40 * 86400e3 }))).toBeNull(); // vencida
    expect(ofertaPermitida([a.regra], ctx({ comprasAnteriores: null }))).toBeNull(); // desconhecido ≠ primeira compra
    expect(ofertaPermitida([a.regra], ctx({ produtoIds: ["demo_p3"] }))).toBeNull(); // fora da elegibilidade
    expect(ofertaPermitida([a.regra], ctx({ jaTemPromocao: true }))).toBeNull(); // não acumulável
  });

  test("canais externos (WhatsApp/recuperação) ficam bloqueados sem liberação + consentimento", () => {
    const r: RegraIncentivo = { ...comMargem(base(), 40), canais: ["recuperacao_whatsapp"], tipo: "recuperacao_carrinho" };
    const a = aplicarAcaoRegra(r, { acao: "aprovar" }, "m", PRODUTOS_DEMO, CUSTOS, NOW); if (!a.ok) throw new Error(JSON.stringify(a));
    expect(ofertaPermitida([a.regra], ctx({ canal: "recuperacao_whatsapp" }))).toBeNull();
    expect(ofertaPermitida([a.regra], ctx({ canal: "recuperacao_whatsapp", canaisExternosLiberados: true }))).toBeNull();
    expect(ofertaPermitida([a.regra], ctx({ canal: "recuperacao_whatsapp", canaisExternosLiberados: true, consentimentoContato: true }))).not.toBeNull();
  });

  test("limites por cliente e total + auditoria de concessão/utilização", () => {
    const a = aplicarAcaoRegra(comMargem(base(), 40), { acao: "aprovar" }, "m", PRODUTOS_DEMO, CUSTOS, NOW); if (!a.ok) throw new Error();
    let r = registrarEvento(a.regra, "concessao", "cli_hash_1", "chat_site", "valeria", NOW);
    expect(ofertaPermitida([r], ctx({ clienteId: "cli_hash_1" }))).toBeNull(); // porCliente = 1
    expect(ofertaPermitida([r], ctx({ clienteId: "cli_hash_2" }))).not.toBeNull();
    r = registrarEvento(r, "utilizacao", "cli_hash_1", "chat_site", "checkout", NOW);
    expect(r.usos).toMatchObject({ concedidos: 1, utilizados: 1 });
    expect(r.auditoria.slice(-2).map((x) => x.acao)).toEqual(["concessao", "utilizacao"]);
  });
});
