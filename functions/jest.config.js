/**
 * jest.config.js — FASE 3.6O (2026-10-22).
 *
 * Infraestrutura mínima de testes para functions/ — este codebase nunca
 * teve nenhum __tests__ antes desta fase (confirmado por auditoria,
 * Fase 3.6N). Mesma configuração já usada em functions-valeria/
 * (mesmo preset, mesmas versões de dependência) — nunca um padrão novo.
 * Só testes que exigem FIRESTORE_EMULATOR_HOST são escritos aqui
 * (ver __tests__/*_firestore_emulator.test.ts) — nenhum mock de Firestore
 * nesta rodada.
 */
/** @type {import('jest').Config} */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  testMatch: ["**/__tests__/**/*.test.ts"],
  moduleFileExtensions: ["ts", "js", "json"],
  globals: {
    "ts-jest": {
      tsconfig: "./tsconfig.test.json",
      diagnostics: {
        ignoreCodes: [2345, 2339, 7017],
      },
    },
  },
  clearMocks: true,
  restoreMocks: true,
};
