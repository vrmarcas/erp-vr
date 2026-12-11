import { alinharCartoesAoTexto } from "../web_channel/vitre_web_tools";
const c = (id: string, title: string, role?: string) => ({ productId: id, title, ...(role ? { role } : {}) });
const lavabo = [c("1", "Porta Toalha de Lavabo Siena | Vitre Decor"), c("2", "Suporte de Papel Higiênico Roma | Vitre Decor"), c("3", "Bandeja Forli | Vitre Decor")];

describe("Backlog — cartões = peças citadas no texto", () => {
  test("lavabo: texto cita Siena e Forli → sai o suporte de papel não descrito", () => {
    const r = alinharCartoesAoTexto(lavabo, "Para um lavabo pequeno, o Porta Toalha Siena organiza as toalhas e a Bandeja Forli acomoda sabonete e difusor.");
    expect(r.map((x) => x.productId)).toEqual(["1", "3"]);
  });
  test("resposta genérica (sem citar nenhuma peça) mantém todos", () => {
    expect(alinharCartoesAoTexto(lavabo, "Separei algumas opções do catálogo para o seu lavabo.")).toHaveLength(3);
  });
  test("todas citadas, uma só, sugestões e pedidas explicitamente são mantidas", () => {
    expect(alinharCartoesAoTexto(lavabo, "Siena, Roma e Forli são ótimas.")).toHaveLength(3);
    expect(alinharCartoesAoTexto([lavabo[0]], "Outra coisa.")).toHaveLength(1);
    const comSug = [...lavabo, c("9", "Difusor Capri | Vitre Decor", "complement")];
    expect(alinharCartoesAoTexto(comSug, "O Porta Toalha Siena é a melhor opção.").map((x) => x.productId)).toEqual(["1", "9"]);
    expect(alinharCartoesAoTexto(lavabo, "O Porta Toalha Siena é a melhor opção.", new Set(["2"])).map((x) => x.productId)).toEqual(["1", "2"]);
  });
});
