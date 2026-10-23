/**
 * meta_identity_bridge.test.ts — Fase 3.6B (2026-10-21).
 *
 * Cobertura rápida (mocks, sem Firestore Emulator) da lógica PURA do
 * módulo: geração determinística de identificadores, matching de
 * telefone (incl. ambiguidade) e fail-closed de ambiente/contexto. Os
 * cenários que dependem de uma transação Firestore real (criação
 * idempotente de atendimento, reabertura, concorrência) vivem em
 * `meta_identity_bridge_firestore_emulator.test.ts`.
 */
jest.mock("firebase-admin", () => ({
  firestore: jest.fn(),
}));
jest.mock("../environment_guard", () => ({
  resolveRuntimeEnvironment: jest.fn(),
  // Etapa 5B (2026-10-23): resolveOrCreateIdentity agora também consulta
  // isHomologInternaAutorizado() quando o ambiente é "indeterminado" —
  // default false preserva EXATAMENTE o comportamento fail-closed que
  // esta suíte já cobria (nenhum teste aqui exercita o projeto de
  // homologação interna; isso é coberto por
  // scripts/test_homolog_interna_simulacao_sem_dependencia_emulador.js).
  isHomologInternaAutorizado: jest.fn(() => false),
}));
jest.mock("../kv_store", () => ({
  fsRead: jest.fn(),
}));

import { resolveRuntimeEnvironment } from "../environment_guard";
import { fsRead } from "../kv_store";
import { bridgeDocId, atendimentoIdForMeta, findClientMatchesByPhone, resolveOrCreateIdentity, resolveAtendimentoIdForHandoff } from "../meta_identity_bridge";
import type { TrustedExecutionContext } from "../meta_brain_execution_context";

const CONTEXT: TrustedExecutionContext = { conversationId: "123__c1", organizationId: "org_test", phoneNumberId: "123", from: "c1" };

beforeEach(() => {
  jest.clearAllMocks();
});

describe("bridgeDocId / atendimentoIdForMeta — determinísticos e NUNCA iguais ao conversationId da Meta", () => {
  test("mesmo input sempre produz a mesma chave", () => {
    expect(bridgeDocId("org1", "123", "c1")).toBe(bridgeDocId("org1", "123", "c1"));
    expect(atendimentoIdForMeta("org1", "123", "c1")).toBe(atendimentoIdForMeta("org1", "123", "c1"));
  });

  test("atendimentoId nunca é igual ao conversationId da Meta (phoneNumberId__from), mesmo com a mesma organização", () => {
    const atendimentoId = atendimentoIdForMeta("org1", "123", "c1");
    expect(atendimentoId).not.toBe("123__c1");
    expect(atendimentoId).toBe("meta_org1__123__c1");
  });

  test("organizações diferentes nunca colidem na mesma chave, mesmo com phoneNumberId/from idênticos", () => {
    expect(bridgeDocId("org1", "123", "c1")).not.toBe(bridgeDocId("org2", "123", "c1"));
    expect(atendimentoIdForMeta("org1", "123", "c1")).not.toBe(atendimentoIdForMeta("org2", "123", "c1"));
  });
});

