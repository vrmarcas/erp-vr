/**
 * meta_brain_real_test_scenarios.test.ts — Fase 3.6F (2026-10-21).
 * Prova de forma (nunca de conteúdo linguístico): 12 cenários, na
 * distribuição exigida pela rodada (4 caixas, 3 placas, 3 troféus, 2
 * atendimento geral), cada um com pelo menos 1 mensagem e um foco
 * histórico documentado.
 */
import { REAL_TEST_SCENARIOS } from "../meta_brain_real_test_scenarios";

describe("REAL_TEST_SCENARIOS — distribuição exigida pela Fase 3.6F", () => {
  test("exatamente 12 cenários", () => {
    expect(REAL_TEST_SCENARIOS.length).toBe(12);
  });

  test("4 de caixas, 3 de placas, 3 de troféus, 2 de atendimento geral", () => {
    const porCategoria: Record<string, number> = {};
    for (const s of REAL_TEST_SCENARIOS) porCategoria[s.categoria] = (porCategoria[s.categoria] ?? 0) + 1;
    expect(porCategoria).toEqual({ caixa: 4, placa: 3, trofeu: 3, geral: 2 });
  });

  test("todo cenário tem ao menos 1 mensagem e ao menos 1 foco histórico documentado", () => {
    for (const s of REAL_TEST_SCENARIOS) {
      expect(s.messages.length).toBeGreaterThan(0);
      expect(s.focoHistorico.length).toBeGreaterThan(0);
      expect(s.id).toMatch(/^[a-z_0-9]+$/);
    }
  });

  test("ids são únicos", () => {
    const ids = REAL_TEST_SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("pelo menos metade dos cenários tem múltiplas mensagens (conversa real, não só pergunta isolada)", () => {
    const multiTurno = REAL_TEST_SCENARIOS.filter((s) => s.messages.length > 1);
    expect(multiTurno.length).toBeGreaterThanOrEqual(6);
  });
});
