/**
 * local_shadow_harness.test.ts — Fase 3.5.
 *
 * Mocks only (sempre roda, nunca precisa do Firestore Emulator para a
 * maior parte — o cenário fim-a-fim usa `runShadowTurn` com
 * `meta_idempotency`/`meta_conversation_adapter` mockados, mesmo padrão de
 * meta_brain_shadow_runner.test.ts). Cobre: 1 (instanciação do cliente),
 * 2 (preparação da requisição via mock), 11 (credencial ausente), 17
 * (prompt injection — reaproveita a garantia já provada na Fase 3.4), e
 * as garantias estruturais da seção 5 do pedido (nunca importa
 * meta_message_sender.ts/meta_webhook.ts).
 */
jest.mock("../meta_idempotency", () => ({
  acquireBrainTurnLock: jest.fn(async () => ({ acquired: true, token: "mock-token" })),
  releaseBrainTurnLock: jest.fn(async () => ({ released: true })),
}));

jest.mock("../meta_conversation_adapter", () => ({
  getRecentHomologMessages: jest.fn(async () => []),
}));

jest.mock("../meta_brain_tools", () => ({
  executeTool: jest.fn(),
  listToolSchemas: jest.fn(() => []),
  validateToolInputForShadow: jest.fn(),
  executeAtualizarQualificacao: jest.fn(),
  executeTransferirParaHumano: jest.fn(),
}));

jest.mock("../meta_brain_shadow_store", () => ({
  persistShadowResult: jest.fn(async () => "shadow_result_mock_1"),
}));

import * as fs from "fs";
import * as path from "path";
import {
  assertRealCallPreconditions,
  buildLlmClientForLocalHarness,
  buildScenarioEvent,
  SCENARIO_FIXTURES,
  RECOMMENDED_MODEL,
  OPENAI_API_KEY_ENV_VAR,
  ALLOW_REAL_CALLS_ENV_VAR,
} from "../local_shadow_harness";
import { runShadowTurn } from "../meta_brain_shadow_runner";
import { persistShadowResult } from "../meta_brain_shadow_store";

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...ORIGINAL_ENV };
  delete process.env[ALLOW_REAL_CALLS_ENV_VAR];
  delete process.env[OPENAI_API_KEY_ENV_VAR];
  delete process.env.FIRESTORE_EMULATOR_HOST;
  delete process.env.GCLOUD_PROJECT;
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

describe("11. Credencial ausente — falha de forma segura, nunca prossegue com um fallback silencioso", () => {
  test("flag de chamada real não setada → bloqueado com FLAG_NOT_SET, mesmo que uma credencial exista", () => {
    process.env[OPENAI_API_KEY_ENV_VAR] = "sk-fake-nunca-usada";
    const r = assertRealCallPreconditions({ model: RECOMMENDED_MODEL });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("FLAG_NOT_SET");
  });

  test("flag setada mas SEM credencial → bloqueado com CREDENTIAL_MISSING, nunca solicitada/exibida", () => {
    process.env[ALLOW_REAL_CALLS_ENV_VAR] = "true";
    process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
    const r = assertRealCallPreconditions({ model: RECOMMENDED_MODEL });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("CREDENTIAL_MISSING");
  });

  test("flag + credencial, mas modelo fora da allowlist → bloqueado com MODEL_NOT_ALLOWED", () => {
    process.env[ALLOW_REAL_CALLS_ENV_VAR] = "true";
    process.env[OPENAI_API_KEY_ENV_VAR] = "sk-fake";
    process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
    const r = assertRealCallPreconditions({ model: "modelo-nao-autorizado" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("MODEL_NOT_ALLOWED");
  });

  test("tudo presente, mas SEM Firestore Emulator nem GCLOUD_PROJECT=erp-vrmarcas-homolog confirmado → bloqueado com FIRESTORE_TARGET_UNCONFIRMED (nunca assume destino por omissão)", () => {
    process.env[ALLOW_REAL_CALLS_ENV_VAR] = "true";
    process.env[OPENAI_API_KEY_ENV_VAR] = "sk-fake";
    const r = assertRealCallPreconditions({ model: RECOMMENDED_MODEL });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("FIRESTORE_TARGET_UNCONFIRMED");
  });

  test("GCLOUD_PROJECT=erp-vrmarcas-homolog explícito conta como destino confirmado", () => {
    process.env[ALLOW_REAL_CALLS_ENV_VAR] = "true";
    process.env[OPENAI_API_KEY_ENV_VAR] = "sk-fake";
    process.env.GCLOUD_PROJECT = "erp-vrmarcas-homolog";
    const r = assertRealCallPreconditions({ model: RECOMMENDED_MODEL });
    expect(r.ok).toBe(true);
  });

  test("buildLlmClientForLocalHarness({useRealProvider:true}) sem nenhuma precondição satisfeita LANÇA — nunca cai silenciosamente para o mock", () => {
    expect(() => buildLlmClientForLocalHarness({ useRealProvider: true })).toThrow(/bloqueado antes de instanciar o provedor real/);
  });
});

describe("1/2. Instanciação do cliente e preparação da requisição (mock)", () => {
  test("useRealProvider:false (padrão de testes) → sempre devolve um cliente envolvido pelo CostGuardedLlmClient", () => {
    const client = buildLlmClientForLocalHarness({ useRealProvider: false });
    expect(client.providerName).toMatch(/^cost_guarded_/);
  });
});

describe("Cenário 1 (seção 4) — caixa de acrílico personalizada, fim-a-fim com mock", () => {
  test("saudação natural + candidata registrada em modo sombra, sem nenhum efeito real e sem enviar nada", async () => {
    const client = buildLlmClientForLocalHarness({ useRealProvider: false });
    const evt = buildScenarioEvent("caixa_acrilico");
    expect(evt.message.text).toBe(SCENARIO_FIXTURES.caixa_acrilico.text);

    const { trace, shadowResultId } = await runShadowTurn(client, RECOMMENDED_MODEL, evt);

    expect(trace.finalText).not.toBeNull();
    expect(trace.stopReason).toBe("FINAL_TEXT");
    expect(shadowResultId).toBe("shadow_result_mock_1");
    expect(persistShadowResult).toHaveBeenCalledTimes(1);
    const persistedArg = (persistShadowResult as jest.Mock).mock.calls[0][0];
    expect(persistedArg.candidateText).toBe(trace.finalText);
  });
});

describe("Cenários 2/3 (seção 4) — troféu e placa preparados, ainda sem execução real", () => {
  test("fixtures de troféu e placa existem e produzem eventos válidos, mas este teste NUNCA chama uma API real", () => {
    const trofeu = buildScenarioEvent("trofeu_referencia");
    const placa = buildScenarioEvent("placa_conteudo");
    expect(trofeu.message.text).toMatch(/troféu/i);
    expect(placa.message.text).toMatch(/placa/i);
  });
});

describe("5. Garantias estruturais — nunca envia WhatsApp, nunca conecta ao webhook publicado", () => {
  test("local_shadow_harness.ts nunca importa meta_message_sender.ts nem meta_webhook.ts", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "local_shadow_harness.ts"), "utf8");
    expect(src).not.toMatch(/from\s+["']\.\/meta_message_sender["']/);
    expect(src).not.toMatch(/from\s+["']\.\/meta_webhook["']/);
  });
});
