/**
 * meta_identity_bridge.ts — Fase 3.6B (2026-10-21).
 *
 * PROBLEMA ORIGINAL (achado da auditoria da Fase 3.6A, confirmado por
 * leitura direta de `functions/src/atendimentos.ts::solicitarHumanoCore`):
 * o canal Meta identifica uma conversa como `${phoneNumberId}__${from}`
 * (`meta_brain_execution_context.ts::conversationIdFor`), mas
 * `atdSolicitarHumanoValeria` usa o `conversationId` recebido DIRETO como
 * doc-id de `atendimentos` (`db.collection("atendimentos").doc(atendimentoId)`,
 * sem nenhuma indireção) — nenhum documento com essa chave jamais existe,
 * então qualquer handoff real do canal Meta resultaria em 404
 * ("Atendimento não encontrado"), hoje sem nenhum código tratando isso.
 *
 * ESTE MÓDULO é a ponte: resolve (e, de forma idempotente, garante que
 * existe) um `atendimentoId` REAL — na MESMA coleção `atendimentos` que o
 * resto do ERP já usa, nunca uma estrutura paralela — associado à
 * conversa Meta, ao cliente (quando identificável com segurança) e à
 * organização. Deliberadamente NÃO é o mesmo valor que `conversationId`
 * (requisito explícito da rodada: "sem confundir esse identificador com o
 * conversationId da Meta") — é uma chave PRÓPRIA, com prefixo e namespace
 * de organização, para que nenhum código futuro possa usar um pelo outro
 * por engano.
 *
 * REGRA DE OURO (igual à Fase 3.5G): nenhuma função aqui aceita
 * `atendimentoId`/`clienteId`/`organizationId` como argumento vindo do
 * LLM — a única entrada de identidade é sempre um `TrustedExecutionContext`
 * já validado (`meta_brain_execution_context.ts`) mais dados observáveis
 * (telefone, texto, anexo). Resolução de cliente é SEMPRE um lookup
 * server-side contra `erp_vr/clientes` — nunca aceito como parâmetro.
 *
 * POLÍTICA "LEAD-FIRST" PRESERVADA: este módulo NUNCA cria um registro em
 * `erp_vr/clientes` (mesma regra já aplicada por
 * `valeria.ts::valeriaUpsertCliente` — "a Valéria NUNCA cria um cliente
 * definitivo sozinha"). Quando não há match de telefone, o atendimento é
 * criado com `clienteId: null` (exatamente como `upsertAtendimentoWhatsApp`
 * já faz hoje para contatos desconhecidos no canal Chatvolt) — a promoção
 * para cliente continua sendo decisão humana no ERP.
 *
 * AMBIGUIDADE NUNCA RESOLVIDA EM SILÊNCIO: o matcher legado do ERP
 * (`atendimentos.ts::encontrarClienteDuplicado`) usa um teste de
 * substring (não uma chave canônica) e devolve sempre o PRIMEIRO match,
 * escondendo qualquer ambiguidade real. Este módulo usa a chave canônica
 * de `telefone.ts` (DDD + últimos 8 dígitos — a mesma lógica correta já
 * usada por `valeria.ts`/`findLeadByTelefone`) e, quando mais de um
 * cliente bate com o mesmo telefone, marca `matchStatus:"ambiguous"` e
 * NUNCA associa automaticamente — fica para revisão humana futura.
 *
 * LIMITAÇÃO DOCUMENTADA — MULTIEMPRESA (seção 3 da rodada): o sistema
 * continua single-tenant hoje (`TrustedExecutionContext.organizationId`
 * resolve sempre para a mesma constante, ver `meta_brain_execution_context.ts`).
 * Este módulo não finge resolver isso — mas aplica o isolamento que É
 * tecnicamente possível sem validação adicional: tanto a chave do
 * documento-ponte quanto o `atendimentoId` gerado incluem `organizationId`
 * (nunca só `phoneNumberId__from`), então duas organizações diferentes
 * JAMAIS podem colidir na mesma chave Firestore, mesmo que o mesmo número
 * de telefone apareça em ambas — isso é uma garantia estrutural, não uma
 * simulação. O que continua NÃO validado (e é mantido desativado/não
 * reivindicado): nenhuma query cross-collection filtra por
 * `organizationId` hoje (porque só existe uma organização em produção) —
 * se um dia houver mais de uma, os LOOKUPS de cliente/lead por telefone
 * precisarão ganhar um filtro por organização antes de confiar neste
 * módulo para mais de um tenant.
 *
 * ESCOPO DESTA FASE (restrições explícitas da rodada): este módulo nunca
 * é chamado pelo webhook real em produção (não wired em `meta_webhook.ts`
 * nesta fase — ver relatório final, item 10). Suas escritas em
 * `atendimentos`/`meta_identity_bridges` só acontecem quando testado
 * (mocks ou Firestore Emulator) — nunca contra o projeto de produção real,
 * e nunca cria clientes/atendimentos na base real.
 */
