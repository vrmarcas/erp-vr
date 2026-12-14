/** Fase 5B · 5.11 — proteções derivadas de campos que existem no modelo; o que não dá para verificar sai INCONCLUSIVO. Só dados fictícios. */
import * as fs from "fs";
import * as path from "path";
import { POLITICA_PROPOSTA } from "../inteligencia/retencao_historico_core";
import {
  gerarRelatorioRetencao, executarRetencao, relatorioCsv, relatorioMarkdown, EXCLUSAO_AUTOMATICA_ATIVA, AGENDAMENTO_RETENCAO_ATIVO, ANALISE_CONVERSAS_REAIS_ATIVA, type RegistroRetencao,
} from "../inteligencia/retencao_relatorio";

const D = 86400e3, NOW = Date.parse("2026-12-14T12:00:00Z");
const ago = (d: number) => NOW - d * D;
const fut = (d: number) => NOW + d * D;
const atd = (id: string, dados: Record<string, unknown>, vinculados: RegistroRetencao["vinculados"] = { pedidos: [] }, extra: Partial<RegistroRetencao> = {}): RegistroRetencao =>
  ({ colecao: "atendimentos", id, createdAt: ago(400), encerradoEm: ago(250), dados: { status: "resolvido", ...dados }, vinculados, ...extra });
const pedido = (o: Record<string, unknown>) => ({ reference: "P1", status: "paid", everPaid: true, verification: { state: "confirmado" }, retencaoAte: fut(1000), ...o });

const rel = (r: RegistroRetencao[]) => gerarRelatorioRetencao(r, POLITICA_PROPOSTA, NOW);
const achar = (x: ReturnType<typeof rel>, id: string) => {
  for (const [sit, l] of [["primeiroCorte", x.primeiroCorte], ["protegidos", x.protegidos], ["inconclusivos", x.inconclusivos], ["mantidos", x.mantidos]] as const) { const h = l.find((i) => i.id === id); if (h) return { sit, h }; }
  throw new Error("não encontrado " + id);
};

describe("atendimentos — proteções comprovadas por campos existentes", () => {
  const x = rel([
    atd("limpo", {}),
    atd("orcamento", { orcamentoId: "orc_1" }),
    atd("oportunidade", { oportunidadeId: "op_1" }),
    atd("cliente", { clienteId: "c_1" }),
    atd("pedido_pago", {}, { pedidos: [pedido({})] }),
    atd("pedido_aberto", {}, { pedidos: [pedido({ status: "pending_payment", everPaid: false })] }),
    atd("chargeback", {}, { pedidos: [pedido({ status: "charged_back", chargebackCents: 1000 })] }),
    atd("reembolso", {}, { pedidos: [pedido({ status: "refunded", refundedCents: 500 })] }),
    atd("exclusao_titular", { exclusaoSolicitadaEm: ago(100) }),
    atd("retencao_ate_futura", { retencaoAte: fut(30) }),
    atd("aguardando_humano_antigo", { status: "aguardando_humano" }, { pedidos: [] }, { encerradoEm: null }),
  ]);
  test("sem nenhuma proteção e tudo verificado: entra no primeiro corte com regra R2", () => {
    const { sit, h } = achar(x, "limpo"); expect(sit).toBe("primeiroCorte"); expect(h.regra).toBe("R2_ATENDIMENTO_ENCERRADO"); expect(h.motivo).toMatch(/encerrada há mais de 180/);
  });
  test.each([
    ["orcamento", "P6_ORCAMENTO_VINCULADO", "orcamento_vinculado"], ["oportunidade", "P7_VINCULO_CRM", "vinculo_crm"], ["cliente", "P7_VINCULO_CRM", "vinculo_crm"],
    ["pedido_pago", "P4_PEDIDO_PAGO", "pedido_confirmado"], ["pedido_aberto", "P2_PEDIDO_EM_ABERTO", "pedido_em_andamento"], ["chargeback", "P3_PEDIDO_CHARGEBACK", "disputa_aberta"],
    ["reembolso", "P3_PEDIDO_REEMBOLSO", "disputa_aberta"], ["exclusao_titular", "P8_REGISTRO_DE_EXCLUSAO", "registro_de_exclusao"], ["retencao_ate_futura", "P9_RETENCAO_ATE_VIGENTE", "retencao_explicita_vigente"],
  ])("%s é PROTEGIDO pela regra %s (%s) e o motivo cita o id da regra", (id, regra, motivo) => {
    const { sit, h } = achar(x, id);
    expect(sit).toBe("protegidos"); expect(h.regrasProtecao).toContain(regra); expect(h.protecoes).toContain(motivo); expect(h.motivo).toContain(regra); expect(h.regra).toBe("R2_ATENDIMENTO_ENCERRADO");
  });
  test("pedido pago dentro do prazo fiscal soma a proteção fiscal (P5)", () => { expect(achar(x, "pedido_pago").h.regrasProtecao).toEqual(expect.arrayContaining(["P4_PEDIDO_PAGO", "P5_PEDIDO_PRAZO_FISCAL"])); });
  test("atendimento ainda em andamento nunca vence (mantido)", () => { const { sit, h } = achar(x, "aguardando_humano_antigo"); expect(sit).toBe("mantidos"); expect(h.motivo).toMatch(/em andamento/); });
});

