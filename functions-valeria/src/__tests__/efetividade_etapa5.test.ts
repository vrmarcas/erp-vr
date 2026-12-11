import { computeEfetividade, dadosSinteticosEfetividade } from "../painel_ecommerce/efetividade_core";

const dia = "2026-12-11";
const t = (min: number) => Date.parse(dia + "T12:00:00-03:00") + min * 60e3;
const base = (events: any[], extra: Partial<Parameters<typeof computeEfetividade>[0]> = {}) => computeEfetividade({
  periodo: { de: dia, ate: dia }, atendimentos: [{ id: "a1", createdAt: t(0) }, { id: "a2", createdAt: t(0) }, { id: "tt", createdAt: t(0), isTeste: true }],
  events, traces: [{ atendimentoId: "a1", createdAt: t(1), costUsd: 0.001 }, { atendimentoId: "a2", createdAt: t(1), costUsd: 0.003 }, { atendimentoId: "tt", createdAt: t(1), costUsd: 5 }],
  pedidosConfirmados: null, usdBrl: 6.5, ...extra,
});

describe("Etapa 5 — efetividade comercial (camadas separadas)", () => {
  test("recomendação aceita = mesmo produto, mesma conversa, depois da recomendação", () => {
    const r = base([
      { id: "1", atendimentoId: "a1", type: "product_recommended", createdAt: t(1), recommended: 2, productIds: ["p1", "p2"] },
      { id: "2", atendimentoId: "a1", type: "cart_add", createdAt: t(2), productId: "p1", origin: "card" },
      { id: "3", atendimentoId: "a2", type: "cart_add", createdAt: t(2), productId: "p1", origin: "card" },          // outra conversa: não conta
      { id: "4", atendimentoId: "a2", type: "product_recommended", createdAt: t(3), productIds: ["p1"] },             // recomendado DEPOIS da adição
    ]);
    expect(r.camadas.comportamento.recomendacoesAceitas).toMatchObject({ eventos: 1, conversas: 1 });
    expect(r.camadas.comportamento.recomendacoesAceitas.taxaSobreRecomendacoes).toMatchObject({ numerador: 1, denominador: 3 });
    expect(r.camadas.apresentado.cartoesApresentados).toMatchObject({ cartoes: 3, conversas: 2 });
  });
  test("testes, duplicados e fora do período ficam fora; custo por atendimento sem testes", () => {
    const r = base([
      { id: "1", atendimentoId: "tt", type: "checkout_click", createdAt: t(1) },
      { id: "2", atendimentoId: "a1", type: "checkout_click", createdAt: t(1) }, { id: "2", atendimentoId: "a1", type: "checkout_click", createdAt: t(1) },
      { id: "3", atendimentoId: "a1", type: "checkout_click", createdAt: t(-24 * 60) },
    ]);
    expect(r.camadas.intencao.cliquesFinalizarCompra).toEqual({ eventos: 1, conversas: 1 });
    expect(r.custo.porAtendimentoUsd).toEqual({ medido: true, valor: 0.002 });
    expect(r.custo.porAtendimentoBrl).toEqual({ medido: true, valor: 0.01 });
  });
  test("sem fonte financeira: venda/faturamento NÃO medidos (nunca zero)", () => {
    const r = base([]);
    expect(r.camadas.vendaConfirmada.pedidosConfirmadosVinculados.medido).toBe(false);
    expect(r.camadas.vendaConfirmada.faturamentoAtribuidoCents.medido).toBe(false);
  });
  test("com fonte financeira: só pagamento confirmado + vínculo verificado entram no faturamento", () => {
    const r = base([], { pedidosConfirmados: [
      { id: "o1", pagoConfirmado: true, atendimentoId: "a1", vinculo: "verificado", totalCents: 10000, createdAt: t(5) },
      { id: "o2", pagoConfirmado: true, atendimentoId: "a2", vinculo: "possivel", totalCents: 5000, createdAt: t(5) },
      { id: "o3", pagoConfirmado: false, atendimentoId: "a2", vinculo: "verificado", totalCents: 7000, createdAt: t(5) },
      { id: "o4", pagoConfirmado: true, atendimentoId: "tt", vinculo: "verificado", totalCents: 9000, createdAt: t(5) },
    ] });
    expect(r.camadas.vendaConfirmada.pedidosConfirmadosVinculados).toMatchObject({ medido: true, valor: 1, possiveisNaoContabilizados: 1 });
    expect(r.camadas.vendaConfirmada.faturamentoAtribuidoCents.valor).toBe(10000);
  });
  test("efetividade por tipo: complemento/superior aceitos só contam em conversas onde foram apresentados", () => {
    const r = base([
      { id: "1", atendimentoId: "a1", type: "complement_shown", createdAt: t(1) },
      { id: "2", atendimentoId: "a1", type: "cart_add", createdAt: t(2), productId: "p9", origin: "complement" },
      { id: "3", atendimentoId: "a2", type: "cart_add", createdAt: t(2), productId: "p8", origin: "upsell" },
    ]);
    const tipo = (id: string) => r.porTipoDeRecomendacao.find((x: any) => x.id === id);
    expect(tipo("complemento").efetividade).toMatchObject({ valor: 100, numerador: 1, denominador: 1 });
    expect(tipo("superior").efetividade.medido).toBe(false);
  });
  test("conjunto sintético da demonstração: coerente e sem conversa de teste", () => {
    const r = computeEfetividade(dadosSinteticosEfetividade(dia));
    expect(r.conversasReais).toBe(40);
    expect(r.camadas.comportamento.recomendacoesAceitas.conversas).toBe(10);
    expect(r.camadas.intencao.cliquesWhatsapp.conversas).toBe(5);
    expect(r.camadas.vendaConfirmada.faturamentoAtribuidoCents.medido).toBe(false);
  });
});
