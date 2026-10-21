/**
 * meta_human_control.test.ts — Fase 3.6C (2026-10-21).
 *
 * Cobertura pura (sem Firestore Emulator) de `computeEffectiveControlMode`
 * — os cenários transacionais (assumir/devolver/trava/autorização de
 * envio) vivem em meta_human_control_firestore_emulator.test.ts, porque
 * dependem de transações reais do Firestore.
 */
import { computeEffectiveControlMode } from "../meta_human_control";

describe("computeEffectiveControlMode — pura", () => {
  test("modoAtendimento ausente/indefinido → IA_ATIVA (estado inicial de um atendimento recém-criado)", () => {
    expect(computeEffectiveControlMode({})).toBe("IA_ATIVA");
  });

  test("modoAtendimento === 'valeria' → IA_ATIVA", () => {
    expect(computeEffectiveControlMode({ modoAtendimento: "valeria" })).toBe("IA_ATIVA");
  });

  test("modoAtendimento === 'humano' → HUMANO_ASSUMIU", () => {
    expect(computeEffectiveControlMode({ modoAtendimento: "humano" })).toBe("HUMANO_ASSUMIU");
  });

  test("modo assistente NUNCA é alcançável nesta fase, mesmo que o campo assistantModeEnabled esteja true no documento", () => {
    expect(computeEffectiveControlMode({ modoAtendimento: "valeria", assistantModeEnabled: true })).toBe("IA_ATIVA");
  });
});
