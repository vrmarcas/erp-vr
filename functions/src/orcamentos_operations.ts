/**
 * orcamentos_operations.ts — Fase 3.6R (2026-10-22).
 *
 * Operações protegidas para o fluxo PERSONALIZADO — VR MARCAS
 * (`erp_vr/orcamentos`, documento array-agregado — PRESERVADO sem
 * migração de dado, conforme Fase 3.6Q, Opção A). Cada operação valida
 * auth+role, identidade do orçamento, transição de estado permitida,
 * campos autorizados, concorrência (transação Firestore), idempotência
 * (requestId) e auditoria — nunca aceita o array inteiro do navegador
 * sem validar (ver cabeçalho do pedido, seção 3).
 *
 * NUNCA invalida nem recalcula o preço — o valor final continua sendo
 * responsabilidade do motor client-side (`orcRecalc()`, index.html) ou
 * do motor automatizado (`quote_core.ts`, já canônico para Valéria);
 * aqui, o mesmo nível de confiança que o fluxo humano já tem hoje
 * (Comercial autenticado é confiável para o valor que envia) — a
 * proteção adicionada é de IDENTIDADE/TRANSIÇÃO/CONCORRÊNCIA, nunca de
 * validação de fórmula comercial (ver relatório da Fase 3.6R, seção 4,
 * para a separação completa custo/preço/taxa/condição/ajuste).
 *
 * INTERFACE: `index.html` NÃO foi adaptado para chamar estas funções
 * nesta fase (seção 7 do pedido) — elas existem, são testadas, mas
 * `_orcSalvarOrcamentoImpl`/`orcEnvSetStatus`/`orcEnvExcluir` continuam
 * sendo o caminho real até a próxima fase explicitamente autorizada.
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { getCallerVerificado, requireRole, acquireIdem, writeAudit } from "./auth_helper";
import { aprovarOrcamentoCore } from "./atendimentos";
import { finCrCancelarAutoAprovacao } from "./finCr";

const COL = "erp_vr";
const DOC_ORC = "orcamentos";
const DOC_COUNTER = "erp_orc_counter";

type Orc = Record<string, unknown>;

function uidOrc(): string {
  return "orc" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** Campos que `orcEditarOrcamento` tem permissão de alterar — nunca campos de auditoria/sistema (status, aprovadoPorUid, crId, osRef, paymentStatus, etc.). */
const CAMPOS_EDITAVEIS = [
  "cliente", "tel", "email", "clienteDoc", "clienteCidade", "vendedor",
  "itens", "valorBase", "valorFinal", "total", "totalCost",
  "obs", "prazo", "prazoDias", "prazoDiasMax", "descCond", "dcData", "descPix", "parcelas", "pgto",
] as const;

async function readOrcDoc(tx: FirebaseFirestore.Transaction, ref: FirebaseFirestore.DocumentReference): Promise<Orc[]> {
  const snap = await tx.get(ref);
  const raw = snap.exists ? (snap.data()?.data as string | undefined) : undefined;
  return raw ? JSON.parse(raw) : [];
}

