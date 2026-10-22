/**
 * orcamentos_concurrency_firestore_emulator.test.ts — Fase 3.6N (2026-10-22).
 *
 * Auditoria de concorrência dos 3 escritores reais de `erp_vr/orcamentos`
 * (seção 1 do pedido):
 *  1. `index.html::_orcSalvarOrcamentoImpl` / `_cloudSaveExec`
 *     (`index.html:1769-1829`, go-live) — escritor humano, protegido por
 *     transação Firestore + comparação de baseline (`_cloudLastPayload`).
 *     Nunca importável aqui (é JS de browser dentro de um monólito HTML,
 *     sem módulo Node) — o TESTE abaixo replica o algoritmo EXATO lido
 *     diretamente do arquivo (citado linha a linha nos comentários),
 *     nunca um resumo aproximado, só para poder exercitá-lo contra o
 *     Firestore Emulator real.
 *  2. `action_executor.ts::executeCreateQuote` (functions-valeria) — ANTES
 *     desta fase: `fsRead("orcamentos")` + mutação local + `fsWrite(...)`
 *     separados, sem transação — corrigido nesta fase para usar
 *     `kv_store.ts::fsUpdateTransactional` (leitura e escrita na MESMA
 *     transação, mesmo mecanismo do item 1).
 *  3. `functions/src/atendimentos.ts::orcConfirmarPagamentoValeria`
 *     (outro codebase/deploy, `functions/`) — mesmo padrão bare
 *     read-then-set, corrigido nesta fase (ver arquivo real).
 *  4. ACHADO ADICIONAL desta auditoria (não citado no pedido original,
 *     reportado por transparência): `atendimentos.ts::atdLimparConversaTeste`
 *     também fazia um 4º read-then-set bare sobre `erp_vr/orcamentos`
 *     (limpeza de orçamentos de teste) — mesmo bug, mesma correção.
 *
 * Os testes 2/3/4 não importam `functions/src/atendimentos.ts` (pacote de
 * deploy SEPARADO, sem módulo compartilhável — mesma restrição já
 * documentada em `vitre_draft_writer.ts`/`valeria_vitre.ts`) — replicam o
 * algoritmo exato (bare, e depois transacional) inline, citados contra o
 * arquivo real. A correção real do arquivo `functions/src/atendimentos.ts`
 * foi aplicada separadamente (ver diff) e é o que garante que a réplica
 * aqui continua fiel ao comportamento real.
 */
import * as admin from "firebase-admin";

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const RUN_REAL = !!EMULATOR_HOST;
const d = RUN_REAL ? describe : describe.skip;

if (!RUN_REAL) {
  // eslint-disable-next-line no-console
  console.warn("[orcamentos_concurrency_firestore_emulator.test.ts] FIRESTORE_EMULATOR_HOST não configurado — suíte pulada.");
}

type OrcMinimo = { id: string; marcador: string };