import * as admin from "firebase-admin";
import type { TrustedExecutionContext } from "./meta_brain_execution_context";
import { resolveRuntimeEnvironment, isHomologInternaAutorizado } from "./environment_guard";
import { somenteDigitos, chaveCanonicaBR, paraE164BR } from "./telefone";
import { fsRead } from "./kv_store";
import type { Cliente } from "./types";
import { computeNameState, emptyNameState, type NameIdentificationState } from "./meta_name_identification";
import { getHomologConversaState } from "./meta_conversation_adapter";

export const BRIDGE_COL = "meta_identity_bridges";
export const ATENDIMENTOS_COL = "atendimentos";
export const MENSAGENS_SUBCOL = "mensagens";

// ── Identificadores determinísticos, SEMPRE server-side ────────────────────

/** Chave do documento-ponte — inclui organizationId (ver nota de isolamento no topo do arquivo). Nunca igual a `conversationId` da Meta (que não carrega organização). */
export function bridgeDocId(organizationId: string, phoneNumberId: string, from: string): string {
  return `${organizationId}__${phoneNumberId}__${from}`;
}

/**
 * `atendimentoId` real, determinístico e idempotente — namespace "meta_"
 * + organização torna este valor estruturalmente distinto de
 * `conversationId` (que é só `phoneNumberId__from`, sem prefixo nem
 * organização) mesmo quando ambos derivam dos mesmos dados brutos.
 */
export function atendimentoIdForMeta(organizationId: string, phoneNumberId: string, from: string): string {
  return `meta_${organizationId}__${phoneNumberId}__${from}`;
}

// ── Resolução de cliente por telefone (nunca cria, nunca escolhe o primeiro em caso de ambiguidade real) ──

export type ClientMatchResult =
  | { status: "no_match" }
  | { status: "single_match"; clienteId: string }
  | { status: "ambiguous"; candidateClienteIds: string[] };

/**
 * Lê `erp_vr/clientes` (mesmo doc agregado que o resto do ERP usa —
 * nunca uma cópia) e encontra TODOS os clientes cujo telefone é
 * equivalente ao informado, usando a chave canônica de `telefone.ts`
 * (DDD + últimos 8 dígitos — 9º dígito agnóstico), nunca o matcher legado
 * de substring. Nunca escolhe "o primeiro" quando há mais de um match —
 * isso é tratado explicitamente como ambiguidade.
 */
export async function findClientMatchesByPhone(fromPhone: string): Promise<ClientMatchResult> {
  const digits = somenteDigitos(fromPhone);
  if (!digits) return { status: "no_match" };

  const clientes = (await fsRead<Cliente[]>("clientes")) || [];
  const chaveAlvo = chaveCanonicaBR(fromPhone);

  const matches = clientes.filter((c) => {
    const telCliente = somenteDigitos(c.tel);
    if (!telCliente) return false;
    if (telCliente === digits) return true;
    if (chaveAlvo === null) return false;
    return chaveCanonicaBR(c.tel) === chaveAlvo;
  });

  const ids = Array.from(new Set(matches.map((c) => c.id).filter((id): id is string => !!id)));
  if (ids.length === 0) return { status: "no_match" };
  if (ids.length === 1) return { status: "single_match", clienteId: ids[0] };
  return { status: "ambiguous", candidateClienteIds: ids };
}

/** Fase 3.6G.1 — nome real já cadastrado no ERP para um clienteId resolvido (nunca inventado; `null` se o cliente não existir mais na lista ou não tiver nome). */
async function loadClienteNomeById(clienteId: string | null): Promise<string | null> {
  if (!clienteId) return null;
  const clientes = (await fsRead<Cliente[]>("clientes")) || [];
  const cliente = clientes.find((c) => c.id === clienteId);
  return cliente?.nome ?? null;
}

// ── Estado de identificação por nome — flat fields no atendimento real (Fase 3.6G.1) ──

interface AtendimentoNomeFields {
  nome: string | null;
  nomeOrigem: NameIdentificationState["origem"];
  nomeNivelConfianca: NameIdentificationState["nivelConfianca"];
  nomeJaPerguntado: boolean;
  nomeInformadoEspontaneamente: boolean;
  /** Fase 3.6H — nome dito na conversa que diverge de um nome ERP_CONFIRMADO, preservado para revisão humana, nunca aplicado automaticamente. */
  nomeConflitante: string | null;
}

function nameStateToFields(s: NameIdentificationState): AtendimentoNomeFields {
  return {
    nome: s.firstName,
    nomeOrigem: s.origem,
    nomeNivelConfianca: s.nivelConfianca,
    nomeJaPerguntado: s.jaPerguntado,
    nomeInformadoEspontaneamente: s.informadoEspontaneamente,
    nomeConflitante: s.conflictingConversationName,
  };
}