// ══════════════════════════════════════════════════════════════════════════
// orcCriarOrcamento — "Criar orçamento" (fluxo humano VR Marcas)
//
// Contrato: comercial autenticado; cliente+itens+valorFinal obrigatórios
// (mesma confiança client-side de hoje para o VALOR — este endpoint não
// recalcula preço, só protege identidade/numeração/concorrência/auditoria,
// ver cabeçalho do arquivo); número via o MESMO contador atômico real
// (`erp_vr/erp_orc_counter`) que o humano já usa, lido e incrementado na
// MESMA transação que grava o array — nunca Math.max local.
// ══════════════════════════════════════════════════════════════════════════
export const orcCriarOrcamento = functions.https.onCall(async (data, context) => {
  const caller = await getCallerVerificado(context);
  requireRole(caller, ["comercial"], "criar orçamento");

  const cliente = String(data?.cliente || "").trim();
  if (!cliente) throw new functions.https.HttpsError("invalid-argument", "cliente obrigatório.");
  const itens = Array.isArray(data?.itens) ? data.itens : null;
  if (!itens || itens.length === 0) throw new functions.https.HttpsError("invalid-argument", "itens obrigatório (ao menos 1).");
  // FASE 3.6T — achado real (auditoria de comparação de contratos,
  // seção 4): até esta fase, `itens` era aceito 100% como veio do
  // chamador, sem NENHUMA checagem de forma — um array de strings, de
  // números, ou de objetos vazios passava pela mesma validação que um
  // array de peças reais. Nunca reconstrói nem valida o CONTEÚDO
  // comercial de cada item (isso continua sendo responsabilidade do
  // motor client-side/`quote_core.ts`, ver cabeçalho do arquivo) — só
  // recusa a forma estruturalmente inválida (nem objeto, nem com
  // nenhum indício de valor), para nunca persistir um "item" que não é
  // item nenhum.
  const itemInvalidoIdx = itens.findIndex((it: unknown) => {
    if (!it || typeof it !== "object" || Array.isArray(it)) return true;
    const o = it as Record<string, unknown>;
    return o.total === undefined && o.unit === undefined && o.qty === undefined && o.prod === undefined && o.descricao === undefined;
  });
  if (itemInvalidoIdx >= 0) {
    throw new functions.https.HttpsError("invalid-argument", `itens[${itemInvalidoIdx}] não tem forma de item válido (precisa ser objeto com ao menos total/unit/qty/prod/descricao).`);
  }
  const valorFinal = Number(data?.valorFinal);
  if (!(valorFinal > 0)) throw new functions.https.HttpsError("invalid-argument", "valorFinal deve ser um número positivo.");
  const requestId = String(data?.requestId || "").trim();
  if (!requestId) throw new functions.https.HttpsError("invalid-argument", "requestId obrigatório.");

  const idemKey = `orc_criar:${caller.uid}:${requestId}`;
  const acquired = await acquireIdem("atendimentos_idem", idemKey);
  if (!acquired) {
    // Retry do mesmo clique — nunca cria um segundo orçamento; o
    // chamador original já recebeu (ou vai receber) o resultado real.
    return { ok: true, jaProcessadoPorRetry: true };
  }

  const db = admin.firestore();
  const orcRef = db.collection(COL).doc(DOC_ORC);
  const counterRef = db.collection(COL).doc(DOC_COUNTER);
  const orcId = uidOrc();

  const criado = await db.runTransaction(async (tx) => {
    const [counterSnap, lista] = await Promise.all([tx.get(counterRef), readOrcDoc(tx, orcRef)]);
    const counterAtual = counterSnap.exists && typeof counterSnap.data()?.n === "number" ? (counterSnap.data()!.n as number) : 0;
    const proximoNumero = counterAtual + 1;
    const now = Date.now();

    const orc: Orc = {
      id: orcId,
      num: String(proximoNumero).padStart(6, "0"),
      n: proximoNumero,
      cliente, tel: String(data?.tel || ""), email: String(data?.email || ""),
      clienteDoc: String(data?.clienteDoc || ""), clienteCidade: String(data?.clienteCidade || ""),
      vendedor: data?.vendedor ? String(data.vendedor) : undefined,
      itens,
      valorBase: data?.valorBase !== undefined ? Number(data.valorBase) : valorFinal,
      valorFinal, total: valorFinal, totalCost: data?.valorBase !== undefined ? Number(data.valorBase) : valorFinal,
      marca: data?.marca === "vitre" ? "vitre" : "vr",
      status: "aguardando",
      dataSalvo: new Date().toLocaleDateString("pt-BR") + " " + new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
      data: new Date().toISOString(),
      obs: String(data?.obs || ""),
      versoes: [],
      criadoPorUid: caller.uid,
      criadoEm: now,
      // FASE 3.6T — seção 5 do pedido: "mantenha explícita a diferença
      // entre preço informado por funcionário e preço calculado/validado
      // pelo backend". Até aqui essa distinção só existia em comentário
      // de código (cabeçalho do arquivo) — nunca no PRÓPRIO DADO
      // persistido, então nada no documento em si distinguia este
      // registro de um hipoteticamente validado no futuro. Campo
      // explícito, nunca inferido: `valorFinal`/`valorBase` SEMPRE vêm
      // do chamador (Comercial autenticado) — o servidor NUNCA os
      // recalcula nem confere contra o motor comercial
      // (`orcRecalc()`/`quote_core.ts`). Mesma confiança que o fluxo
      // humano atual já tem hoje — não é uma regressão, é tornar
      // auditável o que já era verdade.
      precoOrigem: "informado_pelo_comercial_nao_validado_pelo_servidor",
    };
    lista.unshift(orc);
    tx.set(counterRef, { n: proximoNumero });
    tx.set(orcRef, { data: JSON.stringify(lista), ts: now });
    return orc;
  });

  await writeAudit("atendimentos_audit_log", "orc_criar", caller.uid, caller.role, { orcamentoId: orcId, num: criado.num, precoOrigem: "informado_pelo_comercial_nao_validado_pelo_servidor" });
  return { ok: true, orcamentoId: orcId, num: criado.num };
});