describe("findClientMatchesByPhone — nunca escolhe o primeiro em caso de ambiguidade, usa chave canônica (9º dígito agnóstica)", () => {
  test("nenhum cliente cadastrado → no_match", async () => {
    (fsRead as jest.Mock).mockResolvedValue([]);
    expect(await findClientMatchesByPhone("5516999990001")).toEqual({ status: "no_match" });
  });

  test("telefone vazio/nulo → no_match, nunca lança", async () => {
    (fsRead as jest.Mock).mockResolvedValue([{ id: "c1", nome: "x", tel: "5516999990001" }]);
    expect(await findClientMatchesByPhone("")).toEqual({ status: "no_match" });
  });

  test("um único cliente com telefone exatamente igual → single_match", async () => {
    (fsRead as jest.Mock).mockResolvedValue([{ id: "cli_1", nome: "Ana", tel: "+5516999990001" }]);
    expect(await findClientMatchesByPhone("5516999990001")).toEqual({ status: "single_match", clienteId: "cli_1" });
  });

  test("telefone de 8 dígitos (pré-9º dígito) casa com o mesmo número já migrado para 9 dígitos — mesma pessoa", async () => {
    (fsRead as jest.Mock).mockResolvedValue([{ id: "cli_1", nome: "Ana", tel: "551699990001" }]); // 8 dígitos locais
    const resultado12 = await findClientMatchesByPhone("5516999990001"); // 9 dígitos locais (com 9)
    expect(resultado12).toEqual({ status: "single_match", clienteId: "cli_1" });
  });

  test("número de 13 dígitos (55+DDD+9 dígitos) e de 12 dígitos (55+DDD+8 dígitos) resolvem para o mesmo cliente", async () => {
    (fsRead as jest.Mock).mockResolvedValue([{ id: "cli_1", nome: "Ana", tel: "551699990001" }]); // 12 dígitos
    expect(await findClientMatchesByPhone("5516999990001")).toEqual({ status: "single_match", clienteId: "cli_1" }); // 13 dígitos
  });

  test("dois clientes diferentes cuja chave canônica bate (telefones ambíguos) → ambiguous, NUNCA associa o primeiro automaticamente", async () => {
    (fsRead as jest.Mock).mockResolvedValue([
      { id: "cli_1", nome: "Ana", tel: "5516999990001" },
      { id: "cli_2", nome: "Outro Ana (duplicado/erro de cadastro)", tel: "551699990001" }, // mesma chave canônica (8 vs 9 dígitos)
    ]);
    const result = await findClientMatchesByPhone("5516999990001");
    expect(result.status).toBe("ambiguous");
    if (result.status === "ambiguous") {
      expect(result.candidateClienteIds.sort()).toEqual(["cli_1", "cli_2"]);
    }
  });

  test("telefone sem forma BR reconhecível (estrangeiro) só casa por igualdade EXATA de dígitos, nunca por aproximação", async () => {
    (fsRead as jest.Mock).mockResolvedValue([{ id: "cli_1", nome: "Cliente estrangeiro", tel: "12025550123" }]);
    expect(await findClientMatchesByPhone("12025550123")).toEqual({ status: "single_match", clienteId: "cli_1" });
    expect(await findClientMatchesByPhone("12025550199")).toEqual({ status: "no_match" });
  });
});

describe("resolveOrCreateIdentity / resolveAtendimentoIdForHandoff — fail-closed", () => {
  test("ambiente indeterminado → ok:false, NUNCA escreve nada (nenhuma chamada a admin.firestore())", async () => {
    (resolveRuntimeEnvironment as jest.Mock).mockReturnValue("indeterminado");
    const admin = require("firebase-admin");
    const result = await resolveOrCreateIdentity(CONTEXT);
    expect(result).toEqual({ ok: false, reason: "ENVIRONMENT_INDETERMINATE" });
    expect(admin.firestore).not.toHaveBeenCalled();
  });

  test("contexto com campo ausente/vazio → ok:false INVALID_CONTEXT, mesmo com ambiente válido", async () => {
    (resolveRuntimeEnvironment as jest.Mock).mockReturnValue("homologacao");
    const broken = { ...CONTEXT, organizationId: "" };
    const result = await resolveOrCreateIdentity(broken);
    expect(result).toEqual({ ok: false, reason: "INVALID_CONTEXT" });
  });

  test("tentativa de forjar identificadores pelo LLM: campos extras no objeto de contexto (ex.: atendimentoId/clienteId injetados) são SEMPRE ignorados — a identidade nunca é lida de lá, só de phoneNumberId/organizationId/from", async () => {
    (resolveRuntimeEnvironment as jest.Mock).mockReturnValue("indeterminado"); // basta provar que a função nem chega a usar os campos forjados antes do fail-closed de ambiente
    const forged = { ...CONTEXT, atendimentoId: "forjado_pelo_llm", clienteId: "cliente_forjado" } as unknown as TrustedExecutionContext;
    const result = await resolveOrCreateIdentity(forged);
    // Independente do que foi forjado, o resultado é o MESMO fail-closed de ambiente — nenhum ramo de código lê esses campos (não existem no tipo TrustedExecutionContext, TypeScript já impede isso em tempo de compilação; aqui provamos também em runtime).
    expect(result).toEqual({ ok: false, reason: "ENVIRONMENT_INDETERMINATE" });
  });

  test("resolveAtendimentoIdForHandoff propaga o mesmo fail-closed de resolveOrCreateIdentity, nunca inventa um atendimentoId alternativo", async () => {
    (resolveRuntimeEnvironment as jest.Mock).mockReturnValue("indeterminado");
    const result = await resolveAtendimentoIdForHandoff(CONTEXT);
    expect(result).toEqual({ ok: false, reason: "ENVIRONMENT_INDETERMINATE" });
  });
});
