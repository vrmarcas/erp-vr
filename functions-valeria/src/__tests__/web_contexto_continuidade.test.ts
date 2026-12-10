/**
 * Continuidade da conversa e encaminhamento prematuro — achados da validação real do GPT-6 Luna (2026-12-10).
 * Regras determinísticas do backend; nada aqui chama IA nem rede.
 */
import * as fs from "fs";
import * as path from "path";
import { normalizeShopifyProduct, type CatalogProduct } from "../web_channel/shopify_catalog";
import { detectPickAmongShown, detectPreIntent, pickAmongShown } from "../web_channel/pre_intents";
import { nextUltimosProdutos } from "../web_channel/conversation_context";
import { executeVitreTool, isAnsweredPolicyQuestion, type VitreToolContext } from "../web_channel/vitre_web_tools";
import type { KnowledgePassage } from "../web_channel/store_knowledge";

const STORE = "https://vitredecor.com";
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "vitre_products_raw.json"), "utf8")).products as Record<string, unknown>[];
const products: CatalogProduct[] = raw.map((p) => normalizeShopifyProduct(p as never, STORE)).filter((p): p is CatalogProduct => !!p);
const KN: KnowledgePassage[] = [{ id: "troca", kind: "policy", title: "Política de troca e devolução", url: STORE + "/policies/refund-policy", text: "Para trocar por outro modelo ou cor, a peça original precisa ser devolvida ao centro de distribuição em até 7 dias após o recebimento." }];

describe("escolha entre os produtos já mostrados", () => {
  test.each([
    ["E o mais barato?", "cheapest"], ["Qual desses é o mais barato?", "cheapest"], ["e a mais em conta?", "cheapest"],
    ["Qual o mais caro?", "priciest"], ["E o de maior valor?", "priciest"],
  ])("%s → %s", (t, c) => expect(detectPickAmongShown(t)).toBe(c));

  test.each(["Tem algo mais barato?", "Tem uma opção mais em conta?", "Quais são os mais baratos da loja?", "Existe outro mais barato que esse?", "Qual o mais barato que vocês têm?"])(
    "comparativo / busca nova: %s → não é escolha", (t) => expect(detectPickAmongShown(t)).toBeNull());

  test("escolha nunca vira busca de 'mais barato' (pre-intent)", () => {
    expect(detectPreIntent("E o mais barato?")).toBeNull();
    expect(detectPreIntent("Tem algo mais barato?")).toBe("cheaper");
  });

  test("pickAmongShown escolhe pelo preço exibido e devolve empates", () => {
    const tres = products.filter((p) => p.available).slice(0, 3);
    const min = Math.min(...tres.map((p) => p.priceMinCents)); const max = Math.max(...tres.map((p) => p.priceMinCents));
    expect(pickAmongShown(tres, "cheapest").every((p) => p.priceMinCents === min)).toBe(true);
    expect(pickAmongShown(tres, "priciest").every((p) => p.priceMinCents === max)).toBe(true);
    expect(pickAmongShown(tres.slice(0, 1), "cheapest")).toEqual([]);
  });
});

describe("lista de referência entre turnos", () => {
  test("resposta sobre um dos produtos mostrados mantém a lista inteira", () => expect(nextUltimosProdutos(["a", "b", "c"], ["c"])).toEqual(["a", "b", "c"]));
  test("produtos novos substituem a lista", () => expect(nextUltimosProdutos(["a", "b"], ["x", "y"])).toEqual(["x", "y"]));
  test("mistura de novo + antigo substitui", () => expect(nextUltimosProdutos(["a", "b"], ["a", "x"])).toEqual(["a", "x"]));
  test("sem cartões mantém a lista", () => expect(nextUltimosProdutos(["a"], [])).toEqual(["a"]));
});

describe("encaminhamento ao vendedor só quando necessário", () => {
  test.each(["E se eu quiser trocar?", "Como funciona a troca?", "Posso devolver se não gostar?"])("política com resposta oficial: %s → responde no chat", (t) =>
    expect(isAnsweredPolicyQuestion(t, KN)).toBe(true));
  test.each(["Quero trocar meu pedido, veio quebrado", "Quero falar com uma pessoa sobre troca", "Comprei e quero devolver, o pedido 1234 atrasou"])("problema concreto / pedido de pessoa: %s → encaminha", (t) =>
    expect(isAnsweredPolicyQuestion(t, KN)).toBe(false));
  test("sem informação oficial → pode encaminhar", () => expect(isAnsweredPolicyQuestion("E se eu quiser trocar?", [])).toBe(false));

  const ctx = (texto: string): VitreToolContext => ({
    atendimentoId: "t", catalog: { snapshot: { products, fetchedAt: Date.now(), source: "fixture", storeBaseUrl: STORE }, stale: false },
    storeBaseUrl: STORE, visitorTexts: [texto], cards: [], verifiedPricesCents: new Set(), verifiedUrls: new Set(),
    handoff: null, performHandoff: jest.fn(async () => undefined), knowledge: KN,
  });
  test("ferramenta recusa encaminhar dúvida de política já respondida (nenhum efeito)", async () => {
    const c = ctx("E se eu quiser trocar?");
    const r = await executeVitreTool("solicitar_atendimento_humano", { motivo: "pos_venda", resumo: "troca" }, c);
    expect(r.ok).toBe(false); expect(r.errorCode).toBe("NOT_NEEDED");
    expect(c.performHandoff).not.toHaveBeenCalled(); expect(c.handoff).toBeNull();
  });
  test("pedido explícito de pessoa continua encaminhando", async () => {
    const c = ctx("Quero falar com uma vendedora sobre troca");
    const r = await executeVitreTool("solicitar_atendimento_humano", { motivo: "pedido_do_cliente", resumo: "troca" }, c);
    expect(r.ok).toBe(true); expect(c.performHandoff).toHaveBeenCalledTimes(1);
  });
});