function fieldsToNameState(f: Partial<AtendimentoNomeFields> | undefined): NameIdentificationState {
  if (!f) return emptyNameState();
  return {
    firstName: f.nome ?? null,
    origem: f.nomeOrigem ?? "NAO_IDENTIFICADO",
    nivelConfianca: f.nomeNivelConfianca ?? "NENHUMA",
    jaPerguntado: !!f.nomeJaPerguntado,
    informadoEspontaneamente: !!f.nomeInformadoEspontaneamente,
    conflictingConversationName: f.nomeConflitante ?? null,
  };
}

// ── Reabertura após "resolvido" — mesmo princípio de decidirReaberturaAtendimento (atendimentos.ts/webhook.ts), reescrito aqui por convenção já estabelecida no projeto (nunca cross-import entre esses módulos) ──

interface AtendimentoRealLike {
  status?: string;
  modoAtendimento?: string;
  travaHumanaPermanente?: boolean;
}

interface ReaberturaDecision {
  reabrir: boolean;
  patch: Record<string, unknown>;
}

function decidirReaberturaAtendimentoMeta(atd: AtendimentoRealLike, isInboundCustomerMessage: boolean): ReaberturaDecision {
  if (!isInboundCustomerMessage || atd.status !== "resolvido") return { reabrir: false, patch: {} };
  const patch: Record<string, unknown> = { status: "aberto" };
  const eraHumanoSemTrava = atd.modoAtendimento === "humano" && atd.travaHumanaPermanente !== true;
  if (eraHumanoSemTrava) {
    patch.modoAtendimento = "valeria";
    patch.responsavelUid = null;
    patch.responsavelNome = null;
  }
  return { reabrir: true, patch };
}

// ── Resolução/criação idempotente da identidade ─────────────────────────────

export interface MetaIdentityBridgeRecord {
  bridgeId: string;
  conversationId: string;
  organizationId: string;
  phoneNumberId: string;
  from: string;
  atendimentoId: string;
  clienteId: string | null;
  matchStatus: ClientMatchResult["status"];
  candidateClienteIds: string[] | null;
  createdAt: number;
  updatedAt: number;
}

export type IdentityResolutionReason = "ENVIRONMENT_INDETERMINATE" | "INVALID_CONTEXT";

export type IdentityResolution =
  | { ok: true; record: MetaIdentityBridgeRecord; created: boolean; reopened: boolean }
  | { ok: false; reason: IdentityResolutionReason };

/**
 * Ponto único de resolução — idempotente (duas chamadas concorrentes para
 * a MESMA conversa convergem para o MESMO `atendimentoId`, nunca criam
 * dois atendimentos) e fail-closed (nunca escreve nada se o ambiente não
 * puder ser determinado com certeza — mesma disciplina de
 * `environment_guard.ts`).
 *
 * Caminho rápido: se o documento-ponte já existe, devolve direto (nenhuma
 * transação paga por esse custo). Caminho de criação (raro — só na
 * primeira mensagem de uma conversa nova) usa uma transação real para que
 * "mensagens simultâneas" nunca produzam dois atendimentos para a mesma
 * conversa.
 */
