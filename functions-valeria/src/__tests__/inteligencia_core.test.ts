/** Central de Inteligência — núcleos puros com dados SINTÉTICOS (nenhum dado real). */
import { computeInsights, type ConversaInsumo } from "../inteligencia/insights_core";
import { planejarRetencao, POLITICA_PROPOSTA, situacaoHistorico } from "../inteligencia/retencao_historico_core";

const conv = (o: Partial<ConversaInsumo>): ConversaInsumo => ({ falasVisitante: [], respostas: [], turnos: [], ...o });
const sint: ConversaInsumo[] = [
  ...Array.from({ length: 4 }, (_, i) => conv({ falasVisitante: [`Qual o prazo de entrega para o CEP 0000${i}?`, "Achei caro, tem desconto?"], respostas: ["O prazo é de 6 a 8 dias úteis."] })),
  ...Array.from({ length: 3 }, () => conv({ falasVisitante: ["Vocês têm porta vinho para 12 garrafas?"], respostas: ["Não encontrei porta vinho para 12 garrafas."], turnos: [{ stopReason: "FINAL_TEXT", durationMs: 9000 }] })),
  conv({ falasVisitante: ["Maria Silva, meu WhatsApp é 11 99999-0000, quero uma cadeira gamer"], respostas: ["Não encontrei cadeira gamer."] }),
  conv({ isTeste: true, falasVisitante: ["frete frete frete"] }),
  conv({ apagada: true, falasVisitante: ["troca troca"] }),
  ...Array.from({ length: 3 }, () => conv({ falasVisitante: ["E se eu quiser trocar?"], encaminhadoHumano: true, turnos: [{ tools: ["solicitar_atendimento_humano:NOT_NEEDED"] }] })),
];

describe("inteligência estratégica (sintético)", () => {
  const r = computeInsights(sint, { categoriasCatalogo: ["porta vinho", "organizador de maquiagem"] });
  test("exclui testes e conversas apagadas", () => { expect(r.conversasAnalisadas).toBe(11); expect(r.excluidas).toBe(2); });
  test("dúvidas frequentes e objeções por conversas", () => {
    expect(r.duvidasFrequentes).toEqual(expect.arrayContaining([{ rotulo: "prazo de produção/entrega", conversas: 4 }, { rotulo: "troca e devolução", conversas: 3 }]));
    expect(r.objecoesComerciais).toEqual([{ rotulo: "preço alto", conversas: 4 }]);
  });
  test("oportunidade de produto por categoria do catálogo; item raro (1 conversa) omitido", () => {
    expect(r.oportunidadesDeProduto).toEqual([{ rotulo: 'procuram "porta vinho" e não encontram a peça desejada', conversas: 3 }]);
  });
  test("melhorias operacionais para a ValerIA", () => {
    expect(r.melhoriasSugeridas).toEqual(expect.arrayContaining([{ rotulo: "resposta lenta (≥ 8 s)", conversas: 3 }, { rotulo: "encaminhamento ao vendedor sem pedido explícito", conversas: 3 }, { rotulo: "ferramenta chamada sem necessidade/argumento inválido", conversas: 3 }]));
  });
  test("nenhum dado pessoal ou trecho de conversa na saída", () => {
    const s = JSON.stringify(r);
    for (const proibido of ["Maria", "99999", "0000", "cadeira gamer", "12 garrafas", "CEP"]) expect(s).not.toContain(proibido);
  });
});

