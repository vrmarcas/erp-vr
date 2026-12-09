import { giftProgress, bareBudgetCents, mentionsConcreteProduct, parseBudgetCents } from "../web_channel/conversation_context";
import { guardCommercialOutput } from "../valeria_core/commercial_output_guard";

describe("qualificação de presente (determinística)", () => {
  test("jornada real: destinatária, idade NÃO é orçamento, ocasião detectada", () => {
    const g = giftProgress(["Oi, preciso de ajuda para comprar um presente para minha irmã.", "Gabriel.", "Ela tem 25 anos, aniversário dela."], ["Claro! ... como posso te chamar?", "Prazer, Gabriel! É para alguma ocasião especial?"]);
    expect(g.gift).toBe(true); expect(g.dest).toBe("sua irmã"); expect(g.ocasiao).toBe(true); expect(g.budget).toBe(false); expect(g.askedOcc).toBe(true); expect(g.askedBudget).toBe(false);
    expect(parseBudgetCents("Ela tem 25 anos, aniversário dela.")).toBeNull();
    expect(parseBudgetCents("Até R$ 500.")).toBe(50000);
  });
  test("destinatário masculino e sem orçamento declarado", () => {
    expect(giftProgress(["presente para meu pai"], []).dest).toBe("seu pai");
    expect(giftProgress(["presente pra minha mãe"], []).dest).toBe("sua mãe");
    expect(giftProgress(["presente", "não tenho orçamento definido"], []).semOrc).toBe(true);
  });
  test("número solto como resposta ao orçamento; frases com número que não são orçamento", () => {
    expect(bareBudgetCents("400")).toBe(40000); expect(bareBudgetCents("uns 300 reais")).toBe(30000); expect(bareBudgetCents("R$ 1.200,00")).toBe(120000);
    expect(bareBudgetCents("ela tem 25 anos")).toBeNull(); expect(bareBudgetCents("2 unidades")).toBeNull();
  });
  test("produto concreto não é interrogado", () => {
    expect(mentionsConcreteProduct("Quero o porta vinho Lyon")).toBe(true);
    expect(mentionsConcreteProduct("Preciso de um presente para minha irmã")).toBe(false);
  });
});

describe("parcelamento: a IA não inventa valor de parcela", () => {
  test("'6x de R$ 47,50' sem preço verificado é bloqueado; 'até 6x sem juros' passa", () => {
    const facts = { pricesCents: new Set([28500]), urls: new Set<string>(), allowedPageUrlPrefixes: [] as string[], officialPixPercent: 5 };
    expect(guardCommercialOutput("Dá para pagar em 6x de R$ 47,50 sem juros.", facts as never).ok).toBe(false);
    expect(guardCommercialOutput("Oferecemos até 6x sem juros, respeitando o valor mínimo por parcela; a condição final aparece no checkout.", facts as never).ok).toBe(true);
  });
});