export async function resolveOrCreateIdentity(context: TrustedExecutionContext, opts: { isInboundCustomerMessage?: boolean } = {}): Promise<IdentityResolution> {
  // Achado real da Etapa 5B (2026-10-23): "indeterminado" bloqueia por
  // padrão (nunca cria/resolve identidade "na dúvida"), SALVO quando o
  // projeto é especificamente o de homologação interna autorizado
  // (erp-vrmarcas-cia-interna/seu gêmeo demo-) — esse projeto é, por
  // desenho, "indeterminado" para `resolveRuntimeEnvironment` (que só
  // conhece produção/erp-vrmarcas-homolog/demo-*), nunca "homologacao".
  // Nunca uma aceitação genérica: qualquer OUTRO projeto indeterminado
  // continua bloqueado exatamente como antes.
  const env = resolveRuntimeEnvironment();
  if (env === "indeterminado" && !isHomologInternaAutorizado()) {
    return { ok: false, reason: "ENVIRONMENT_INDETERMINATE" };
  }
  if (!context.conversationId || !context.organizationId || !context.phoneNumberId || !context.from) {
    return { ok: false, reason: "INVALID_CONTEXT" };
  }

  const db = admin.firestore();
  const bId = bridgeDocId(context.organizationId, context.phoneNumberId, context.from);
  const bridgeRef = db.collection(BRIDGE_COL).doc(bId);

  const fastSnap = await bridgeRef.get();
  if (fastSnap.exists) {
    const existing = fastSnap.data() as MetaIdentityBridgeRecord;
    const reopened = await applyReopeningIfNeeded(db, existing, !!opts.isInboundCustomerMessage);
    return { ok: true, record: existing, created: false, reopened };
  }

  // Primeira vez para esta conversa — resolve cliente ANTES da transação
  // (leitura de `erp_vr/clientes` não precisa estar dentro da transação:
  // o pior caso de uma corrida é duas resoluções de cliente idênticas,
  // nunca um atendimento duplicado, porque a CRIAÇÃO do atendimento/ponte
  // abaixo é que é transacional).
  const clientMatch = await findClientMatchesByPhone(context.from);
  const clienteId = clientMatch.status === "single_match" ? clientMatch.clienteId : null;
  const candidateClienteIds = clientMatch.status === "ambiguous" ? clientMatch.candidateClienteIds : null;
  const atendimentoId = atendimentoIdForMeta(context.organizationId, context.phoneNumberId, context.from);
  const telefoneE164 = paraE164BR(context.from);
  const now = Date.now();

  // Fase 3.6G.1 — nome já confirmado no ERP, se o cliente foi resolvido
  // inequivocamente (nunca para "ambiguous"/"no_match" — nesses casos
  // nenhum nome de cliente é lido). Estado inicial do atendimento: só
  // ERP_CONFIRMADO é possível aqui (ainda não houve conversa nem webhook
  // chegou a entregar um profile.name nesta chamada de criação).
  const erpConfirmedName = clienteId ? await loadClienteNomeById(clienteId) : null;
  const nomeInicial = computeNameState({ erpConfirmedName, conversationStatedName: null, whatsappDisplayName: null, previousState: emptyNameState() });

  const atendimentoRef = db.collection(ATENDIMENTOS_COL).doc(atendimentoId);

  const result = await db.runTransaction(async (tx) => {
    const bridgeSnap = await tx.get(bridgeRef);
    if (bridgeSnap.exists) {
      // Outra execução concorrente venceu a corrida entre o fastSnap acima
      // e agora — nunca cria um segundo registro, devolve o que já existe.
      return { record: bridgeSnap.data() as MetaIdentityBridgeRecord, created: false };
    }

    const atdSnap = await tx.get(atendimentoRef);
    if (!atdSnap.exists) {
      tx.set(atendimentoRef, {
        id: atendimentoId,
        channel: "whatsapp_meta",
        externalConversationId: null,
        providerConversationId: context.conversationId,
        contactId: null,
        leadId: null,
        clienteId,
        telefoneE164,
        ...nameStateToFields(nomeInicial),
        empresa: null,
        modoAtendimento: "valeria",
        responsavelUid: null,
        responsavelNome: null,
        status: "aberto",
        classificacao: clientMatch.status === "ambiguous" ? "nao_classificado" : "nao_classificado",
        marca: "indefinido",
        resumo: null,
        briefingRef: null,
        oportunidadeId: null,
        orcamentoId: null,
        naoLidas: 0,
        ultimaMensagem: null,
        ultimaInteracaoEm: now,
        createdAt: now,
        updatedAt: now,
        isTeste: env !== "production",
        requiresHuman: false,
        humanReason: null,
        priority: "NORMAL",
        travaHumanaPermanente: false,
        // Campos exclusivos da ponte Meta — nunca lidos pelo restante do
        // ERP (que não conhece este conceito), só para auditoria/depuração.
        metaIdentityMatchStatus: clientMatch.status,
        metaIdentityCandidateClienteIds: candidateClienteIds,
      });
    }

    const record: MetaIdentityBridgeRecord = {
      bridgeId: bId,
      conversationId: context.conversationId,
      organizationId: context.organizationId,
      phoneNumberId: context.phoneNumberId,
      from: context.from,
      atendimentoId,
      clienteId,
      matchStatus: clientMatch.status,
      candidateClienteIds,
      createdAt: now,
      updatedAt: now,
    };
    tx.set(bridgeRef, record);
    return { record, created: true };
  });

  return { ok: true, record: result.record, created: result.created, reopened: false };
}

/** Reaplica a reabertura (mesmo princípio de `decidirReaberturaAtendimento`) sobre o atendimento real já existente, se a mensagem for genuinamente do cliente e o atendimento estiver "resolvido". Idempotente — reler o estado dentro da transação evita reabrir duas vezes sob mensagens quase simultâneas. */
async function applyReopeningIfNeeded(db: FirebaseFirestore.Firestore, record: MetaIdentityBridgeRecord, isInboundCustomerMessage: boolean): Promise<boolean> {
  if (!isInboundCustomerMessage) return false;
  const ref = db.collection(ATENDIMENTOS_COL).doc(record.atendimentoId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const atd = snap.data() as AtendimentoRealLike;
    const decision = decidirReaberturaAtendimentoMeta(atd, true);
    if (!decision.reabrir) return false;
    tx.set(ref, { ...decision.patch, updatedAt: Date.now() }, { merge: true });
    return true;
  });
}

// ── Contrato corrigido de handoff — nunca envia o conversationId da Meta para atdSolicitarHumanoValeria ──

