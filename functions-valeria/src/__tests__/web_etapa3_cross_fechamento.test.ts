import type { CatalogProduct } from "../web_channel/shopify_catalog";
import { resolveBaseProduct, complementAllowed, isThinkItOver } from "../web_channel/pre_intents";
import { textUsageGroups, usageGroups } from "../web_channel/commerce";
import { parseBudgetCents } from "../web_channel/conversation_context";

const prod = (id: string, title: string): CatalogProduct =>
  ({ productId: id, handle: id, title, description: "", environments: [], category: "", dimensions: [], materials: [], variants: [], priceMinCents: 10000, priceMaxCents: 10000, available: true, searchText: title.toLowerCase(), url: "", image: null } as unknown as CatalogProduct);
const CAPS = prod("1", "Porta Cápsulas em Acrílico para Cafeteira Cesena");
const MAQ = prod("2", "Organizador de Maquiagem em Acrílico Cesena");
const DUPLO = prod("3", "Porta Colar Duplo em Acrílico Monza");
const MONZA = prod("4", "Porta Colar Monza em Acrílico");
const ALL = [CAPS, MAQ, DUPLO, MONZA];

describe("Etapa 3 — cross/upsell e condução ao fechamento", () => {
  test("produto de referência = o que MAIS corresponde ao texto (nome próprio compartilhado)", () => {
    expect(resolveBaseProduct("Gostei do Organizador de Maquiagem Cesena. O que combina com ele?", { last: [], cart: [], page: null, all: ALL })!.productId).toBe("2");
    expect(resolveBaseProduct("Gostei do Porta Colar Monza. Tem algum melhor?", { last: [], cart: [], page: null, all: ALL })!.productId).toBe("4");
    expect(resolveBaseProduct("Gostei do porta colar duplo", { last: [], cart: [], page: null, all: ALL })!.productId).toBe("3");
  });
  test("complemento só quando pedido ou logo após decidir; nunca no fechamento, no 'gostei', em preço ou política", () => {
    expect(complementAllowed("O que combina com ele?", 0).complementos).toBe(true);
    expect(complementAllowed("Vou levar o Porta Vinho Lyon", 0).complementos).toBe(true);
    for (const t of ["Gostei do porta vinho Lyon", "Quanto custa o Asti?", "Posso pagar no Pix?", "Pronto, adicionei. E agora?", "Não quero mais nada, só ele mesmo", "Como finalizo a compra?"]) expect(complementAllowed(t, 0).complementos).toBe(false);
    expect(complementAllowed("Pronto, adicionei. E agora?", 1).fechamento).toBe(true);
    expect(complementAllowed("Quero montar o cantinho do café", 0).combinacao).toBe(true);
    expect(complementAllowed("Quero algo para organizar maquiagem", 0).combinacao).toBe(false);
  });
  test("'vou pensar' e variações", () => {
    for (const t of ["Vou pensar", "Vou pensar melhor, obrigada", "Depois eu volto", "Ainda estou pensando"]) expect(isThinkItOver(t)).toBe(true);
    for (const t of ["Quero pensar num presente para minha mãe que adora café e decoração de mesa posta no fim de semana", "Vou levar"]) expect(isThinkItOver(t)).toBe(false);
  });
  test("universo de uso do pedido (combinação por ambiente)", () => {
    expect([...textUsageGroups("Quero montar a organização da penteadeira")]).toContain("maquiagem");
    expect([...textUsageGroups("Quero montar o cantinho do café")]).toContain("cafe");
    expect([...usageGroups(prod("9", "Organizador de Bonés em Acrílico Asti"))]).toEqual(["closet"]);
  });
  test("orçamento dito como 'limite é' / 'teto é' é reconhecido (E06 mostrava opção acima do limite)", () => {
    expect(parseBudgetCents("Meu limite é R$ 200. Gostei do Porta Colar Monza, tem um maior?")).toBe(20000);
    expect(parseBudgetCents("O teto é R$ 300")).toBe(30000);
  });
});