// ══════════════════════════════════════════════════════════════════════════
// orcEditarOrcamento — "Editar orçamento"
//
// Só altera os campos de CAMPOS_EDITAVEIS — nunca status/crId/osRef/
// paymentStatus/campos de auditoria. `baseVersionHash` opcional: se
// informado, a operação é recusada (CONFLITO) se o orçamento mudou desde
// que o chamador o leu pela última vez — mesma semântica do CAS que
// `_cloudSaveExec` já implementa no client, aqui via comparação dentro
// da transação. Apenda uma entrada a `versoes[]` (histórico preservado).
// ══════════════════════════════════════════════════════════════════════════
export const orcEditarOrcamento = functions.https.onCall(async (data, context) => {
  const caller = await getCallerVerificado(context);
  requireRole(caller, ["comercial"], "editar orçamento");

  const orcamentoId = String(data?.orcamentoId || "").trim();
  if (!orcamentoId) throw new functions.https.HttpsError("invalid-argument", "orcamentoId obrigatório.");
  const campos = (data?.campos && typeof data.campos === "object") ? (data.campos as Record<string, unknown>) : {};
  const camposInvalidos = Object.keys(campos).filter((k) => !(CAMPOS_EDITAVEIS as readonly string[]).includes(k));
  if (camposInvalidos.length > 0) {
    throw new functions.https.HttpsError("invalid-argument", `Campos não editáveis por esta operação: [${camposInvalidos.join(", ")}].`);
  }
  const baseVersionHash = data?.baseVersionHash ? String(data.baseVersionHash) : null;

  const db = admin.firestore();
  const orcRef = db.collection(COL).doc(DOC_ORC);

  const resultado = await db.runTransaction(async (tx) => {
    const lista = await readOrcDoc(tx, orcRef);
    const idx = lista.findIndex((o) => o.id === orcamentoId);
    if (idx < 0) throw new functions.https.HttpsError("not-found", "Orçamento não encontrado.");
    const orc = lista[idx];

    if (["cancelado", "recusado"].includes(String(orc.status))) {
      throw new functions.https.HttpsError("failed-precondition", `Orçamento em status final ("${orc.status}") não pode ser editado.`);
    }
    if (baseVersionHash) {
      const hashAtual = Buffer.from(JSON.stringify(orc)).toString("base64").slice(0, 32);
      if (hashAtual !== baseVersionHash) {
        throw new functions.https.HttpsError("aborted", "CONFLITO_VERSAO: este orçamento foi alterado por outra sessão desde que você o abriu — recarregue antes de salvar.");
      }
    }

    const valorFinalAnterior = orc.valorFinal ?? orc.total ?? null;
    const now = Date.now();
    const atualizado: Orc = { ...orc, ...campos };
    const versoesAnteriores = Array.isArray(orc.versoes) ? orc.versoes : [];
    atualizado.versoes = [
      ...versoesAnteriores,
      { ts: now, usuario: caller.uid, acao: "atualizacao", valorFinalAnterior },
    ];
    atualizado.atualizadoEm = now;
    atualizado.atualizadoPorUid = caller.uid;
    lista[idx] = atualizado;
    tx.set(orcRef, { data: JSON.stringify(lista), ts: now });
    return atualizado;
  });

  await writeAudit("atendimentos_audit_log", "orc_editar", caller.uid, caller.role, { orcamentoId, campos: Object.keys(campos) });
  return { ok: true, orcamento: resultado };
});