export type HandoffIdentityResolution =
  | { ok: true; atendimentoId: string; organizationId: string }
  | { ok: false; reason: IdentityResolutionReason };

/**
 * Usado pelos pontos de chamada de `requestQuoteReview` dentro do cérebro
 * Meta (`meta_brain_tools.ts`) — garante (de forma idempotente) que existe
 * um `atendimentoId` real antes de qualquer tentativa de handoff, e
 * devolve ESSE identificador para ser enviado a `atdSolicitarHumanoValeria`
 * no lugar do `conversationId` bruto da Meta. Fail-closed: se o ambiente
 * for indeterminado ou o contexto inválido, devolve `ok:false` — o
 * chamador NUNCA deve, nesse caso, tentar o handoff com o conversationId
 * cru como fallback (isso reintroduziria exatamente o bug original).
 */
export async function resolveAtendimentoIdForHandoff(context: TrustedExecutionContext): Promise<HandoffIdentityResolution> {
  const resolution = await resolveOrCreateIdentity(context, { isInboundCustomerMessage: false });
  if (!resolution.ok) return resolution;
  return { ok: true, atendimentoId: resolution.record.atendimentoId, organizationId: resolution.record.organizationId };
}

// ── Identificação por nome (Fase 3.6G.1) ────────────────────────────────────

export type NameSignalResult = { ok: true; state: NameIdentificationState; suggestAskNameNow: boolean } | { ok: false; reason: "NOT_FOUND" };

/**
 * Atualiza (de forma transacional, nunca perdendo uma confirmação mais
 * forte já gravada) o estado de identificação por nome de um atendimento
 * real já existente. NUNCA cria o atendimento (chame
 * `resolveOrCreateIdentity` antes) nem toca `erp_vr/clientes` — só o
 * campo `nome*` do próprio atendimento.
 *
 * FASE 3.6H — ACHADO CORRIGIDO: esta função NÃO GRAVA MAIS `jaPerguntado:
 * true` nesta chamada. `suggestAskNameNow:true` é só uma SUGESTÃO — o
 * cliente ainda não recebeu nenhuma pergunta até o turno realmente
 * produzir uma resposta final (nunca numa falha/resposta vazia/truncada).
 * Quem confirma que a pergunta foi de fato enviada é
 * `confirmNameAskedIfSuggested`, chamada só depois que
 * `meta_brain_llm.ts::runTurn` verifica `stopReason === "FINAL_TEXT"`.
 * Motivo (palavras do usuário): "Uma simples sugestão de perguntar o nome
 * não deve ser confundida com uma pergunta realmente enviada" e "Uma
 * falha, resposta vazia ou interrupção não pode registrar falsamente que
 * o cliente recebeu a pergunta."
 */
export async function recordNameSignal(
  atendimentoId: string,
  opts: { conversationStatedName?: string | null; whatsappDisplayName?: string | null; erpConfirmedName?: string | null }
): Promise<NameSignalResult> {
  const db = admin.firestore();
  const ref = db.collection(ATENDIMENTOS_COL).doc(atendimentoId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false as const, reason: "NOT_FOUND" as const };
    const atual = snap.data() as Partial<AtendimentoNomeFields>;
    const previousState = fieldsToNameState(atual);
    const candidato = computeNameState({
      erpConfirmedName: opts.erpConfirmedName ?? null,
      conversationStatedName: opts.conversationStatedName ?? null,
      whatsappDisplayName: opts.whatsappDisplayName ?? null,
      previousState,
    });
    const suggestAskNameNow = candidato.origem === "NAO_IDENTIFICADO" && !candidato.jaPerguntado;
    tx.set(ref, { ...nameStateToFields(candidato), updatedAt: Date.now() }, { merge: true });
    return { ok: true as const, state: candidato, suggestAskNameNow };
  });
}

/**
 * Fase 3.6H — confirma `jaPerguntado:true` SÓ depois que o backend já
 * verificou que o turno produziu uma resposta final de verdade
 * (`stopReason === "FINAL_TEXT"`) para uma sugestão feita neste mesmo
 * turno. Nunca chamada a partir de `recordNameSignal`/`computeNameState`
 * diretamente — só pelo chamador (`meta_brain_llm.ts::runTurn`) depois de
 * confirmar o resultado real do turno. Transacional e idempotente: uma
 * segunda chamada sobre um atendimento que já tem `jaPerguntado:true` é
 * um no-op seguro.
 */
export async function confirmNameAskedIfSuggested(atendimentoId: string): Promise<{ ok: true } | { ok: false; reason: "NOT_FOUND" }> {
  const db = admin.firestore();
  const ref = db.collection(ATENDIMENTOS_COL).doc(atendimentoId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false as const, reason: "NOT_FOUND" as const };
    const atual = snap.data() as Partial<AtendimentoNomeFields>;
    if (atual.nomeJaPerguntado === true) return { ok: true as const };
    tx.set(ref, { nomeJaPerguntado: true, updatedAt: Date.now() }, { merge: true });
    return { ok: true as const };
  });
}

