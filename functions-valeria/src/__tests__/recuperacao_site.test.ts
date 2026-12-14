/**
 * Fase 5 (5.5) — retomada no site: ledger de tentativas + aviso, com Firestore em memória e dados SINTÉTICOS.
 * Nada é enviado; só existe o canal "site". Cobre: desligado, retomada válida, repetição do mesmo evento, pedido já pago/existente,
 * jornada recente, nada a retomar, modo humano, intervalo mínimo e concorrência.
 */
import { FakeStore } from "./fixtures/fake_firestore";

const mockStore = new FakeStore();
jest.mock("firebase-admin", () => {
  const f = require("./fixtures/fake_firestore");
  return { firestore: () => f.makeFakeAdmin(mockStore).firestore() };
});
jest.mock("firebase-admin/firestore", () => ({ FieldValue: require("./fixtures/fake_firestore").FieldValueFake }));

import { tentarRetomadaNoSite, TENTATIVAS_RECUPERACAO_COL } from "../web_channel/recuperacao_site";
import { NO_RECUPERACAO_CONFIG } from "../web_channel/recuperacao_executor";

const ON = { siteResume: true, externalChannels: false };
const H = 3600_000;
const NOW = Date.parse("2026-12-13T15:00:00Z");
const ATD = "atd_sintetico_1";
const seedAtd = (extra: Record<string, unknown> = {}, ultimaH = 3) => mockStore.seed("atendimentos", ATD, { isTeste: true, ultimaInteracaoEm: NOW - ultimaH * H, updatedAt: NOW - ultimaH * H, resumoComercial: { produtosRecomendados: [{ titulo: "Porta Vinho Lyon" }, { titulo: "Bandeja Marselha" }] }, ...extra });
const seedEvento = (type: string, id = type) => mockStore.seed("valeria_web_events", `e_${id}`, { atendimentoId: ATD, type, createdAt: NOW - 3 * H });
const tentativas = () => mockStore.list(TENTATIVAS_RECUPERACAO_COL).map((x) => x.data);

beforeEach(() => mockStore.reset());