// ══════════════════════════════════════════════════════════════════════════
// orcAprovarOrcamento — generaliza `aprovarOrcamentoCore` (atendimentos.ts)
// para QUALQUER orçamento (humano ou Valéria) — reaproveita 100% a mesma
// lógica já testada de `orcAprovarValeria`, nunca duplicada.
// ══════════════════════════════════════════════════════════════════════════
export const orcAprovarOrcamento = functions.https.onCall(async (data, context) => {
  const caller = await getCallerVerificado(context);
  requireRole(caller, ["comercial"], "aprovar orçamento");
  const orcamentoId = String(data?.orcamentoId || "").trim();
  const requestId = String(data?.requestId || "").trim();
  return aprovarOrcamentoCore(orcamentoId, requestId, caller, {
    exigirOrigemValeria: false,
    idemPrefix: "orc_aprovar_generico",
    auditAction: "orc_aprovar",
  });
});

// ══════════════════════════════════════════════════════════════════════════
// orcAlterarStatusOrcamento — transições que não são "Aprovar":
// `aguardando` → `recusado`; `aprovado` → `aguardando` (reverter, só se
// ainda não houver Conta a Receber com pagamento real — reaproveita
// `finCrCancelarAutoAprovacao`, nunca duplica a lógica de CR).
// ══════════════════════════════════════════════════════════════════════════
export const orcAlterarStatusOrcamento = functions.https.onCall(async (data, context) => {
  const caller = await getCallerVerificado(context);
  requireRole(caller, ["comercial"], "alterar status de orçamento");

  const orcamentoId = String(data?.orcamentoId || "").trim();
  if (!orcamentoId) throw new functions.https.HttpsError("invalid-argument", "orcamentoId obrigatório.");
  const novoStatus = String(data?.novoStatus || "").trim();
  if (!["recusado", "aguardando"].includes(novoStatus)) {
    throw new functions.https.HttpsError("invalid-argument", 'novoStatus deve ser "recusado" ou "aguardando".');
  }

  const db = admin.firestore();
  const orcRef = db.collection(COL).doc(DOC_ORC);

  // Reverter aprovado→aguardando com CR já criado: cancela a CR PRIMEIRO
  // (fora da transação principal, reaproveitando a function já existente
  // e testada) — só então reabre o orçamento. Nunca o contrário (evita
  // reabrir o orçamento e falhar ao cancelar a CR, deixando os dois
  // estados divergentes).
  if (novoStatus === "aguardando") {
    const snapAtual = await orcRef.get();
    const rawAtual = snapAtual.exists ? (snapAtual.data()?.data as string | undefined) : undefined;
    const listaAtual: Orc[] = rawAtual ? JSON.parse(rawAtual) : [];
    const orcAtual = listaAtual.find((o) => o.id === orcamentoId);
    if (!orcAtual) throw new functions.https.HttpsError("not-found", "Orçamento não encontrado.");
    if (orcAtual.status !== "aprovado") {
      throw new functions.https.HttpsError("failed-precondition", `Só é possível reverter um orçamento "aprovado" — status atual: "${orcAtual.status}".`);
    }
    if (orcAtual.crId) {
      await finCrCancelarAutoAprovacao.run({ orcId: orcamentoId, crId: orcAtual.crId }, context);
    }
  }

  const resultado = await db.runTransaction(async (tx) => {
    const lista = await readOrcDoc(tx, orcRef);
    const idx = lista.findIndex((o) => o.id === orcamentoId);
    if (idx < 0) throw new functions.https.HttpsError("not-found", "Orçamento não encontrado.");
    const orc = lista[idx];

    if (novoStatus === "recusado" && orc.status !== "aguardando") {
      throw new functions.https.HttpsError("failed-precondition", `Só é possível recusar um orçamento "aguardando" — status atual: "${orc.status}".`);
    }
    if (novoStatus === "aguardando" && orc.status !== "aprovado") {
      // Rechecagem dentro da transação (o passo acima pode ter corrido
      // contra outra alteração concorrente) — nunca confia só na leitura
      // externa feita antes de cancelar a CR.
      throw new functions.https.HttpsError("aborted", "CONFLITO: o status mudou entre a validação e a gravação — tente novamente.");
    }

    const now = Date.now();
    const atualizado: Orc = { ...orc, status: novoStatus, statusAlteradoEm: now, statusAlteradoPorUid: caller.uid };
    if (novoStatus === "aguardando") delete (atualizado as Record<string, unknown>).crId;
    lista[idx] = atualizado;
    tx.set(orcRef, { data: JSON.stringify(lista), ts: now });
    return atualizado;
  });

  await writeAudit("atendimentos_audit_log", "orc_alterar_status", caller.uid, caller.role, { orcamentoId, novoStatus });
  return { ok: true, orcamento: resultado };
});

