/**
 * kv_store.ts — leitura/escrita do padrão chave-valor JSON-stringificado em
 * `erp_vr/{key}.data`, usado pelo restante do ERP (clientes, orcamentos,
 * crm_leads, erp_config, etc.). Extraído de valeria.ts (sprint P0.6) para
 * ser compartilhado por action_executor.ts sem duplicar o acesso a
 * Firestore nem criar dependência circular com valeria.ts.
 */
import * as admin from "firebase-admin";

export const KV_COL = "erp_vr";

export async function fsRead<T>(key: string): Promise<T | null> {
  const db  = admin.firestore();
  const doc = await db.collection(KV_COL).doc(key).get();
  if (!doc.exists) return null;
  const raw = doc.data()?.data;
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

export async function fsWrite(key: string, data: unknown): Promise<void> {
  const db = admin.firestore();
  await db.collection(KV_COL).doc(key).set({
    data: JSON.stringify(data),
    ts: Date.now(),
  });
}

/**
 * FASE 3.6N — achado real (auditoria de concorrência, 3 escritores do
 * mesmo documento `erp_vr/orcamentos`): um `fsRead` seguido de um
 * `fsWrite` separado (o padrão que `action_executor.ts::executeCreateQuote`
 * usava até esta fase) nunca é seguro contra escrita concorrente — uma
 * gravação de outro ator entre o `fsRead` e o `fsWrite` é perdida em
 * silêncio, sem erro, sem retry (confirmado por teste real contra o
 * Firestore Emulator, ver `__tests__/orcamentos_concurrency_firestore_emulator.test.ts`).
 *
 * `fsUpdateTransactional` substitui esse padrão por um único
 * `db.runTransaction()` — leitura E escrita no MESMO transaction attempt.
 * Isso é EXATAMENTE o mecanismo que o app principal já usa em
 * `_cloudSaveExec` (`index.html:1769-1829`): o SDK do Firestore (cliente
 * OU admin, mesmo protocolo) detecta automaticamente se o documento lido
 * por uma transação mudou antes do commit e força um retry com dados
 * frescos — nunca é preciso reimplementar esse mecanismo, só USÁ-LO.
 *
 * O app principal tem uma CAMADA EXTRA sobre isso (`_cloudLastPayload[key]`
 * — compara o conteúdo lido agora contra o último valor que a ABA já
 * confirmou ter visto, pra pegar o caso "minha cópia local está obsoleta
 * há minutos, mesmo sem uma corrida literal agora"). Essa camada extra
 * é específica de um cliente de página longa-duração com cópia local em
 * memória — não existe equivalente necessário aqui, porque cada chamada
 * desta função é um ciclo de request único, sem cópia local
 * sobrevivendo entre chamadas: ler e escrever na MESMA transação já
 * elimina a janela de corrida por completo, sem precisar de um campo de
 * "baseline" adicional.
 *
 * NUNCA sozinha suficiente contra TODOS os escritores: um `.set()` sem
 * transação em QUALQUER outro lugar (ex.:
 * `functions/src/atendimentos.ts::orcConfirmarPagamentoValeria`, antes
 * desta fase) continua podendo sobrescrever o resultado de uma transação
 * concluída — Firestore só serializa escritores que leem o documento
 * DENTRO de uma transação. Por isso esta fase corrige os DOIS lados
 * (`action_executor.ts` aqui E `atendimentos.ts::orcConfirmarPagamentoValeria`,
 * noutro codebase) — corrigir só um nunca fecha a lacuna.
 */
export async function fsUpdateTransactional<T>(key: string, mutate: (current: T | null) => T): Promise<T> {
  const db = admin.firestore();
  const ref = db.collection(KV_COL).doc(key);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
    let current: T | null = null;
    if (raw) {
      try {
        current = JSON.parse(raw) as T;
      } catch {
        current = null;
      }
    }
    const next = mutate(current);
    tx.set(ref, { data: JSON.stringify(next), ts: Date.now() });
    return next;
  });
}

/**
 * FASE 3.6S — achado real (auditoria de numeração, 3 caminhos de criação
 * de `erp_vr/orcamentos`): o humano (`index.html::orcProximoNumeroAtomico`)
 * e `functions/src/orcamentos_operations.ts::orcCriarOrcamento` já lêem e
 * incrementam `erp_vr/erp_orc_counter` DENTRO da mesma transação que grava
 * a lista — mas `action_executor.ts::executeCreateQuote` grava esse mesmo
 * contador só para o campo `num` (string), enquanto o campo `n` (number)
 * continua vindo de um `Math.max` local sobre a lista — e
 * `valeria.ts::valeriaCriarOrcamento` (Tool do Chatvolt legado) nunca leu
 * o contador, usando só `Math.max` para `n` e nunca escrevendo `num`.
 * Como `n` é o campo que a Valéria devolve na resposta HTTP e é somado por
 * TODOS os três caminhos na mesma lista, dois criadores que nunca leem o
 * contador real podem produzir o MESMO `n` sob concorrência real (duas
 * criações na mesma janela antes de qualquer um gravar).
 *
 * `fsUpdateTransactionalComContador` fecha essa lacuna: lê e incrementa
 * `erp_vr/{counterKey}` NA MESMA transação que lê e grava `erp_vr/{key}`,
 * entregando o `proximoNumero` real para o `mutate` montar `n`/`num` — o
 * MESMO mecanismo que `orcCriarOrcamento` já usa, agora disponível para
 * qualquer escritor deste módulo sem duplicar a transação.
 */
export async function fsUpdateTransactionalComContador<T>(
  key: string,
  counterKey: string,
  mutate: (current: T | null, proximoNumero: number) => T
): Promise<T> {
  const db = admin.firestore();
  const ref = db.collection(KV_COL).doc(key);
  const counterRef = db.collection(KV_COL).doc(counterKey);
  return db.runTransaction(async (tx) => {
    const [snap, counterSnap] = await Promise.all([tx.get(ref), tx.get(counterRef)]);
    const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
    let current: T | null = null;
    if (raw) {
      try {
        current = JSON.parse(raw) as T;
      } catch {
        current = null;
      }
    }
    const counterAtual = counterSnap.exists && typeof counterSnap.data()?.n === "number" ? (counterSnap.data()!.n as number) : 0;
    const proximoNumero = counterAtual + 1;
    const next = mutate(current, proximoNumero);
    tx.set(counterRef, { n: proximoNumero });
    tx.set(ref, { data: JSON.stringify(next), ts: Date.now() });
    return next;
  });
}