/** Lê só o estado de nome já gravado, sem alterar nada — usado pelo visualizador/relatório (nunca inventa quando o atendimento não existe). */
export async function loadNameState(atendimentoId: string): Promise<NameIdentificationState | null> {
  const snap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  if (!snap.exists) return null;
  return fieldsToNameState(snap.data() as Partial<AtendimentoNomeFields>);
}

// ── Projeção para o painel — rodada "integração do WhatsApp Meta com o painel do ERP" (2026-12-04) ──

export interface AtendimentoProjectionPatch {
  modoAtendimento?: "valeria" | "humano";
  status?: "aberto" | "resolvido";
  requiresHuman?: boolean;
  travaHumanaPermanente?: boolean;
  responsavelUid?: string | null;
  responsavelNome?: string | null;
}

/**
 * ÚNICA escrita permitida de "estado" do painel a partir do canal Meta —
 * uma allowlist estrita de campos (nunca um `set` genérico) que o painel
 * já lê (`meta_human_control.ts::computeEffectiveControlMode` e o resto
 * do ERP). NUNCA é a fonte de verdade (essa continua sendo
 * `valeria_meta_homolog_conversas`, em `meta_conversation_adapter.ts`) —
 * esta função só espelha, melhor esforço, o estado real para a projeção
 * que o painel exibe. Nunca cria o documento (se a ponte de identidade
 * ainda não resolveu este atendimento, não há nada a espelhar ainda —
 * `resolveOrCreateIdentity` é sempre chamado antes, no caminho real).
 */
export async function syncAtendimentoProjection(atendimentoId: string, patch: AtendimentoProjectionPatch): Promise<void> {
  if (Object.keys(patch).length === 0) return;
  const db = admin.firestore();
  const ref = db.collection(ATENDIMENTOS_COL).doc(atendimentoId);
  const snap = await ref.get();
  if (!snap.exists) return; // nunca cria — só sincroniza um atendimento já resolvido pela ponte de identidade.
  await ref.set({ ...patch, updatedAt: Date.now() }, { merge: true });
}

/**
 * Rodada "corrigir estado do painel e recuperar histórico Meta"
 * (2026-12-04) — ACHADO REAL: `vendedorResolverAtendimentoMeta` nunca
 * incluía `modoAtendimento` no seu patch de projeção (por desenho —
 * Resolver nunca pode LIBERAR a IA, só a fonte de verdade decide isso).
 * Efeito colateral nunca percebido antes: um documento de projeção
 * criado com o valor padrão `"valeria"` ANTES de este espelhamento
 * existir (Fase 3.6B) nunca era corrigido por um Resolver subsequente,
 * mesmo quando a fonte de verdade real já estava `"humano"` há tempo
 * (handoff anterior) — o badge do painel mentia.
 *
 * Esta função é o ÚNICO caminho recomendado para qualquer sincronização
 * de projeção a partir de agora: sempre RELÊ o `modoAtendimento` real
 * atual da fonte de verdade (nunca confia em um valor fixo passado pelo
 * chamador) e o inclui no patch — nunca o inverso (nunca escreve na
 * fonte de verdade, só projeta o que ela já diz). `extraPatch` permite
 * a cada chamador sobrescrever campos específicos da AÇÃO que está
 * realizando (ex.: `responsavelUid`/`responsavelNome` no Assumir,
 * `requiresHuman:false` no Resolver — mesma convenção já usada pelo
 * "Resolver" legado em `functions/src/atendimentos.ts`), nunca
 * `modoAtendimento` (que deve vir sempre da fonte de verdade — passar
 * esse campo em `extraPatch` derrotaria o propósito desta função).
 */
export async function syncAtendimentoProjectionFromSourceOfTruth(
  atendimentoId: string,
  phoneNumberId: string,
  from: string,
  extraPatch: Omit<AtendimentoProjectionPatch, "modoAtendimento"> = {}
): Promise<void> {
  const real = await getHomologConversaState(phoneNumberId, from);
  if (!real) return;
  await syncAtendimentoProjection(atendimentoId, {
    modoAtendimento: real.modoAtendimento === "humano" ? "humano" : "valeria",
    status: real.resolvido ? "resolvido" : "aberto",
    requiresHuman: real.modoAtendimento === "humano",
    travaHumanaPermanente: real.travaHumanaPermanente === true,
    ...extraPatch,
  });
}