describe("o que o sistema NÃO consegue verificar sai INCONCLUSIVO (nem apagado nem liberado)", () => {
  const x = rel([
    atd("pedidos_nao_consultados", {}, {}),                                        // vínculo não consultado (undefined)
    { colecao: "atendimentos", id: "pedidos_vinculo_ausente", createdAt: ago(400), encerradoEm: ago(250), dados: { status: "resolvido" } },
    atd("status_estranho", { status: "arquivado_por_ia" }),
    atd("sem_status", { status: undefined }),
    atd("resolvido_com_pedido_humano", { requiresHuman: true }),
    atd("pago_nao_verificado", {}, { pedidos: [pedido({ everPaid: false, verification: { state: "indisponivel" } })] }),
    atd("pedido_status_desconhecido", {}, { pedidos: [pedido({ status: "xyz" })] }),
    atd("pedido_apos_prazo_fiscal", {}, { pedidos: [pedido({ retencaoAte: ago(10) })] }),
    atd("pedido_sem_retencao_ate", {}, { pedidos: [pedido({ retencaoAte: undefined })] }),
    { colecao: "atendimentos", id: "sem_dados", createdAt: ago(400), encerradoEm: ago(250) },
    atd("resolvido_sem_data", {}, { pedidos: [] }, { encerradoEm: null }),
    { colecao: "valeria_contatos_voluntarios", id: "contato_lead_nao_consultado", createdAt: ago(500), dados: { registros: [] }, vinculados: {} },
    { colecao: "valeria_contatos_voluntarios", id: "contato_sem_registros", createdAt: ago(500), dados: {}, vinculados: { lead: null } },
    { colecao: "valeria_contatos_voluntarios", id: "contato_lead_sem_etapa", createdAt: ago(500), dados: { registros: [] }, vinculados: { lead: {} } },
    { colecao: "valeria_transferencias", id: "transf_incompleta", createdAt: ago(60), dados: { status: "emitido" } },
    { colecao: "valeria_recuperacao_tentativas", id: "tent_sem_retencao_ate", createdAt: ago(300), dados: {} },
  ]);
  test.each([
    ["pedidos_nao_consultados", "I1_PEDIDOS_NAO_CONSULTADOS"], ["pedidos_vinculo_ausente", "I1_PEDIDOS_NAO_CONSULTADOS"], ["status_estranho", "I6_STATUS_DESCONHECIDO"], ["sem_status", "I6_STATUS_DESCONHECIDO"],
    ["resolvido_com_pedido_humano", "I7_RESOLVIDO_COM_PEDIDO_HUMANO"], ["pago_nao_verificado", "I3_PEDIDO_PAGO_NAO_VERIFICADO"], ["pedido_status_desconhecido", "I2_PEDIDO_STATUS_DESCONHECIDO"],
    ["pedido_apos_prazo_fiscal", "I5_PEDIDO_APOS_PRAZO"], ["pedido_sem_retencao_ate", "I4_PEDIDO_SEM_RETENCAO_ATE"], ["sem_dados", "I0_SEM_DADOS"], ["resolvido_sem_data", "I14_SEM_DATA_ENCERRAMENTO"],
    ["contato_lead_nao_consultado", "I9_LEAD_NAO_CONSULTADO"], ["contato_sem_registros", "I8_CONTATO_SEM_REGISTROS"], ["contato_lead_sem_etapa", "I10_LEAD_SEM_ETAPA"],
    ["transf_incompleta", "I11_TRANSFERENCIA_INCOMPLETA"], ["tent_sem_retencao_ate", "I12_SEM_RETENCAO_ATE"],
  ])("%s → inconclusivo (%s)", (id, regraI) => {
    const { sit, h } = achar(x, id);
    expect(sit).toBe("inconclusivos"); expect(h.pendencias).toContain(regraI); expect(h.motivo).toMatch(/INCONCLUSIVO/); expect(h.motivo).toContain(regraI); expect(h.regra).toMatch(/^R\d/);
  });
  test("inconclusivo nunca está no primeiro corte, e os totais/CSV/markdown o mostram", () => {
    expect(x.primeiroCorte).toHaveLength(0);
    expect(x.totais.inconclusivos).toBe(x.inconclusivos.length);
    expect(relatorioCsv(x)).toMatch(/^inconclusivo,R2_ATENDIMENTO_ENCERRADO,/m);
    expect(relatorioMarkdown(x)).toMatch(/Inconclusivos \(tratados como protegidos/);
  });
  test("proteção comprovada prevalece e a pendência é só citada", () => {
    const y = rel([atd("orc_e_pend", { orcamentoId: "o1" }, {})]);
    const { sit, h } = achar(y, "orc_e_pend"); expect(sit).toBe("protegidos"); expect(h.pendencias).toContain("I1_PEDIDOS_NAO_CONSULTADOS"); expect(h.motivo).toMatch(/com pendências/);
  });
  test("registro NÃO vencido continua mantido, mesmo com pendência (não há o que decidir ainda)", () => {
    const y = rel([atd("recente", { status: "arquivado_por_ia" }, {}, { encerradoEm: ago(5) })]);
    expect(achar(y, "recente").sit).toBe("mantidos");
  });
});

describe("contatos, transferências, tentativas e pedidos", () => {
  const x = rel([
    { colecao: "valeria_contatos_voluntarios", id: "c_optin", createdAt: ago(500), dados: { registros: [{ consentimentoCampanhas: { aceito: true } }] }, vinculados: { lead: null } },
    { colecao: "valeria_contatos_voluntarios", id: "c_lead_trabalhado", createdAt: ago(500), dados: { registros: [] }, vinculados: { lead: { etapa: "proposta" } } },
    { colecao: "valeria_contatos_voluntarios", id: "c_lead_virgem", createdAt: ago(500), dados: { registros: [{ consentimentoCampanhas: { aceito: false } }] }, vinculados: { lead: { etapa: "ia_novo" } } },
    { colecao: "valeria_contatos_voluntarios", id: "c_sem_lead", createdAt: ago(500), dados: { registros: [] }, vinculados: { lead: null } },
    { colecao: "valeria_transferencias", id: "t_ativa", createdAt: ago(40), dados: { status: "clicado", expiraEm: fut(1) } },
    { colecao: "valeria_transferencias", id: "t_expirada", createdAt: ago(40), dados: { status: "expirado", expiraEm: ago(33) } },
    { colecao: "valeria_recuperacao_tentativas", id: "r_vigente", createdAt: ago(10), dados: { retencaoAte: fut(170) } },
    { colecao: "valeria_recuperacao_tentativas", id: "r_vencida", createdAt: ago(200), dados: { retencaoAte: ago(20) } },
    { colecao: "valeria_web_orders", id: "o_fiscal", createdAt: ago(400), dados: pedido({}) },
    { colecao: "valeria_web_orders", id: "o_pos_prazo", createdAt: ago(2500), dados: pedido({ retencaoAte: ago(5) }) },
    { colecao: "valeria_web_orders", id: "o_pendente_antigo", createdAt: ago(2500), dados: pedido({ status: "pending_payment", everPaid: false, retencaoAte: ago(5) }) },
    { colecao: "valeria_web_orders", id: "o_sem_prazo", createdAt: ago(2500), dados: pedido({ retencaoAte: undefined }) },
  ]);
  test("contato: opt-in e lead trabalhado protegem; lead virgem e sem lead vão ao corte", () => {
    expect(achar(x, "c_optin")).toMatchObject({ sit: "protegidos", h: { regrasProtecao: ["P10_OPTIN_CAMPANHAS"] } });
    expect(achar(x, "c_lead_trabalhado")).toMatchObject({ sit: "protegidos", h: { regrasProtecao: ["P11_LEAD_TRABALHADO"] } });
    expect(achar(x, "c_lead_virgem").sit).toBe("primeiroCorte"); expect(achar(x, "c_sem_lead").sit).toBe("primeiroCorte");
  });
  test("transferência ativa protege; expirada vai ao corte (R5)", () => {
    expect(achar(x, "t_ativa")).toMatchObject({ sit: "protegidos", h: { regrasProtecao: ["P12_TRANSFERENCIA_ATIVA"] } });
    expect(achar(x, "t_expirada")).toMatchObject({ sit: "primeiroCorte", h: { regra: "R5_TRANSFERENCIA" } });
  });
  test("tentativa de recuperação: prazo = retencaoAte do próprio registro (R8)", () => {
    expect(achar(x, "r_vigente")).toMatchObject({ sit: "mantidos", h: { regra: "R8_TENTATIVA_RECUPERACAO" } });
    expect(achar(x, "r_vencida")).toMatchObject({ sit: "primeiroCorte", h: { regra: "R8_TENTATIVA_RECUPERACAO" } });
  });
  test("pedidos (R9) NUNCA entram no corte: no prazo fiscal = mantido; depois = inconclusivo; pendente antigo = protegido", () => {
    expect(achar(x, "o_fiscal")).toMatchObject({ sit: "mantidos", h: { regra: "R9_PEDIDO_WEB" } });
    expect(achar(x, "o_pos_prazo")).toMatchObject({ sit: "inconclusivos", h: { pendencias: ["I5_PEDIDO_APOS_PRAZO"] } });
    expect(achar(x, "o_pendente_antigo").sit).toBe("protegidos");
    expect(achar(x, "o_sem_prazo")).toMatchObject({ sit: "inconclusivos" });
    expect(x.primeiroCorte.some((l) => l.colecao === "valeria_web_orders")).toBe(false);
  });
  test("a lista de ressalvas global lista as fontes sem definição (guarda legal, opt-out, disputa, pedidos)", () => {
    expect(x.ressalvas.join(" ")).toMatch(/guarda legal[\s\S]*opt-out[\s\S]*disputa[\s\S]*pedidos/);
  });
});

describe("testes e proteção declarada", () => {
  test("registro isTeste segue a regra R1 e não depende de dados adicionais", () => {
    const x = rel([{ colecao: "atendimentos", id: "T", createdAt: ago(30), isTeste: true }]);
    expect(achar(x, "T")).toMatchObject({ sit: "primeiroCorte", h: { regra: "R1_TESTE" } });
  });
  test("guarda legal declarada pelo dono protege (P0), mesmo com tudo o mais limpo", () => {
    const x = rel([{ ...atd("gl", {}), protecoes: ["guarda_legal"] }]);
    expect(achar(x, "gl")).toMatchObject({ sit: "protegidos", h: { regrasProtecao: ["P0_PROTECAO_DECLARADA"] } });
  });
  test("determinístico e sem mutar a entrada", () => {
    const e = [atd("a", {}), atd("b", { orcamentoId: "o" }, {})]; const copia = JSON.stringify(e);
    expect(JSON.stringify(rel(e))).toBe(JSON.stringify(rel([...e].reverse()))); expect(JSON.stringify(e)).toBe(copia);
  });
});

describe("exclusão e agendamento permanecem DESLIGADOS", () => {
  test("constantes false, executarRetencao recusa e nunca apaga", async () => {
    expect([EXCLUSAO_AUTOMATICA_ATIVA, AGENDAMENTO_RETENCAO_ATIVO, ANALISE_CONVERSAS_REAIS_ATIVA]).toEqual([false, false, false]);
    const apagar = jest.fn();
    await expect(executarRetencao(rel([atd("a", {})]), { apagar })).rejects.toThrow("EXCLUSAO_AUTOMATICA_DESLIGADA");
    expect(apagar).not.toHaveBeenCalled();
  });
  test("relatório declara dry-run/simulação e nenhum módulo de retenção usa API de escrita, agendador ou rede", () => {
    const x = rel([atd("a", {})]);
    expect(x).toMatchObject({ dryRun: true, simulacao: true, exclusaoAutomaticaAtiva: false, agendamentoAtivo: false });
    for (const f of ["retencao_relatorio.ts", "retencao_protecao.ts", "retencao_historico_core.ts"]) {
      const src = fs.readFileSync(path.join(__dirname, "..", "inteligencia", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(src).not.toMatch(/firebase-admin|firebase-functions|firestore|\.delete\(|\.set\(|\.update\(|\.add\(|\.create\(|fetch\(|require\(|pubsub|onSchedule|schedule\(/);
    }
  });
  test("não há dado real: origem não sintética é recusada", () => {
    expect(() => gerarRelatorioRetencao([], POLITICA_PROPOSTA, NOW, "real" as never)).toThrow("ANALISE_REAL_DESLIGADA");
  });
});
