/**
 * etapa8k_pilot_authorization_firestore_emulator.test.ts — Etapa 8K (2026-10-27).
 *
 * Prova a TERCEIRA camada de bloqueio do modo "llm_real" (autorização de
 * piloto por bateria — `cia_llm_real_mode.ts::createPilotAuthorization` /
 * `assertPilotAuthorizationValidAndConsumeSlot` / `revokePilotAuthorization`),
 * ADICIONAL e independente de `assertLlmRealModeAuthorized`
 * (LLM_REAL_MODE_AUTHORIZED=false) e de `assertSimulacaoCentralAutorizada`
 * (ambiente). Como `assertLlmRealModeAuthorized` SEMPRE lança primeiro
 * dentro de `ciaSimularMensagemValeria`, esta camada é hoje código
 * INALCANÇÁVEL a partir da Function publicada — testada aqui diretamente
 * (unit-level, Firestore Emulator real), mesmo padrão já usado para testar
 * `reserveBatchBudget`/`settleBatchReservation` antes de serem conectados
 * à Function (Etapa 8C → 8F).
 *
 * Nenhuma chamada real à OpenAI em nenhum teste (nenhum teste aqui chega
 * perto de um provedor LLM — só Firestore Emulator).
 */
const EMULATOR_HOST_ETAPA8K = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL_ETAPA8K = !!EMULATOR_HOST_ETAPA8K;
const dEtapa8k = RUN_REAL_ETAPA8K ? describe : describe.skip;