/**
 * Ponto único, best-effort, chamado pelo webhook real a cada mensagem
 * inbound elegível — garante (idempotente) que o `atendimentoId` real
 * existe, aplica a mesma reabertura de `resolveOrCreateIdentity` sobre a
 * PROJEÇÃO, espelha a mensagem para `atendimentos/{id}/mensagens` (mesmo
 * formato que o canal Chatvolt já usa) e sincroniza o selo visual com o
 * estado real recém-lido (informado pelo chamador, nunca relido aqui —
 * evita uma segunda leitura da fonte de verdade). NUNCA lança — uma falha
 * aqui é só uma falha de observabilidade do painel, nunca do atendimento
 * real (mesma disciplina de `intakeInboundImage`/`attachVisualObservations`).
 */
export async function mirrorInboundToPanel(
  context: TrustedExecutionContext,
  msg: { externalMessageId: string; text: string | null; attachments: Array<Record<string, unknown>>; timestampMs: number },
  realState: { modoAtendimento: "ia" | "humano"; resolvido: boolean }
): Promise<void> {
  try {
    const resolution = await resolveOrCreateIdentity(context, { isInboundCustomerMessage: true });
    if (!resolution.ok) return;
    await recordInboundMessageOnRealAtendimento(resolution.record.atendimentoId, msg);
    await syncAtendimentoProjection(resolution.record.atendimentoId, {
      modoAtendimento: realState.modoAtendimento === "humano" ? "humano" : "valeria",
      status: realState.resolvido ? "resolvido" : "aberto",
      requiresHuman: realState.modoAtendimento === "humano",
    });
  } catch (e) {
    console.error("[meta_identity_bridge] falha ao espelhar mensagem inbound para o painel (atendimento real segue intacto):", (e as Error).message);
  }
}

/** Espelho simétrico para mensagens outbound (Valéria, backend ou humano) — mesma disciplina best-effort/nunca lança. Só persiste como "sent" quando o chamador já confirmou que a Meta aceitou (nunca aqui uma suposição otimista). */
export async function mirrorOutboundToPanel(
  context: TrustedExecutionContext,
  msg: { externalMessageId: string; idempotencyKey: string; text: string; origem: "valeria" | "humano" | "backend" }
): Promise<void> {
  try {
    const resolution = await resolveOrCreateIdentity(context, { isInboundCustomerMessage: false });
    if (!resolution.ok) return;
    const { messageDocId } = await recordOutboundMessageOnRealAtendimento(resolution.record.atendimentoId, context.organizationId, {
      idempotencyKey: msg.idempotencyKey,
      text: msg.text,
      origem: msg.origem === "humano" ? "humano" : "valeria",
      entregaReal: false,
    });
    await markOutboundMessageDeliveryStatus(resolution.record.atendimentoId, messageDocId, {
      status: "sent",
      providerMessageId: msg.externalMessageId,
      organizationId: context.organizationId,
      text: msg.text,
    });
  } catch (e) {
    console.error("[meta_identity_bridge] falha ao espelhar mensagem outbound para o painel (mensagem real já enviada/persistida):", (e as Error).message);
  }
}

// ── Histórico — preparado para a futura aba Atendimentos (não wired no webhook real nesta fase) ──

export interface RealAtendimentoInboundMessage {
  externalMessageId: string;
  text: string | null;
  attachments: Array<Record<string, unknown>>;
  timestampMs: number;
}

/** Grava no MESMO formato real (`atendimentos/{id}/mensagens`) que o canal Chatvolt já usa — `actorType:"customer"`, `provider:"meta"` — para que uma futura tela de Atendimentos exiba as duas origens sem precisar de um caso especial. Idempotente pelo id da própria mensagem Meta. */
export async function recordInboundMessageOnRealAtendimento(atendimentoId: string, msg: RealAtendimentoInboundMessage): Promise<void> {
  const db = admin.firestore();
  const ref = db.collection(ATENDIMENTOS_COL).doc(atendimentoId).collection(MENSAGENS_SUBCOL).doc(msg.externalMessageId);
  await ref.set(
    {
      id: msg.externalMessageId,
      atendimentoId,
      providerMessageId: msg.externalMessageId,
      idempotencyKey: msg.externalMessageId,
      actorType: "customer",
      actorId: null,
      actorName: null,
      text: msg.text,
      attachments: msg.attachments,
      deliveryStatus: "sent",
      provider: "meta",
      createdAt: Date.now(),
    },
    { merge: false }
  );
  await db.collection(ATENDIMENTOS_COL).doc(atendimentoId).set({ ultimaMensagem: msg.text, ultimaInteracaoEm: msg.timestampMs, updatedAt: Date.now() }, { merge: true });
}