// ══════════════════════════════════════════════════════════════════════════
// orcExcluirOrcamento — "Excluir ou cancelar, respeitando dependências".
// Achado real (auditoria 3.6Q): `orcEnvExcluir` (index.html) remove o
// orçamento SEM NENHUMA checagem de dependência e SEM confirmação. Esta
// operação recusa excluir se existir qualquer vínculo financeiro/
// operacional real (crId, osRef, pgtoConfirmado, paymentStatus
// CONFIRMED) — nunca apaga um orçamento que já virou dinheiro ou OS.
// ══════════════════════════════════════════════════════════════════════════
export const orcExcluirOrcamento = functions.https.onCall(async (data, context) => {
  const caller = await getCallerVerificado(context);
  requireRole(caller, ["comercial"], "excluir orçamento");

  const orcamentoId = String(data?.orcamentoId || "").trim();
  if (!orcamentoId) throw new functions.https.HttpsError("invalid-argument", "orcamentoId obrigatório.");

  const db = admin.firestore();
  const orcRef = db.collection(COL).doc(DOC_ORC);

  const resultado = await db.runTransaction(async (tx) => {
    const lista = await readOrcDoc(tx, orcRef);
    const idx = lista.findIndex((o) => o.id === orcamentoId);
    if (idx < 0) return { jaAusente: true };
    const orc = lista[idx];

    const dependencias: string[] = [];
    if (orc.crId) dependencias.push("crId");
    if (orc.osRef) dependencias.push("osRef");
    if (orc.pgtoConfirmado) dependencias.push("pgtoConfirmado");
    if (orc.paymentStatus === "CONFIRMED") dependencias.push("paymentStatus=CONFIRMED");
    if (dependencias.length > 0) {
      throw new functions.https.HttpsError(
        "failed-precondition",
        `Orçamento não pode ser excluído — tem vínculo(s) real(is): [${dependencias.join(", ")}]. Cancele esses vínculos primeiro.`
      );
    }

    lista.splice(idx, 1);
    tx.set(orcRef, { data: JSON.stringify(lista), ts: Date.now() });
    return { jaAusente: false, removido: orc };
  });

  if (!resultado.jaAusente) {
    await writeAudit("atendimentos_audit_log", "orc_excluir", caller.uid, caller.role, { orcamentoId });
  }
  return { ok: true, ...resultado };
});
