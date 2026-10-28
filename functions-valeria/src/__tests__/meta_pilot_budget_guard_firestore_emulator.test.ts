/**
 * meta_pilot_budget_guard_firestore_emulator.test.ts — rodada "piloto
 * real restrito" (2026-10-28).
 *
 * Prova, contra o Firestore Emulator REAL (nunca um double em memória —
 * é exatamente a correção técnica que torna a transação confiável sob
 * concorrência real que este arquivo precisa provar de verdade, nunca
 * só simular), que `meta_pilot_budget_guard.ts`:
 *  - permite exatamente 3 mensagens elegíveis e bloqueia a 4ª;
 *  - é idempotente sob retry/evento duplicado (mesma dedupeKey não conta
 *    duas vezes, nem em "mensagens" nem em "custo");
 *  - é seguro sob concorrência real (Promise.all de 5 mensagens
 *    distintas nunca deixa passar mais que 3, mesmo com todas as
 *    transações disputando o mesmo documento agregado);
 *  - nunca libera automaticamente uma reserva cujo resultado real é
 *    incerto (falha/timeout entre reserva e reconciliação);
 *  - a contagem de mensagens é permanente (nunca decrementada por
 *    reconciliação, nunca reiniciada por nada que este processo
 *    controle — "cold start" é simulado aqui simplesmente chamando a
 *    função de novo sem nenhum estado compartilhado em memória entre as
 *    chamadas, já que a única fonte de verdade é o próprio Firestore);
 *  - rejeita número fora do piloto mesmo com cota/orçamento disponíveis;
 *  - rejeita reserva quando o orçamento total não comporta o pior caso.
 *
 * Nenhuma chamada à OpenAI em nenhum teste — este arquivo nunca importa
 * `meta_brain_llm.ts`/`OpenAiToolCallingClient`, só o guard de
 * orçamento/cota, que por design NUNCA faz rede.
 */
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[meta_pilot_budget_guard_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

d("meta_pilot_budget_guard — Firestore Emulator real", () => {
  jest.setTimeout(30000);
  let admin: typeof import("firebase-admin");
  let guard: typeof import("../meta_pilot_budget_guard");

  beforeAll(() => {
    admin = require("firebase-admin");
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    guard = require("../meta_pilot_budget_guard");
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniq(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  /** Cada teste usa um config com authorizedNumber/limites PRÓPRIOS (nunca compartilha agregado entre testes) — só o nome das coleções é fixo, o que é suficiente porque o agregado é lido/escrito pela chave de doc fixa "default"; por isso limpamos o doc agregado padrão no início de cada teste. */
  async function resetDefaultAggregate(): Promise<void> {
    await admin.firestore().collection("valeria_meta_pilot_budget").doc("default").delete().catch(() => undefined);
  }

  test("1ª, 2ª e 3ª mensagens permitidas; 4ª bloqueada por MAX_MESSAGES_REACHED", async () => {
    await resetDefaultAggregate();
    const config = { authorizedNumber: "556299396135", maxMessages: 3, maxCostUsdTotal: 0.25, perMessageReserveUsd: 0.05 };

    const r1 = await guard.reservePilotBudgetForMessage(uniq("wamid.msg1"), config.authorizedNumber, config);
    const r2 = await guard.reservePilotBudgetForMessage(uniq("wamid.msg2"), config.authorizedNumber, config);
    const r3 = await guard.reservePilotBudgetForMessage(uniq("wamid.msg3"), config.authorizedNumber, config);
    const r4 = await guard.reservePilotBudgetForMessage(uniq("wamid.msg4"), config.authorizedNumber, config);

    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(true);
    expect(r4.allowed).toBe(false);
    if (!r4.allowed) expect(r4.reason).toBe("MAX_MESSAGES_REACHED");

    const status = await guard.getPilotBudgetStatus(config);
    expect(status.messagesCount).toBe(3);
    expect(status.messagesRemaining).toBe(0);
  });

  test("evento duplicado / retry — mesma dedupeKey nunca conta duas vezes (nem mensagens, nem custo)", async () => {
    await resetDefaultAggregate();
    const config = { authorizedNumber: "556299396135", maxMessages: 3, maxCostUsdTotal: 0.25, perMessageReserveUsd: 0.05 };
    const dedupeKey = uniq("wamid.duplicado");

    const first = await guard.reservePilotBudgetForMessage(dedupeKey, config.authorizedNumber, config);
    const retry1 = await guard.reservePilotBudgetForMessage(dedupeKey, config.authorizedNumber, config);
    const retry2 = await guard.reservePilotBudgetForMessage(dedupeKey, config.authorizedNumber, config);

    expect(first.allowed).toBe(true);
    expect(first.alreadyReserved).toBe(false);
    expect(retry1.allowed).toBe(true);
    expect(retry1.alreadyReserved).toBe(true);
    expect(retry2.allowed).toBe(true);
    expect(retry2.alreadyReserved).toBe(true);

    const status = await guard.getPilotBudgetStatus(config);
    expect(status.messagesCount).toBe(1); // nunca 3, mesmo com 3 chamadas para a MESMA dedupeKey.
  });

  test("concorrência real — 5 mensagens distintas simultâneas (Promise.all), exatamente 3 permitidas", async () => {
    await resetDefaultAggregate();
    const config = { authorizedNumber: "556299396135", maxMessages: 3, maxCostUsdTotal: 0.25, perMessageReserveUsd: 0.05 };
    const keys = [1, 2, 3, 4, 5].map((n) => uniq(`wamid.concorrente${n}`));

    const results = await Promise.all(keys.map((k) => guard.reservePilotBudgetForMessage(k, config.authorizedNumber, config)));
    const allowedCount = results.filter((r) => r.allowed).length;
    const blockedCount = results.filter((r) => !r.allowed).length;

    expect(allowedCount).toBe(3); // nunca mais que 3, mesmo disputando o mesmo documento agregado ao mesmo tempo.
    expect(blockedCount).toBe(2);
    results.filter((r) => !r.allowed).forEach((r) => {
      if (!r.allowed) expect(r.reason).toBe("MAX_MESSAGES_REACHED");
    });

    const status = await guard.getPilotBudgetStatus(config);
    expect(status.messagesCount).toBe(3); // o agregado real nunca diverge do que as respostas individuais já mostraram.
  });

  test("cold start simulado — chamadas sem NENHUM estado compartilhado em memória continuam respeitando o teto já no Firestore", async () => {
    await resetDefaultAggregate();
    const config = { authorizedNumber: "556299396135", maxMessages: 3, maxCostUsdTotal: 0.25, perMessageReserveUsd: 0.05 };

    // "Instância 1" (processo fictício A) reserva 2 mensagens.
    await guard.reservePilotBudgetForMessage(uniq("wamid.instanciaA_1"), config.authorizedNumber, config);
    await guard.reservePilotBudgetForMessage(uniq("wamid.instanciaA_2"), config.authorizedNumber, config);

    // "Cold start" — módulo recarregado do zero (nenhuma variável de
    // memória reaproveitada desta chamada em diante; só o Firestore real
    // já escrito acima é consultado). `jest.resetModules()` também zera
    // o módulo `firebase-admin` em si — precisa reinicializar o app,
    // exatamente como o próprio meta_webhook.ts faz a cada cold start
    // real (`if (!admin.apps.length) admin.initializeApp();`), sempre
    // apontando para o MESMO projeto do emulador.
    jest.resetModules();
    const adminAposColdStart: typeof import("firebase-admin") = require("firebase-admin");
    if (adminAposColdStart.apps.length === 0) adminAposColdStart.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
    const guardAposColdStart: typeof import("../meta_pilot_budget_guard") = require("../meta_pilot_budget_guard");

    const r3 = await guardAposColdStart.reservePilotBudgetForMessage(uniq("wamid.instanciaB_1"), config.authorizedNumber, config);
    const r4 = await guardAposColdStart.reservePilotBudgetForMessage(uniq("wamid.instanciaB_2"), config.authorizedNumber, config);

    expect(r3.allowed).toBe(true); // 3ª mensagem no total — ainda cabe, mesmo vinda de uma "instância" sem memória das duas primeiras.
    expect(r4.allowed).toBe(false); // 4ª — bloqueada, porque o Firestore (não memória) já sabe que o teto foi atingido.
  });

  test("orçamento insuficiente — bloqueia por BUDGET_INSUFFICIENT mesmo com cota de mensagens ainda disponível", async () => {
    await resetDefaultAggregate();
    // maxCostUsdTotal propositalmente menor que 2× perMessageReserveUsd, com maxMessages folgado — só o teto de custo deve bloquear a 2ª.
    const config = { authorizedNumber: "556299396135", maxMessages: 10, maxCostUsdTotal: 0.05, perMessageReserveUsd: 0.05 };

    const r1 = await guard.reservePilotBudgetForMessage(uniq("wamid.orcamento1"), config.authorizedNumber, config);
    const r2 = await guard.reservePilotBudgetForMessage(uniq("wamid.orcamento2"), config.authorizedNumber, config);

    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(false);
    if (!r2.allowed) expect(r2.reason).toBe("BUDGET_INSUFFICIENT");
  });

  test("timeout/falha entre reserva e reconciliação — reserva NUNCA é liberada automaticamente; retry subsequente não é cobrado de novo", async () => {
    await resetDefaultAggregate();
    const config = { authorizedNumber: "556299396135", maxMessages: 3, maxCostUsdTotal: 0.25, perMessageReserveUsd: 0.05 };
    const dedupeKey = uniq("wamid.timeout");

    const reserved = await guard.reservePilotBudgetForMessage(dedupeKey, config.authorizedNumber, config);
    expect(reserved.allowed).toBe(true);

    // Simula a chamada real "travando"/lançando — meta_webhook.ts NUNCA
    // chama reconcilePilotBudgetAfterCall neste caminho (ver o `if
    // (authorization === "AUTHORIZED")` só ser alcançado depois de um
    // `await` que não lançou) — aqui, simplesmente não chamamos
    // reconcile, que é exatamente o comportamento real do caminho de erro.
    const statusAposFalha = await guard.getPilotBudgetStatus(config);
    expect(statusAposFalha.costUsdReserved).toBeCloseTo(0.05, 6); // continua debitado no pior caso — nunca devolvido.
    expect(statusAposFalha.messagesCount).toBe(1);

    // Meta reenvia o mesmo evento (dedupeKey igual) depois da falha — a
    // reserva pré-existente é reaproveitada, NUNCA uma segunda reserva.
    const retry = await guard.reservePilotBudgetForMessage(dedupeKey, config.authorizedNumber, config);
    expect(retry.allowed).toBe(true);
    expect(retry.alreadyReserved).toBe(true);

    const statusAposRetry = await guard.getPilotBudgetStatus(config);
    expect(statusAposRetry.messagesCount).toBe(1); // nunca 2 — o retry não é uma mensagem nova.
    expect(statusAposRetry.costUsdReserved).toBeCloseTo(0.05, 6); // nunca 0.10 — não dobrou.
  });

  test("reconciliação com sucesso reduz o valor reservado para o custo real, sem alterar a contagem de mensagens", async () => {
    await resetDefaultAggregate();
    const config = { authorizedNumber: "556299396135", maxMessages: 3, maxCostUsdTotal: 0.25, perMessageReserveUsd: 0.05 };
    const dedupeKey = uniq("wamid.reconciliado");

    await guard.reservePilotBudgetForMessage(dedupeKey, config.authorizedNumber, config);
    await guard.reconcilePilotBudgetAfterCall(dedupeKey, 0.0048); // custo real observado, bem menor que o pior caso.

    const status = await guard.getPilotBudgetStatus(config);
    expect(status.costUsdReserved).toBeCloseTo(0.0048, 6);
    expect(status.messagesCount).toBe(1); // nunca alterado pela reconciliação — teto de mensagens é permanente.

    // Reconciliar de novo (ex.: um bug chamasse duas vezes) é idempotente — nunca desconta duas vezes.
    await guard.reconcilePilotBudgetAfterCall(dedupeKey, 0.0048);
    const statusDepoisDeNovo = await guard.getPilotBudgetStatus(config);
    expect(statusDepoisDeNovo.costUsdReserved).toBeCloseTo(0.0048, 6);
  });

  test("número não autorizado — bloqueado mesmo com cota e orçamento totalmente disponíveis", async () => {
    await resetDefaultAggregate();
    const config = { authorizedNumber: "556299396135", maxMessages: 3, maxCostUsdTotal: 0.25, perMessageReserveUsd: 0.05 };

    const r = await guard.reservePilotBudgetForMessage(uniq("wamid.outronumero"), "5511999998888", config);
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("NUMBER_NOT_IN_PILOT");

    const status = await guard.getPilotBudgetStatus(config);
    expect(status.messagesCount).toBe(0); // número fora do piloto nunca consome cota do piloto.
  });
});
