/** Fase 5 · 5.11 — relatório da simulação de retenção (sintético; nada é apagado). */
import * as fs from "fs";
import * as path from "path";
import { POLITICA_PROPOSTA, planejarRetencao } from "../inteligencia/retencao_historico_core";
import { gerarRelatorioRetencao, relatorioCsv, relatorioMarkdown, executarRetencao, EXCLUSAO_AUTOMATICA_ATIVA, type RegistroRetencao } from "../inteligencia/retencao_relatorio";

const D = 86400e3, NOW = Date.parse("2026-12-12T12:00:00Z");
const ago = (d: number) => NOW - d * D;
/** Fixtures "verificadas e limpas": cada registro traz os dados/vínculos que o relatório exige (sem isso sairia INCONCLUSIVO). */
const verificado = (r: RegistroRetencao): RegistroRetencao => {
  if (r.isTeste) return r;
  if (r.colecao === "atendimentos") return { ...r, dados: { status: r.encerradoEm ? "resolvido" : "aberto" }, vinculados: { pedidos: [] } };
  if (r.colecao === "valeria_contatos_voluntarios") return { ...r, dados: { registros: [] }, vinculados: { lead: null } };
  if (r.colecao === "valeria_transferencias") return { ...r, dados: { status: "expirado", expiraEm: r.createdAt + 7 * D } };
  return r;
};
const R: RegistroRetencao[] = ([
  // R2 atendimentos (180 d após encerramento)
  { colecao: "atendimentos", id: "A_elegivel", createdAt: ago(400), encerradoEm: ago(200) },
  { colecao: "atendimentos", id: "A_guarda_legal", createdAt: ago(400), encerradoEm: ago(200), protecoes: ["guarda_legal"] },
  { colecao: "atendimentos", id: "A_pedido_andamento", createdAt: ago(400), encerradoEm: ago(200), protecoes: ["pedido_em_andamento"] },
  { colecao: "atendimentos", id: "A_disputa_e_fiscal", createdAt: ago(400), encerradoEm: ago(300), protecoes: ["disputa_aberta", "retencao_fiscal"] },
  { colecao: "atendimentos", id: "A_recente", createdAt: ago(400), encerradoEm: ago(10) },
  { colecao: "atendimentos", id: "A_limite_exato", createdAt: ago(400), encerradoEm: ago(180) }, // 180 dias exatos: NÃO vence (> estrito)
  { colecao: "atendimentos", id: "A_aberta_antiga", createdAt: ago(900) },                      // em andamento: nunca vence
  // R1 teste (7 d)
  { colecao: "atendimentos", id: "T_teste_velho", createdAt: ago(30), isTeste: true },
  { colecao: "atendimentos", id: "T_teste_novo", createdAt: ago(2), isTeste: true },
  // R3 rastros (90 d)
  { colecao: "valeria_web_turn_traces", id: "TR_velho", createdAt: ago(120) },
  { colecao: "valeria_web_turn_traces", id: "TR_novo", createdAt: ago(5) },
  // R4 eventos (365 d)
  { colecao: "valeria_web_events", id: "EV_velho", createdAt: ago(500) },
  // R5/R6 transferências
  { colecao: "valeria_transferencias", id: "VT_velha", createdAt: ago(45) },
  { colecao: "valeria_transferencias_tentativas", id: "TT_velha", createdAt: ago(3) },
  // R7 contatos voluntários: opt-in ativo protege
  { colecao: "valeria_contatos_voluntarios", id: "C_optin", createdAt: ago(800), protecoes: ["optin_ativo"] },
  { colecao: "valeria_contatos_voluntarios", id: "C_sem_optin", createdAt: ago(800) },
  { colecao: "colecao_desconhecida", id: "X", createdAt: ago(9999) },
] as RegistroRetencao[]).map(verificado);
const rel = gerarRelatorioRetencao(R, POLITICA_PROPOSTA, NOW);
const ids = (l: Array<{ id: string }>) => l.map((x) => x.id).sort();

