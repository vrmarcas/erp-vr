/**
 * local_shadow_conversation_harness.test.ts — Fase 3.6F (2026-10-21).
 * Cobertura pura (sem Firestore) de SequentialScriptedMockLlmClient —
 * os cenários de acumulação de histórico real vivem em
 * local_shadow_conversation_harness_firestore_emulator.test.ts.
 */
import { SequentialScriptedMockLlmClient } from "../local_shadow_conversation_harness";

describe("SequentialScriptedMockLlmClient", () => {
  test("devolve as respostas na ordem roteirizada", async () => {
    const client = new SequentialScriptedMockLlmClient(["um", "dois", "três"]);
    const r1 = await client.chat({ messages: [], tools: [], toolChoice: "auto" } as never);
    const r2 = await client.chat({ messages: [], tools: [], toolChoice: "auto" } as never);
    const r3 = await client.chat({ messages: [], tools: [], toolChoice: "auto" } as never);
    expect([r1.text, r2.text, r3.text]).toEqual(["um", "dois", "três"]);
  });

  test("repete a última resposta se chamado mais vezes do que o roteiro tem", async () => {
    const client = new SequentialScriptedMockLlmClient(["única"]);
    await client.chat({ messages: [], tools: [], toolChoice: "auto" } as never);
    const r2 = await client.chat({ messages: [], tools: [], toolChoice: "auto" } as never);
    expect(r2.text).toBe("única");
  });

  test("nunca aceita um roteiro vazio — fail-closed na construção", () => {
    expect(() => new SequentialScriptedMockLlmClient([])).toThrow();
  });

  test("nunca chama rede — providerName identifica claramente como mock", () => {
    const client = new SequentialScriptedMockLlmClient(["x"]);
    expect(client.providerName).toBe("mock_sequential_local_harness");
  });
});