export interface RealAtendimentoOutboundMessage {
  idempotencyKey: string;
  text: string;
  origem: "valeria" | "humano";
  actorId?: string | null;
  actorName?: string | null;
  /**
   * FASE 3.6C — por padrão "pending": uma mensagem NUNCA é marcada como
   * "sent" só porque foi gerada/aceita internamente — só depois que o
   * provedor (Graph API da Meta, nesta fase sempre SIMULADO) confirmar o
   * envio (`markOutboundMessageDeliveryStatus`). Passar "sent" aqui
   * diretamente só é aceitável para canais que não têm essa confirmação
   * assíncrona (nenhum caso real hoje).
   */
  deliveryStatus?: "pending" | "sent" | "failed";
  /**
   * Fase 3.7H, seção 2 — metadados de rastreabilidade, só preenchidos
   * quando o chamador os tem (sempre o caso para `origem:"valeria"`
   * gerada por `ValeriaLlmBrain`; nunca inventados para outros
   * chamadores — `undefined` fica `null` no documento, "versão
   * desconhecida", nunca um valor presumido).
   */
  promptVersion?: string | null;
  model?: string | null;
  executionId?: string | null;
  /**
   * Fase 3.7H, seção 2 — default `false` (nunca omitido no documento
   * gravado) — todo chamador real hoje é deste pipeline local, que nunca
   * chama a Graph API. Gravado explicitamente no documento (em vez de só
   * documentado em comentário) para a Central de Inteligência e
   * qualquer consulta futura distinguirem, sem ambiguidade, uma mensagem
   * "sent" simulada de uma efetivamente entregue a um WhatsApp real.
   * Existe como parâmetro (em vez de uma constante fixa) só para o dia
   * em que um canal com entrega real existir — nunca uma suposição
   * otimista até lá.
   */
  entregaReal?: boolean;
}

/** Espelha `persistOutboundHomolog`, mas na coleção REAL — `actorType` reflete a origem real (nunca "customer"), nunca sobrescreve mensagens anteriores. Idempotente pelo doc id (`pending_${idempotencyKey}`) — uma segunda chamada com a MESMA `idempotencyKey` nunca cria um segundo documento (escreve com `merge` no mesmo doc). Devolve o id do documento para uma eventual confirmação tardia do provedor via `markOutboundMessageDeliveryStatus`. */
export async function recordOutboundMessageOnRealAtendimento(atendimentoId: string, organizationId: string, msg: RealAtendimentoOutboundMessage): Promise<{ messageDocId: string }> {
  const db = admin.firestore();
  const messageDocId = `pending_${msg.idempotencyKey}`;
  const ref = db.collection(ATENDIMENTOS_COL).doc(atendimentoId).collection(MENSAGENS_SUBCOL).doc(messageDocId);
  await ref.set(
    {
      id: messageDocId,
      atendimentoId,
      providerMessageId: null,
      idempotencyKey: msg.idempotencyKey,
      actorType: msg.origem === "humano" ? "human" : "valeria",
      actorId: msg.actorId ?? null,
      actorName: msg.actorName ?? null,
      text: msg.text,
      attachments: [],
      deliveryStatus: msg.deliveryStatus ?? "pending",
      provider: "meta",
      createdAt: Date.now(),
      promptVersion: msg.promptVersion ?? null,
      model: msg.model ?? null,
      executionId: msg.executionId ?? null,
      entregaReal: msg.entregaReal ?? false,
    },
    { merge: true }
  );
  if ((msg.deliveryStatus ?? "pending") === "sent") {
    await db.collection(ATENDIMENTOS_COL).doc(atendimentoId).set({ ultimaMensagem: msg.text, ultimaInteracaoEm: Date.now(), updatedAt: Date.now(), organizationId }, { merge: true });
  }
  return { messageDocId };
}

/**
 * Confirmação (tardia ou imediata) do provedor — SÓ aqui uma mensagem
 * passa a "sent"/"failed". Nunca cria um documento novo (`merge:true`
 * sobre o mesmo id criado por `recordOutboundMessageOnRealAtendimento`)
 * — uma confirmação que chega depois de outra (fora de ordem) nunca
 * regride um estado terminal já conhecido.
 */
export async function markOutboundMessageDeliveryStatus(
  atendimentoId: string,
  messageDocId: string,
  result: { status: "sent" | "failed"; providerMessageId?: string | null; organizationId: string; text: string }
): Promise<void> {
  const db = admin.firestore();
  const ref = db.collection(ATENDIMENTOS_COL).doc(atendimentoId).collection(MENSAGENS_SUBCOL).doc(messageDocId);
  const snap = await ref.get();
  if (!snap.exists) return; // nunca cria a mensagem aqui — confirmação sem registro prévio é um erro de uso do chamador, não um estado válido.
  const atual = snap.data() as { deliveryStatus?: string } | undefined;
  if (atual?.deliveryStatus === "sent" || atual?.deliveryStatus === "failed") return; // estado terminal — nunca regredido por uma confirmação fora de ordem.
  await ref.set({ deliveryStatus: result.status, providerMessageId: result.providerMessageId ?? null }, { merge: true });
  if (result.status === "sent") {
    await db.collection(ATENDIMENTOS_COL).doc(atendimentoId).set({ ultimaMensagem: result.text, ultimaInteracaoEm: Date.now(), updatedAt: Date.now(), organizationId: result.organizationId }, { merge: true });
  }
}