describe("5.11 — relatório de simulação do primeiro corte", () => {
  test("primeiro corte: exatamente os registros vencidos e SEM proteção, cada um com sua regra", () => {
    expect(ids(rel.primeiroCorte)).toEqual(["A_elegivel", "C_sem_optin", "EV_velho", "TR_velho", "TT_velha", "T_teste_velho", "VT_velha"]);
    const regra = Object.fromEntries(rel.primeiroCorte.map((l) => [l.id, l.regra]));
    expect(regra).toEqual({ A_elegivel: "R2_ATENDIMENTO_ENCERRADO", C_sem_optin: "R7_CONTATO_VOLUNTARIO", EV_velho: "R4_EVENTO_WIDGET", T_teste_velho: "R1_TESTE", TR_velho: "R3_RASTRO_TECNICO", TT_velha: "R6_TENTATIVAS", VT_velha: "R5_TRANSFERENCIA" });
  });
  test("cada linha traz regra, referência, idade em dias, limite e motivo", () => {
    const l = rel.primeiroCorte.find((x) => x.id === "A_elegivel")!;
    expect(l).toMatchObject({ regra: "R2_ATENDIMENTO_ENCERRADO", ref: "atendimentos/A_elegivel", idadeDias: 200, limiteDias: 180, colecao: "atendimentos" });
    expect(l.motivo).toBe("encerrada há mais de 180 dias");
    expect(rel.primeiroCorte.find((x) => x.id === "T_teste_velho")).toMatchObject({ idadeDias: 30, limiteDias: 7 });
  });
  test("protegidos: vencidos que NÃO entram, com o motivo da proteção (cada tipo)", () => {
    expect(ids(rel.protegidos)).toEqual(["A_disputa_e_fiscal", "A_guarda_legal", "A_pedido_andamento", "C_optin"]);
    const p = Object.fromEntries(rel.protegidos.map((l) => [l.id, l]));
    expect(p.A_guarda_legal.motivo).toMatch(/guarda legal/); expect(p.A_pedido_andamento.motivo).toMatch(/pedido em andamento/);
    expect(p.C_optin.motivo).toMatch(/opt-in ativo/); expect(p.A_disputa_e_fiscal.protecoes).toEqual(["disputa_aberta", "retencao_fiscal"]);
    expect(p.A_disputa_e_fiscal.motivo).toMatch(/disputa.*fiscal/);
    expect(rel.primeiroCorte.some((l) => rel.protegidos.some((q) => q.id === l.id))).toBe(false); // disjuntos
  });
  test("mantidos: recente, no limite exato, aberta antiga, teste novo — cada um com o porquê", () => {
    const m = Object.fromEntries(rel.mantidos.map((l) => [l.id, l.motivo]));
    expect(m.A_recente).toMatch(/dentro do prazo \(10 de 180/); expect(m.A_limite_exato).toMatch(/dentro do prazo \(180 de 180/);
    expect(m.A_aberta_antiga).toMatch(/em andamento/); expect(m.T_teste_novo).toMatch(/dentro do prazo/); expect(m.TR_novo).toBeDefined();
  });
  test("coleção desconhecida é ignorada (nunca entra no corte nem nos mantidos)", () => {
    expect([...rel.primeiroCorte, ...rel.protegidos, ...rel.mantidos].some((l) => l.id === "X")).toBe(false);
  });
  test("totais por regra e gerais batem com as listas e com o planejador original", () => {
    expect(rel.totais.primeiroCorte).toBe(7); expect(rel.totais.protegidos).toBe(4);
    expect(rel.totais.porRegra.R2_ATENDIMENTO_ENCERRADO).toEqual({ primeiroCorte: 1, protegidos: 3, mantidos: 3, inconclusivos: 0 });
    expect(rel.totais.porRegra.R7_CONTATO_VOLUNTARIO).toEqual({ primeiroCorte: 1, protegidos: 1, mantidos: 0, inconclusivos: 0 });
    const soma = Object.values(rel.totais.porRegra).reduce((a, t) => a + t.primeiroCorte + t.protegidos + t.mantidos, 0);
    expect(soma).toBe(rel.primeiroCorte.length + rel.protegidos.length + rel.mantidos.length + rel.inconclusivos.length);
    // consistência: corte + protegidos == tudo o que o planejador (sem proteção) venceria
    expect(rel.totais.primeiroCorte + rel.totais.protegidos + rel.totais.inconclusivos).toBe(planejarRetencao(R, POLITICA_PROPOSTA, NOW).total);
  });
  test("determinístico: mesma entrada ⇒ mesma saída (JSON, CSV e markdown idênticos)", () => {
    const b = gerarRelatorioRetencao([...R].reverse(), POLITICA_PROPOSTA, NOW);
    expect(JSON.stringify(b)).toBe(JSON.stringify(rel)); expect(relatorioCsv(b)).toBe(relatorioCsv(rel)); expect(relatorioMarkdown(b)).toBe(relatorioMarkdown(rel));
  });
  test("saídas legíveis: JSON marca simulação, CSV tem cabeçalho e uma linha por registro, markdown tem totais", () => {
    expect(rel).toMatchObject({ dryRun: true, simulacao: true, exclusaoAutomaticaAtiva: false, origem: "sintetico" });
    const csv = relatorioCsv(rel).trim().split("\n");
    expect(csv[0]).toBe("situacao,regra,registro,idade_dias,limite_dias,motivo");
    expect(csv.length).toBe(1 + rel.primeiroCorte.length + rel.protegidos.length + rel.mantidos.length + rel.inconclusivos.length);
    expect(csv.some((l) => l.startsWith("primeiro_corte,R2_ATENDIMENTO_ENCERRADO,"))).toBe(true);
    const md = relatorioMarkdown(rel);
    expect(md).toMatch(/nada foi apagado/i); expect(md).toMatch(/\| R2_ATENDIMENTO_ENCERRADO \| 1 \| 3 \| 0 \| 3 \|/); expect(md).toMatch(/Protegidos \(não entram\)/);
  });
  test("a simulação não recebe nem chama nenhuma API de escrita/exclusão", () => {
    for (const f of ["retencao_relatorio.ts", "retencao_protecao.ts"]) {
      const src = fs.readFileSync(path.join(__dirname, "..", "inteligencia", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(src).not.toMatch(/firebase-admin|firestore|\.delete\(|\.set\(|\.update\(|fetch\(|require\(/);
    }
  });
});

describe("5.11 — exclusão automática permanece DESLIGADA", () => {
  test("executarRetencao recusa e nunca chama apagar (nem com relatório válido)", async () => {
    const apagar = jest.fn();
    expect(EXCLUSAO_AUTOMATICA_ATIVA).toBe(false);
    await expect(executarRetencao(rel, { apagar })).rejects.toThrow("EXCLUSAO_AUTOMATICA_DESLIGADA");
    expect(apagar).not.toHaveBeenCalled();
  });
  test("origem não sintética é recusada na geração do relatório", () => {
    expect(() => gerarRelatorioRetencao(R, POLITICA_PROPOSTA, NOW, "real" as never)).toThrow("ANALISE_REAL_DESLIGADA");
  });
  test("nenhum agendador/trigger usa o planejador: só o callable de consulta (somente leitura)", () => {
    const raiz = path.join(__dirname, "..");
    const usos: string[] = [];
    const varre = (d: string) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) { if (f !== "__tests__" && f !== "node_modules") varre(p); } else if (f.endsWith(".ts") && !f.endsWith(".test.ts") && /planejarRetencao|executarRetencao|gerarRelatorioRetencao/.test(fs.readFileSync(p, "utf8"))) usos.push(path.relative(raiz, p)); } };
    varre(raiz);
    expect(usos.sort()).toEqual(["inteligencia/inteligencia_callable.ts", "inteligencia/retencao_historico_core.ts", "inteligencia/retencao_relatorio.ts"]);
    const agend = fs.readFileSync(path.join(raiz, "inteligencia", "inteligencia_callable.ts"), "utf8");
    expect(agend).not.toMatch(/pubsub\.schedule|executarRetencao/);
  });
});
