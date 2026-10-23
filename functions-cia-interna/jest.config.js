/**
 * jest.config.js — mesma configuração já usada em functions/ e
 * functions-valeria/ (mesmo preset, mesmas versões) — nunca um padrão
 * novo. Só testes que exigem FIRESTORE_EMULATOR_HOST são escritos aqui.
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