describe("5.5 — retomada no site (1º degrau do piloto)", () => {
  test("desligada (padrão): não devolve aviso e não grava NADA", async () => {
    seedAtd(); seedEvento("cart_add");
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: NO_RECUPERACAO_CONFIG })).toBeNull();
    expect(tentativas()).toHaveLength(0); expect(mockStore.get("atendimentos", ATD)!.retomadaSite).toBeUndefined();
  });

  test("retomada válida (carrinho): aviso sem desconto/urgência, tentativa 'executada' no ledger e marca no atendimento", async () => {
    seedAtd(); seedEvento("cart_add");
    const r = await tentarRetomadaNoSite(ATD, NOW, { cfg: ON });
    expect(r).toMatchObject({ etapa: "carrinho", itens: ["Porta Vinho Lyon", "Bandeja Marselha"] });
    expect(r!.texto).not.toMatch(/desconto|cupom|%|oferta|últim|corre|apresse|R\$/i);
    const t = tentativas(); expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ canal: "site", acao: "retomar_no_site", etapa: "carrinho", desfecho: "executada", atendimentoId: ATD });
    expect(typeof t[0].retencaoAte).toBe("number");
    expect(mockStore.get("atendimentos", ATD)!.retomadaSite).toBeTruthy();
  });

  test("etapa de checkout e só recomendação usam textos próprios", async () => {
    seedAtd(); seedEvento("cart_add"); seedEvento("checkout_click");
    expect((await tentarRetomadaNoSite(ATD, NOW, { cfg: ON }))!.etapa).toBe("checkout");
    mockStore.reset(); seedAtd();
    expect((await tentarRetomadaNoSite(ATD, NOW, { cfg: ON }))!.etapa).toBe("recomendacao");
  });

  test("repetição do MESMO evento: não repete o aviso nem duplica o ledger", async () => {
    seedAtd(); seedEvento("cart_add");
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: ON })).not.toBeNull();
    expect(await tentarRetomadaNoSite(ATD, NOW + 1000, { cfg: ON })).toBeNull();
    expect(await tentarRetomadaNoSite(ATD, NOW + 5 * H, { cfg: ON })).toBeNull();
    expect(tentativas()).toHaveLength(1);
  });

  test("duas chamadas simultâneas: no máximo UM aviso", async () => {
    seedAtd(); seedEvento("cart_add");
    const rs = await Promise.all([tentarRetomadaNoSite(ATD, NOW, { cfg: ON }), tentarRetomadaNoSite(ATD, NOW, { cfg: ON })]);
    expect(rs.filter(Boolean)).toHaveLength(1); expect(tentativas()).toHaveLength(1);
  });

  test("pedido JÁ PAGO atribuído à conversa: nenhuma retomada, nada reservado", async () => {
    seedAtd(); seedEvento("cart_add");
    mockStore.seed("valeria_web_orders", "yv_1", { everPaid: true, attribution: { atendimentoId: ATD, nivel: "confirmada" } });
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: ON })).toBeNull();
    expect(tentativas()).toHaveLength(0); expect(mockStore.get("atendimentos", ATD)!.retomadaSite).toBeUndefined();
  });

  test("compra confirmada registrada na conversa (assisted_order) e pedido existente não pago também bloqueiam", async () => {
    seedAtd(); seedEvento("cart_add"); seedEvento("assisted_order");
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: ON })).toBeNull();
    mockStore.reset(); seedAtd(); seedEvento("cart_add");
    mockStore.seed("valeria_web_orders", "yv_2", { everPaid: false, attribution: { atendimentoId: ATD, nivel: "possivel" } });
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: ON })).toBeNull(); expect(tentativas()).toHaveLength(0);
    mockStore.reset(); seedAtd({ resumoComercial: { compraConfirmada: true, produtosRecomendados: [{ titulo: "X" }] } }); seedEvento("cart_add");
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: ON })).toBeNull();
  });

  test("jornada recente (< 1 h), só conversa (nada a retomar) e modo humano: sem aviso e sem gastar tentativa", async () => {
    seedAtd({}, 0.5); seedEvento("cart_add");
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: ON })).toBeNull();
    mockStore.reset(); seedAtd({ resumoComercial: {} }); // nada recomendado, sem carrinho/checkout
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: ON })).toBeNull();
    mockStore.reset(); seedAtd({ modoAtendimento: "humano" }); seedEvento("cart_add");
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: ON })).toBeNull();
    expect(tentativas()).toHaveLength(0);
  });

  test("frequência: nova etapa dentro de 24 h espera; depois do intervalo executa com outra chave", async () => {
    seedAtd(); // só recomendação
    expect((await tentarRetomadaNoSite(ATD, NOW, { cfg: ON }))!.etapa).toBe("recomendacao");
    seedEvento("cart_add"); // visitante avançou para o carrinho
    expect(await tentarRetomadaNoSite(ATD, NOW + 2 * H, { cfg: ON })).toBeNull();
    mockStore.seed("atendimentos", ATD, { isTeste: true, ultimaInteracaoEm: NOW - 3 * H, updatedAt: NOW - 3 * H, resumoComercial: { produtosRecomendados: [{ titulo: "Porta Vinho Lyon" }] } });
    const depois = await tentarRetomadaNoSite(ATD, NOW + 25 * H, { cfg: ON });
    expect(depois!.etapa).toBe("carrinho"); expect(tentativas()).toHaveLength(2);
  });

  test("só existe o canal 'site': nada de WhatsApp/e-mail, mesmo com canais externos 'ligados' na configuração", async () => {
    seedAtd(); seedEvento("cart_add"); seedEvento("checkout_click");
    await tentarRetomadaNoSite(ATD, NOW, { cfg: { siteResume: true, externalChannels: true } });
    expect(tentativas().every((t) => t.canal === "site")).toBe(true);
  });

  test("falha do ledger nunca derruba a abertura do chat (devolve null)", async () => {
    seedAtd(); seedEvento("cart_add");
    const store = { reservar: async () => { throw new Error("boom"); }, concluir: async () => undefined, listarPorJornada: async () => [] };
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: ON, store })).toBeNull();
  });

  test("piloto restrito (servidor): com a flag ligada, sessão REAL (não-teste) não recebe aviso nem gasta tentativa", async () => {
    seedAtd({ isTeste: false }); seedEvento("cart_add");
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: ON })).toBeNull();
    mockStore.reset(); mockStore.seed("atendimentos", ATD, { ultimaInteracaoEm: NOW - 3 * H, updatedAt: NOW - 3 * H, resumoComercial: { produtosRecomendados: [{ titulo: "X" }] } }); seedEvento("cart_add"); // sem o campo isTeste
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: ON })).toBeNull();
    expect(tentativas()).toHaveLength(0); expect(mockStore.get("atendimentos", ATD)!.retomadaSite).toBeUndefined();
  });

  test("a sessão de teste recebe o aviso com a restrição ligada; sem a restrição (false explícito) a real também recebe", async () => {
    seedAtd(); seedEvento("cart_add");
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: { siteResume: true, externalChannels: false, somenteSessoesDeTeste: true } })).not.toBeNull();
    mockStore.reset(); seedAtd({ isTeste: false }); seedEvento("cart_add");
    expect(await tentarRetomadaNoSite(ATD, NOW, { cfg: { siteResume: true, externalChannels: false, somenteSessoesDeTeste: false } })).not.toBeNull();
  });

  test("configuração: ausente, inválida ou 'false' como texto ⇒ continua RESTRITO; só false literal abre", () => {
    const { parseRecuperacaoConfig } = require("../web_channel/recuperacao_executor");
    for (const v of [undefined, null, "false", 0, {}, { somenteSessoesDeTeste: "false" }, { somenteSessoesDeTeste: 0 }, { somenteSessoesDeTeste: null }]) expect(parseRecuperacaoConfig(v).somenteSessoesDeTeste).toBe(true);
    expect(parseRecuperacaoConfig({ somenteSessoesDeTeste: false }).somenteSessoesDeTeste).toBe(false);
  });
});
