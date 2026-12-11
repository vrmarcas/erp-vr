import { caminhoHandoff } from "../handoff_auth";

describe("Fase 5 — credencial própria do pedido de humano (migração do segredo legado)", () => {
  const NOVO = "n".repeat(64), ANTIGO = "a".repeat(40);
  test("credencial nova é aceita e identificada", () => expect(caminhoHandoff(NOVO, NOVO, ANTIGO)).toBe("handoff"));
  test("legada continua aceita durante a migração (e é identificada para a telemetria)", () => expect(caminhoHandoff(ANTIGO, NOVO, ANTIGO)).toBe("legado"));
  test("sem a legada (após a revogação) só a nova abre", () => {
    expect(caminhoHandoff(ANTIGO, NOVO, "")).toBe("negado");
    expect(caminhoHandoff(NOVO, NOVO, "")).toBe("handoff");
  });
  test("token errado, vazio ou de tamanho diferente é negado", () => {
    expect(caminhoHandoff("x", NOVO, ANTIGO)).toBe("negado");
    expect(caminhoHandoff("", NOVO, ANTIGO)).toBe("negado");
  });
  test("fail-closed sem nenhuma credencial configurada", () => expect(caminhoHandoff(NOVO, "", "")).toBe("sem_credencial"));
});