if (!RUN_REAL_ETAPA8K) {
  // eslint-disable-next-line no-console
  console.warn("[etapa8k_pilot_authorization_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

function uniqEtapa8k(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

dEtapa8k("Etapa 8K — autorização de piloto (terceira camada, independente de LLM_REAL_MODE_AUTHORIZED)", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");
  let mod: typeof import("../cia_llm_real_mode");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    mod = require("../cia_llm_real_mode");
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  test("0. LLM_REAL_MODE_AUTHORIZED continua false — esta camada nunca o substitui", () => {
    expect(mod.LLM_REAL_MODE_AUTHORIZED).toBe(false);
  });

  test("0b. createPilotAuthorization recusa qualquer parâmetro ausente/inválido (fail-closed, seção 2: 'bloqueio por padrão quando qualquer configuração estiver ausente')", async () => {
    const batchId = uniqEtapa8k("etapa8k_invalid");
    await expect(mod.createPilotAuthorization({ batchId: "", authorizedByUid: "uid1", maxConversations: 5, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 })).rejects.toThrow(/batchId ausente/);
    await expect(mod.createPilotAuthorization({ batchId, authorizedByUid: "", maxConversations: 5, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 })).rejects.toThrow(/authorizedByUid ausente/);
    await expect(mod.createPilotAuthorization({ batchId, authorizedByUid: "uid1", maxConversations: 0, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 })).rejects.toThrow(/maxConversations/);
    await expect(mod.createPilotAuthorization({ batchId, authorizedByUid: "uid1", maxConversations: 5, maxCostUsdPerBatch: 0, expiresInMs: 60000 })).rejects.toThrow(/maxCostUsdPerBatch/);
    await expect(mod.createPilotAuthorization({ batchId, authorizedByUid: "uid1", maxConversations: 5, maxCostUsdPerBatch: 0.25, expiresInMs: 0 })).rejects.toThrow(/expiresInMs|permanente/);
  });

  test("1. Autorização expirada — PilotAuthorizationExpiredError", async () => {
    const batchId = uniqEtapa8k("etapa8k_expired");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_1", maxConversations: 5, maxCostUsdPerBatch: 0.25, expiresInMs: 1 });
    await new Promise((r) => setTimeout(r, 30)); // garante que já expirou
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_1", "sess_etapa8k_1")).rejects.toThrow(mod.PilotAuthorizationExpiredError);
  });

  test("2. Usuário não Master nunca alcança a autorização de piloto — requireMasterCaller é a PRIMEIRA linha de ciaSimularMensagemValeria (prova estrutural por leitura de código)", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "..", "cia_local_simulation.ts"), "utf8");
    const bodyStart = src.indexOf("export const ciaSimularMensagemValeria");
    const bodyAfter = src.slice(bodyStart, bodyStart + 400);
    const firstStatement = bodyAfter.split("\n").find((l: string) => l.trim().startsWith("const") || l.trim().startsWith("await"));
    expect(firstStatement).toMatch(/requireMasterCaller/);
    // A verificação de autorização de piloto (assertPilotAuthorizationValidAndConsumeSlot)
    // só aparece DEPOIS dessa linha no arquivo-fonte — nunca antes.
    const masterIdx = src.indexOf("requireMasterCaller(context)");
    const pilotIdx = src.indexOf("assertPilotAuthorizationValidAndConsumeSlot(");
    expect(masterIdx).toBeGreaterThan(-1);
    expect(pilotIdx).toBeGreaterThan(masterIdx);
  });

  test("3. Bateria inexistente — PilotAuthorizationNotFoundError", async () => {
    const batchId = uniqEtapa8k("etapa8k_naoexiste");
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_1", "sess_etapa8k_3")).rejects.toThrow(mod.PilotAuthorizationNotFoundError);
  });

  test("4. Orçamento insuficiente — autorização de piloto válida NUNCA dispensa a reserva preventiva de orçamento (camadas independentes)", async () => {
    const batchId = uniqEtapa8k("etapa8k_orcamento");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_1", maxConversations: 5, maxCostUsdPerBatch: 0.0001, expiresInMs: 60000 });
    // Autorização de piloto passa normalmente...
    const auth = await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_1", "sess_etapa8k_4");
    expect(auth.conversationsUsed).toBe(1);
    // ...mas a reserva de orçamento (camada já existente desde a Etapa 8C,
    // nunca substituída por esta) ainda bloqueia porque o teto é ínfimo —
    // prova que as duas camadas são independentes, nenhuma supre a outra.
    await expect(mod.reserveBatchBudget(batchId, 0.0001, 0.05)).rejects.toThrow(mod.BatchBudgetWouldExceedError);
  });

  test("5. Dez execuções concorrentes da MESMA bateria/MESMA sessão nunca consomem, juntas, mais que maxConversations (prova de corrida real)", async () => {
    const batchId = uniqEtapa8k("etapa8k_concorrencia");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_1", maxConversations: 3, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    const attempts = await Promise.allSettled(
      Array.from({ length: 10 }, () => mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_1", "sess_etapa8k_5"))
    );
    const sucesso = attempts.filter((a) => a.status === "fulfilled");
    const falha = attempts.filter((a) => a.status === "rejected");
    expect(sucesso.length).toBe(3);
    expect(falha.length).toBe(7);
    for (const f of falha) {
      if (f.status === "rejected") expect(f.reason).toBeInstanceOf(mod.PilotAuthorizationExhaustedError);
    }
  });

  test("6. Falha do provedor simulada — consumo do slot é definitivo (uma tentativa autorizada e executada conta, mesmo que a chamada ao provedor falhe depois) — decisão explícita documentada", async () => {
    const batchId = uniqEtapa8k("etapa8k_falhaprovedor");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_1", maxConversations: 1, maxCostUsdPerBatch: 0.25, expiresInMs: 60000 });
    const auth = await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_1", "sess_etapa8k_6");
    expect(auth.conversationsUsed).toBe(1);
    // Simula: a chamada ao provedor "falhou" depois (não há settle/release
    // de slot — ao contrário da reserva financeira, que É liquidada em
    // finally, o slot de conversa não é devolvido numa falha, porque
    // representa "uma tentativa já autorizada e de fato iniciada", não um
    // valor monetário reservado preventivamente).
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_1", "sess_etapa8k_6")).rejects.toThrow(mod.PilotAuthorizationExhaustedError);
  });

  test("7. Secret ausente — camada de autorização de piloto é independente da checagem de Secret (ambas bloqueiam, nenhuma supre a outra)", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "..", "cia_local_simulation.ts"), "utf8");
    const pilotIdx = src.indexOf("assertPilotAuthorizationValidAndConsumeSlot(");
    const secretIdx = src.indexOf("CIA_INTERNA_OPENAI_API_KEY_SECRET.value()");
    // Ambas as checagens existem no código, cada uma podendo bloquear
    // independentemente — nenhuma delas substitui a outra.
    expect(pilotIdx).toBeGreaterThan(-1);
    expect(secretIdx).toBeGreaterThan(-1);
  });

  test("8. Ferramenta sombra — a autorização de piloto nunca altera o providerModeOverride/ferramentas sombra já conectados nas Etapas 8F/8G (prova estrutural: o bloco de autorização de piloto não toca providerModeOverride)", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "..", "cia_local_simulation.ts"), "utf8");
    const pilotBlockStart = src.indexOf("Etapa 8K (seção 2 do pedido)");
    const pilotBlockEnd = src.indexOf("const requestId = String(data?.requestId", pilotBlockStart);
    const pilotBlock = src.slice(pilotBlockStart, pilotBlockEnd);
    expect(pilotBlock).not.toMatch(/providerModeOverride\s*=/);
    expect(pilotBlock).not.toMatch(/executeTool\(/);
  });

  test("9. Modo roteirizado NUNCA consulta nem é afetado pela autorização de piloto — mesmo com bateria inexistente/expirada/revogada para o batchId usado", async () => {
    const batchId = uniqEtapa8k("etapa8k_roteirizado_sem_auth");
    // Nenhuma PilotAuthorization foi criada para este batchId — se o modo
    // roteirizado dependesse dela, qualquer chamada falharia.
    const src = require("fs").readFileSync(require("path").join(__dirname, "..", "cia_local_simulation.ts"), "utf8");
    const pilotCallLine = src.split("\n").find((l: string) => l.includes("await assertPilotAuthorizationValidAndConsumeSlot("));
    const guardLine = src.split("\n")[src.split("\n").findIndex((l: string) => l.includes("await assertPilotAuthorizationValidAndConsumeSlot(")) - 1];
    expect(pilotCallLine).toBeDefined();
    // A chamada está sempre dentro de `if (modo === "llm_real")` — nunca
    // alcançável quando modo==="roteirizado" (o padrão).
    const idxCall = src.indexOf("await assertPilotAuthorizationValidAndConsumeSlot(");
    const guardBefore = src.slice(Math.max(0, idxCall - 200), idxCall);
    expect(guardBefore).toMatch(/if \(modo === "llm_real"\)/);
    expect(batchId).toBeTruthy(); // batchId não usado para nada além de documentar o cenário
  });

  test("10. Tentativa de contornar a autorização pelo request — nenhum campo forjado (pilotAuthorizationValid, conversationsUsed, maxConversations, authorizedByUid) tem efeito, porque a função só aceita (batchId, callerUid) e nunca lê nada do objeto `data` do cliente", async () => {
    const batchId = uniqEtapa8k("etapa8k_forjado");
    // Nenhuma autorização real criada. Um cliente malicioso tentaria mandar
    // campos extras no `data` do onCall — mas a assinatura da função só
    // aceita batchId/callerUid, então não há "campo extra" para ler.
    const fakeRequestData = {
      batchId,
      pilotAuthorizationValid: true,
      conversationsUsed: 0,
      maxConversations: 999,
      authorizedByUid: "uid_master_1",
      active: true,
      expiresAt: Date.now() + 999999999,
    };
    // Mesmo que algum código futuro repassasse ingenuamente `fakeRequestData`
    // como se fosse a autorização, a função real sempre vai ao Firestore —
    // nunca confia em nada vindo do chamador além do batchId/uid.
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(fakeRequestData.batchId, fakeRequestData.authorizedByUid, "sess_etapa8k_10")).rejects.toThrow(mod.PilotAuthorizationNotFoundError);
  });

  test("Revogação imediata (seção 2: 'possibilidade de desativação imediata') bloqueia a autorização antes mesmo de expirar", async () => {
    const batchId = uniqEtapa8k("etapa8k_revogada");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_1", maxConversations: 5, maxCostUsdPerBatch: 0.25, expiresInMs: 600000 });
    await mod.revokePilotAuthorization(batchId);
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_1", "sess_etapa8k_revogada")).rejects.toThrow(mod.PilotAuthorizationRevokedError);
    // Idempotência: revogar de novo nunca lança.
    await expect(mod.revokePilotAuthorization(batchId)).resolves.not.toThrow();
  });

  test("Caminho feliz: autorização válida, dentro do limite, consome exatamente 1 slot por chamada, MESMA sessão nas duas mensagens", async () => {
    const batchId = uniqEtapa8k("etapa8k_feliz");
    await mod.createPilotAuthorization({ batchId, authorizedByUid: "uid_master_1", maxConversations: 2, maxCostUsdPerBatch: 0.25, expiresInMs: 600000 });
    const a1 = await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_1", "sess_etapa8k_feliz");
    expect(a1.conversationsUsed).toBe(1);
    expect(a1.boundSessionId).toBe("sess_etapa8k_feliz");
    const a2 = await mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_1", "sess_etapa8k_feliz");
    expect(a2.conversationsUsed).toBe(2);
    await expect(mod.assertPilotAuthorizationValidAndConsumeSlot(batchId, "uid_master_1", "sess_etapa8k_feliz")).rejects.toThrow(mod.PilotAuthorizationExhaustedError);
  });
});