describe("histórico administrativo e retenção (dry-run)", () => {
  const now = Date.parse("2026-12-10T12:00:00Z"), d = 86400e3;
  test("quatro situações distintas", () => {
    expect(situacaoHistorico({ id: "a", createdAt: now - d, status: "aberto" }, now)).toBe("em_andamento");
    expect(situacaoHistorico({ id: "b", createdAt: now - 5 * d, status: "resolvido", resolvidoEm: now - d }, now)).toBe("encerrada");
    expect(situacaoHistorico({ id: "c", createdAt: now - 90 * d, status: "resolvido", resolvidoEm: now - 60 * d }, now)).toBe("arquivada");
    expect(situacaoHistorico({ id: "e", createdAt: now - d, status: "resolvido", excluidoPeloVisitanteEm: now }, now)).toBe("excluida_pelo_visitante");
  });
  test("planejador só lista; conversa em andamento nunca vence", () => {
    const p = planejarRetencao([
      { colecao: "atendimentos", id: "andamento", createdAt: now - 400 * d, encerradoEm: null },
      { colecao: "atendimentos", id: "velha", createdAt: now - 400 * d, encerradoEm: now - 200 * d },
      { colecao: "atendimentos", id: "recente", createdAt: now - 400 * d, encerradoEm: now - 10 * d },
      { colecao: "valeria_web_turn_traces", id: "t1", createdAt: now - 100 * d },
      { colecao: "valeria_web_events", id: "e1", createdAt: now - 100 * d },
      { colecao: "atendimentos", id: "teste", createdAt: now - 8 * d, isTeste: true },
    ], POLITICA_PROPOSTA, now);
    expect(p.dryRun).toBe(true);
    expect(p.vencidos.map((v) => v.id).sort()).toEqual(["t1", "teste", "velha"]);
  });
});

import { gerarOportunidades } from "../inteligencia/oportunidades";
import { conversasSinteticas, CATEGORIAS_CATALOGO_SINTETICAS } from "../inteligencia/dados_sinteticos";
import { validarAtualizacao } from "../inteligencia/inteligencia_callable";
import { POLITICA_PRIVACIDADE_RASCUNHO } from "../inteligencia/politica_privacidade_rascunho";

describe("oportunidades da Central (sintético)", () => {
  const { oportunidades } = gerarOportunidades(conversasSinteticas(), { categoriasCatalogo: CATEGORIAS_CATALOGO_SINTETICAS });
  const cats = new Set(oportunidades.map((o) => o.categoria));
  test("cobre todas as categorias pedidas", () => {
    for (const c of ["duvida_recorrente", "objecao_comercial", "produto_procurado", "necessidade_nao_atendida", "novo_produto", "marketing", "falha_atendimento", "melhoria_valeria"]) expect(cats).toContain(c);
  });
  test("cada oportunidade tem evidências numéricas, prioridade e status 'nova'", () => {
    for (const o of oportunidades) { expect(o.evidencias.conversas).toBeGreaterThanOrEqual(3); expect(["alta", "media", "baixa"]).toContain(o.prioridade); expect(o.status).toBe("nova"); }
    expect(oportunidades[0].prioridade).toBe("alta"); // ordenadas por prioridade
  });
  test("necessidade recorrente (porta vinho, 9 conversas) vira candidata a novo produto; rara (luminária, 3) não", () => {
    expect(oportunidades.some((o) => o.categoria === "novo_produto" && /porta vinho/.test(o.titulo))).toBe(true);
    expect(oportunidades.some((o) => o.categoria === "novo_produto" && /fora do catálogo/.test(o.titulo))).toBe(false);
  });
  test("atualização validada no servidor", () => {
    const ids = new Set(oportunidades.map((o) => o.id));
    expect(validarAtualizacao({ oportunidadeId: oportunidades[0].id, status: "em_analise", prazo: "2026-12-20" }, ids).patch).toEqual({ status: "em_analise", prazo: "2026-12-20" });
    expect(() => validarAtualizacao({ oportunidadeId: "inexistente", status: "nova" }, ids)).toThrow(/inexistente/);
    expect(() => validarAtualizacao({ oportunidadeId: oportunidades[0].id, status: "apagar_tudo" }, ids)).toThrow(/Status/);
  });
  test("modo demonstração: tarefa isolada (sem vínculo com o CRM real)", () => {
    const ids = new Set(oportunidades.map((o) => o.id));
    expect(validarAtualizacao({ oportunidadeId: oportunidades[0].id, criarTarefaDemo: true }, ids).patch).toEqual({ tarefaDemo: { criada: true } });
    expect(() => validarAtualizacao({ oportunidadeId: oportunidades[0].id, crmLeadId: "lead_real_123" }, ids)).toThrow(/Nada para atualizar/);
  });
  test("política integral marca Yever e análises como desativadas e a retenção como não publicável ainda", () => {
    expect(POLITICA_PRIVACIDADE_RASCUNHO).toMatch(/DESATIVADA/); expect(POLITICA_PRIVACIDADE_RASCUNHO).toMatch(/NÃO estão ativas/); expect(POLITICA_PRIVACIDADE_RASCUNHO).toMatch(/Publicar esta seção somente depois/);
  });
});
