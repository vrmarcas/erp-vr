import { interpretarPolitica } from "../legacy_secret_policy";
import { caminhoHandoff } from "../handoff_auth";

describe("Fase 5 — interruptor reversível da credencial legada (ChatVolt)", () => {
  test("documento ausente/sem o campo mantém o comportamento anterior (aceita)", () => {
    expect(interpretarPolitica(null)).toBe(true);
    expect(interpretarPolitica({})).toBe(true);
    expect(interpretarPolitica({ aceitarSegredoLegado: true })).toBe(true);
  });
  test("só false literal desliga; valores ambíguos não desligam por engano", () => {
    expect(interpretarPolitica({ aceitarSegredoLegado: false })).toBe(false);
    expect(interpretarPolitica({ aceitarSegredoLegado: "false" })).toBe(true);
  });
  test("com o legado desligado, o pedido de humano só abre com a credencial nova", () => {
    const NOVO = "n".repeat(64), ANTIGO = "a".repeat(40);
    expect(caminhoHandoff(ANTIGO, NOVO, "")).toBe("negado"); // legado desligado ⇒ chega vazio
    expect(caminhoHandoff(NOVO, NOVO, "")).toBe("handoff");
  });
});