d("Concorrência em erp_vr/orcamentos — 3(4) escritores (Fase 3.6N)", () => {
  jest.setTimeout(20000);

  beforeAll(() => {
    if (admin.apps.length === 0) admin.initializeApp({ projectId: "demo-erp-vrmarcas-meta" });
  });

  afterAll(async () => {
    await Promise.all(admin.apps.map((app) => app?.delete()));
  });

  function uniqKey(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  /** Lê o doc erp_vr/{key}.data direto — nunca passa pelo helper em teste, pra never mascarar o estado real gravado. */
  async function lerCru(key: string): Promise<OrcMinimo[]> {
    const snap = await admin.firestore().collection("erp_vr").doc(key).get();
    const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
    return raw ? JSON.parse(raw) : [];
  }

  /**
   * Escritor BARE — mesmo padrão exato (sem transação) de
   * `orcConfirmarPagamentoValeria`/`atdLimparConversaTeste`
   * (`functions/src/atendimentos.ts`, ANTES da correção desta fase: ler
   * o doc fora de uma transação, mutar localmente, `.set()` sem nenhuma
   * precondição) e do antigo `action_executor.ts::executeCreateQuote`
   * (ANTES desta fase: `fsRead`+`fsWrite` separados).
   */
  async function escritorBare(key: string, item: OrcMinimo, atrasoMsAntesDeEscrever: number): Promise<void> {
    const db = admin.firestore();
    const ref = db.collection("erp_vr").doc(key);
    const snap = await ref.get();
    const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
    const lista: OrcMinimo[] = raw ? JSON.parse(raw) : [];
    if (atrasoMsAntesDeEscrever > 0) await new Promise((r) => setTimeout(r, atrasoMsAntesDeEscrever));
    lista.unshift(item);
    await ref.set({ data: JSON.stringify(lista), ts: Date.now() }); // bare — SEM transação, SEM precondição
  }

  /**
   * Escritor TRANSACIONAL — mesmo mecanismo de `kv_store.ts::fsUpdateTransactional`
   * (ler e escrever na MESMA transação do Firestore) — réplica inline só
   * pra manter este teste livre de depender da implementação real
   * (o teste de `executeCreateQuote` abaixo já exercita a implementação
   * real; este helper serve pra simular o 3º/4º escritor depois de
   * corrigidos, sem importar cross-package `functions/src/atendimentos.ts`).
   */
  async function escritorTransacional(key: string, item: OrcMinimo, atrasoMsAntesDeComitar: number): Promise<void> {
    const db = admin.firestore();
    const ref = db.collection("erp_vr").doc(key);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
      const lista: OrcMinimo[] = raw ? JSON.parse(raw) : [];
      if (atrasoMsAntesDeComitar > 0) await new Promise((r) => setTimeout(r, atrasoMsAntesDeComitar));
      lista.unshift(item);
      tx.set(ref, { data: JSON.stringify(lista), ts: Date.now() });
    });
  }

  /**
   * Réplica EXATA do algoritmo de `_cloudSaveExec` (`index.html:1769-1829`,
   * go-live) — transação + comparação de baseline. `baseline` é o que
   * esta "aba simulada" leu da última vez (pode ser de ANTES da corrida,
   * simulando uma página aberta há tempo — exatamente o cenário que a
   * camada extra do humano existe para proteger).
   */
  async function escritorHumanoMirror(
    key: string,
    item: OrcMinimo,
    baseline: string | undefined
  ): Promise<{ ok: boolean; reason?: "conflito" }> {
    const db = admin.firestore();
    const ref = db.collection("erp_vr").doc(key);
    try {
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const noServidor = snap.exists ? (snap.data()?.data as string | undefined) ?? null : null;
        if (baseline !== undefined && noServidor !== null && noServidor !== baseline) {
          throw new Error("CLOUD_SAVE_CONFLITO"); // index.html:1780-1785
        }
        const listaBase: OrcMinimo[] = noServidor ? JSON.parse(noServidor) : [];
        listaBase.unshift(item);
        tx.set(ref, { data: JSON.stringify(listaBase), ts: Date.now() }); // index.html:1786
      });
      return { ok: true };
    } catch (e) {
      if ((e as Error).message === "CLOUD_SAVE_CONFLITO") return { ok: false, reason: "conflito" };
      throw e;
    }
  }

  test("1. REPRODUÇÃO — dois escritores BARE concorrentes (mesmo padrão de orcConfirmarPagamentoValeria/atdLimparConversaTeste/action_executor.ts ANTES desta fase) perdem um item em silêncio", async () => {
    const key = uniqKey("orcamentos_bug1");
    const itemA = { id: "A", marcador: "[TESTE] escritor A (rápido)" };
    const itemB = { id: "B", marcador: "[TESTE] escritor B (lento, lê antes de A escrever)" };

    // B lê ANTES de A escrever (atraso 150ms antes de B escrever, dando
    // tempo de A terminar primeiro) — cenário real: duas requisições
    // quase simultâneas, uma mais lenta que a outra.
    await Promise.all([escritorBare(key, itemA, 0), escritorBare(key, itemB, 150)]);

    const final = await lerCru(key);
    const temA = final.some((o) => o.id === "A");
    const temB = final.some((o) => o.id === "B");
    // Achado real: B leu ANTES de A escrever, então a escrita de B nunca
    // viu o item A — quando B sobrescreve, A desaparece em silêncio, sem
    // erro, sem retry, sem aviso a ninguém.
    expect(temB).toBe(true);
    expect(temA).toBe(false); // ← perda de dado confirmada
    expect(final.length).toBe(1); // deveria ser 2
  });

  test("2. Corrigir SÓ um dos lados (transacional) não é suficiente — o outro lado (ainda bare) continua apagando o resultado", async () => {
    const key = uniqKey("orcamentos_bug2");
    const itemFixo = { id: "FIXO", marcador: "[TESTE] escritor já corrigido (transacional)" };
    const itemBare = { id: "BARE", marcador: "[TESTE] escritor ainda não corrigido (bare)" };

    // Escritor bare lê ANTES do transacional comitar, mas só escreve DEPOIS
    // (atraso) — exatamente o cenário real: o bare nunca percebe que algo
    // mudou, porque ele nunca valida nada na escrita.
    await Promise.all([escritorTransacional(key, itemFixo, 0), escritorBare(key, itemBare, 150)]);

    const final = await lerCru(key);
    expect(final.some((o) => o.id === "BARE")).toBe(true);
    expect(final.some((o) => o.id === "FIXO")).toBe(false); // ← mesmo corrigido, FIXO foi apagado pelo lado ainda bare
  });

  test("3. Com AMBOS os lados transacionais — nenhum item se perde (Firestore serializa as duas transações)", async () => {
    const key = uniqKey("orcamentos_fixed3");
    const item1 = { id: "1", marcador: "[TESTE] escritor transacional 1" };
    const item2 = { id: "2", marcador: "[TESTE] escritor transacional 2" };

    await Promise.all([escritorTransacional(key, item1, 0), escritorTransacional(key, item2, 150)]);

    const final = await lerCru(key);
    expect(final.some((o) => o.id === "1")).toBe(true);
    expect(final.some((o) => o.id === "2")).toBe(true);
    expect(final.length).toBe(2); // nenhuma perda
  });

  test("4. executeCreateQuote REAL (action_executor.ts, já corrigido nesta fase) corre de verdade contra um 2º escritor transacional concorrente — nenhum item se perde", async () => {
    // Usa a função real de produção (functions-valeria), nunca uma réplica,
    // pra provar que a implementação real (não só o conceito) está correta.
    // O 2º escritor (`escritorTransacional`) mirra o padrão AGORA correto
    // de `orcConfirmarPagamentoValeria`/`atdLimparConversaTeste`
    // (`functions/src/atendimentos.ts`, já corrigidos nesta fase) —
    // ambos leem e escrevem na MESMA transação, corrida real e
    // simultânea sobre a MESMA chave "orcamentos".
    const { executeCreateQuote } = require("../action_executor");
    const key = "orcamentos";
    const concorrenteId = `concorrente_${uniqKey("x")}`;

    const { saveSimulation } = require("../simulation_store");
    const { saveLastEligibleSimulation } = require("../technical_briefing_store");
    const simId = `sim_${uniqKey("s")}`;
    const now = Date.now();
    const conversationId = `conv_${uniqKey("c2")}`;
    await saveSimulation({
      simulationId: simId, conversationId,
      itensNormalizados: [{ larg: 10, alt: 10, qty: 1, matKey: "m", descricao: "peça teste" }],
      finalPrice: 100, pricingVersion: "v_teste",
      createdAt: now, expiresAt: now + 3600000,
      origem: "valeria", usado: false, isTest: true,
      technicalBriefingSnapshot: {},
    });
    await saveLastEligibleSimulation(conversationId, { simulationId: simId, createdAt: now, productId: "p", finalPrice: 100, fingerprint: "fp" });

    // Corrida real: as duas escritas disparam ao mesmo tempo
    // (Promise.all), o 2º escritor com um pequeno atraso ANTES do commit
    // (nunca antes da leitura) pra garantir que as duas transações
    // disputem o mesmo documento de verdade, não apenas em sequência.
    const [result] = await Promise.all([
      executeCreateQuote({
        conversationId, agentId: "teste", organizationId: "org_teste",
        cliente: { id: "cli_teste", nome: "[TESTE] Cliente", tel: "5511900000000" } as never,
        lead: null, channelPhone: "5511900000000",
        lastEligibleSimulation: { simulationId: simId, createdAt: now, productId: "p", finalPrice: 100, fingerprint: "fp" },
      }),
      escritorTransacional(key, { id: concorrenteId, marcador: "[TESTE] 2º escritor concorrente" }, 100),
    ]);

    expect(result.success).toBe(true);
    const depois: Array<{ id: string }> = (await require("../kv_store").fsRead("orcamentos")) || [];
    // Os DOIS itens precisam estar presentes — nenhum dos dois escritores
    // pode ter apagado o resultado do outro, mesmo correndo ao mesmo tempo
    // sobre o mesmo documento.
    expect(depois.some((o) => o.id === concorrenteId)).toBe(true);
    if (result.success) expect(depois.some((o) => o.id === result.orcamentoId)).toBe(true);
  });

  test("5. Compatibilidade com o protocolo CAS do humano (_cloudSaveExec) — escritor humano simulado detecta a mudança concorrente e NUNCA perde dado em silêncio", async () => {
    const key = uniqKey("orcamentos_human_compat");
    const itemValeria = { id: "V", marcador: "[TESTE] Valéria (transacional, já corrigida)" };
    const itemHumano = { id: "H", marcador: "[TESTE] Humano" };

    // "Aba" humana abre e lê o doc VAZIO (baseline = undefined, primeira
    // vez que esta aba simulada vê o documento) — index.html:1774
    // (`_cloudLastPayload[key]` indefinido até a 1ª gravação observada).
    const baselineHumano = undefined;

    // Valéria grava PRIMEIRO (transacional, já corrigida).
    await escritorTransacional(key, itemValeria, 0);

    // Humano agora tenta salvar, baseado no que tinha ANTES de Valéria
    // escrever (cenário real: aba aberta antes da chamada da Valéria).
    const resultadoHumano = await escritorHumanoMirror(key, itemHumano, baselineHumano);

    // baseline===undefined → primeira gravação observada por esta aba,
    // nunca bloqueada por _cloudSaveExec (index.html:1780) — a aba grava
    // por cima, mas como ESTA gravação também é transacional
    // (runTransaction), ela lê o estado FRESCO (já com o item da
    // Valéria) dentro da mesma transação, então o item da Valéria nunca
    // é perdido — o humano só ADICIONA o seu, nunca sobrescreve o array
    // inteiro com uma cópia antiga.
    expect(resultadoHumano.ok).toBe(true);
    const final = await lerCru(key);
    expect(final.some((o) => o.id === "V")).toBe(true);
    expect(final.some((o) => o.id === "H")).toBe(true);
  });

  test("6. Compatibilidade com o protocolo CAS do humano — quando a aba JÁ tinha visto um estado antigo (baseline desatualizado), o conflito é detectado, nunca perdido em silêncio", async () => {
    const key = uniqKey("orcamentos_human_compat2");
    const estadoInicial: OrcMinimo[] = [{ id: "ZERO", marcador: "[TESTE] estado inicial" }];
    await admin.firestore().collection("erp_vr").doc(key).set({ data: JSON.stringify(estadoInicial), ts: Date.now() });

    // Humano "abre a aba" agora — baseline = o que está salvo nesse momento.
    const baselineHumano = JSON.stringify(estadoInicial);

    // Valéria grava concorrentemente (transacional) — muda o documento.
    await escritorTransacional(key, { id: "V2", marcador: "[TESTE] Valéria concorrente" }, 0);

    // Humano tenta salvar com o baseline ANTIGO (sua aba nunca viu a
    // gravação da Valéria) — _cloudSaveExec deve detectar e REJEITAR,
    // nunca sobrescrever silenciosamente (index.html:1780-1785).
    const resultado = await escritorHumanoMirror(key, { id: "H2", marcador: "[TESTE] Humano desatualizado" }, baselineHumano);

    expect(resultado.ok).toBe(false);
    expect(resultado.reason).toBe("conflito");
    const final = await lerCru(key);
    // O item da Valéria PERMANECE — a tentativa do humano foi rejeitada
    // antes de gravar, nunca chegou a sobrescrever nada.
    expect(final.some((o) => o.id === "V2")).toBe(true);
    expect(final.some((o) => o.id === "H2")).toBe(false); // nunca gravado — rejeitado, não perdido
  });
});
