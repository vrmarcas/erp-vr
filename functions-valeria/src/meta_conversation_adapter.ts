/**
 * meta_conversation_adapter.ts — Fase 2 (2026-10-21).
 *
 * ÚNICA fronteira de persistência do canal Meta nesta fase. Escreve
 * exclusivamente em coleções de homologação isoladas — NUNCA em
 * `atendimentos`, `clientes`, `crm_leads`, `orcamentos`, `vitre_orcamentos`,
 * `erp_vr` ou qualquer outra coleção operacional real do projeto
 * `erp-vrmarcas` (requisito explícito da seção 9 da Fase 2: não misturar
 * eventos de teste com atendimentos reais).
 *
 * `meta_static_safety.test.ts` prova estaticamente que nenhum módulo deste
 * conjunto referencia essas coleções operacionais.
 */
import * as admin from "firebase-admin";
import type { MetaInboundMessage, MetaStatusEvent, MetaMediaRef, MetaHumanEchoMessage, MetaAppStateSyncEvent, MetaHistorySyncEvent } from "./meta_types";
import { shouldApplyStatusTransition } from "./meta_idempotency";

export const HOMOLOG_CONVERSAS_COL = "valeria_meta_homolog_conversas";
export const HOMOLOG_MENSAGENS_SUBCOL = "mensagens";
export const HOMOLOG_REJEITADOS_COL = "valeria_meta_homolog_rejeitados";
/** Coexistence — eventos de sincronização (app_state_sync/history), nunca uma conversa real — isolado de propósito, nunca lido por getHomologConversaState/getRecentHomologMessages. */
export const HOMOLOG_COEXISTENCE_SYNC_COL = "valeria_meta_homolog_coexistence_sync";

function conversaDocId(phoneNumberId: string, from: string): string {
  return `${phoneNumberId}__${from}`;
}

export type ModoAtendimentoHomolog = "ia" | "humano";

/**
 * Rodada "corrigir confirmação ao cliente no handoff humano" (2026-12-04)
 * — achado real do 5º teste do Piloto 4: o handoff de material não
 * cadastrado bloqueava a IA corretamente (`modoAtendimento:"humano"`),
 * mas a resposta final do próprio turno (que JÁ reconhecia o pedido) era
 * suprimida pela checagem geral `claimAutoSendIfIaMode` — o cliente
 * ficava sem nenhuma confirmação. Este marcador é a ÚNICA exceção: uma
 * confirmação específica DESTE handoff, nunca uma liberação geral de
 * envio em modo humano (ver `claimHandoffConfirmationSend`, que só
 * libera exatamente esta mensagem, nunca mais).
 */
export interface PendingHandoffConfirmation {
  /** Identificador único deste handoff (determinístico, nunca aleatório) — nunca reaproveitado por outro handoff. */
  key: string;
  /** Texto fixo determinado pelo backend (nunca uma chamada nova ao GPT). */
  text: string;
  /** true depois que `claimHandoffConfirmationSend` já reservou o envio — nunca reaberto, mesmo se o envio falhar depois. */
  claimed: boolean;
  createdAt: number;
}

export interface HomologConversaState {
  conversaId: string;
  phoneNumberId: string;
  from: string;
  modoAtendimento: ModoAtendimentoHomolog;
  resolvido: boolean;
  createdAt: number;
  updatedAt: number;
  lastInboundAt: number | null;
  /** Presente só enquanto existe uma confirmação de handoff pendente/reservada deste turno — ver `PendingHandoffConfirmation`. */
  pendingHandoffConfirmation?: PendingHandoffConfirmation;
  /**
   * Rodada "integração do WhatsApp Meta com o painel do ERP" (2026-12-04)
   * — mesmo conceito de `travaHumanaPermanente` já usado pela ponte de
   * identidade/painel (`meta_identity_bridge.ts`/`meta_human_control.ts`),
   * agora também na FONTE DE VERDADE real do canal Meta. Default `false`
   * (nunca travado sem uma decisão explícita de vendedor —
   * `setTravaHumanaPermanenteHomolog`). Quando `true`, a reabertura
   * automática em `persistInboundHomolog` NUNCA devolve `modoAtendimento`
   * para "ia", mesmo com `resolvido:true` — só uma ação humana explícita
   * (fora do escopo desta rodada) pode desligar a trava.
   */
  travaHumanaPermanente?: boolean;
  resolvedBy?: { uid: string; nome: string } | null;
  resolvedAt?: number | null;
  assumedBy?: { uid: string; nome: string } | null;
  assumedAt?: number | null;
}

/** Lê o estado atual da conversa de homologação (nunca a coleção real `atendimentos`). */
export async function getHomologConversaState(phoneNumberId: string, from: string): Promise<HomologConversaState | null> {
  const id = conversaDocId(phoneNumberId, from);
  const snap = await admin.firestore().collection(HOMOLOG_CONVERSAS_COL).doc(id).get();
  return snap.exists ? (snap.data() as HomologConversaState) : null;
}

export interface HomologMensagem {
  externalMessageId: string;
  direction: "inbound" | "outbound";
  type: string | null;
  text: string | null;
  timestampMs: number;
  origem?: "backend" | "ia" | "humano";
  /**
   * Rodada "visão e briefing comercial" (2026-10-28) — já era gravado por
   * `persistInboundHomolog` (linha abaixo), mas faltava na interface;
   * adicionado aqui para permitir ler `mediaRef.caption` no histórico
   * (ver `historyToLlmMessages`, meta_brain_llm.ts) — nunca uma mudança
   * de escrita, só do tipo já refletindo o que já era persistido.
   */
  mediaRef?: MetaMediaRef | null;
  /**
   * Rodada "corrigir contexto temporal + persistir respostas da IA"
   * (2026-12-03) — já era gravado por `persistInboundHomolog`/
   * `persistOutboundHomolog` (`createdAt: Date.now()`) desde sempre, mas
   * faltava na interface. É o carimbo do PRÓPRIO servidor (nunca o
   * `timestamp` que a Meta manda no payload, que é só o relógio do
   * remetente) — por isso é o único campo confiável para decidir corte de
   * sessão (ver `trimToActiveSession` abaixo). `timestampMs` continua
   * sendo o campo de ORDENAÇÃO cronológica (inalterado) — os dois têm
   * papéis diferentes, nunca um substituindo o outro.
   */
  createdAt: number;
}

/**
 * Fase 3.2 — leitura do histórico para o cérebro montar o contexto do
 * prompt. Só leitura, nunca cria nem altera nada. Ordenado do mais antigo
 * para o mais recente (ordem de conversa), limitado a `limit` mensagens
 * mais recentes (nunca o histórico inteiro — ver meta_brain_llm.ts para o
 * limite padrão e a justificativa de custo/contexto).
 */
export async function getRecentHomologMessages(phoneNumberId: string, from: string, limit: number): Promise<HomologMensagem[]> {
  const conversaId = conversaDocId(phoneNumberId, from);
  const snap = await admin
    .firestore()
    .collection(HOMOLOG_CONVERSAS_COL)
    .doc(conversaId)
    .collection(HOMOLOG_MENSAGENS_SUBCOL)
    .orderBy("timestampMs", "desc")
    .limit(limit)
    .get();
  const mensagens = snap.docs.map((d) => d.data() as HomologMensagem);
  return mensagens.reverse(); // devolve em ordem cronológica (mais antiga primeiro)
}

/**
 * Persiste uma mensagem inbound na camada isolada de homologação.
 * Reabre automaticamente uma conversa marcada como `resolvido:true` quando
 * chega uma nova mensagem genuína do cliente — mesmo princípio da feature
 * de reabertura já existente em `atendimentos.ts`/`webhook.ts` para o
 * canal Chatvolt, só que aplicado à conversa de homologação Meta, nunca à
 * coleção real.
 */
export async function persistInboundHomolog(msg: MetaInboundMessage): Promise<{ reaberta: boolean }> {
  const db = admin.firestore();
  const conversaId = conversaDocId(msg.phoneNumberId, msg.from);
  const ref = db.collection(HOMOLOG_CONVERSAS_COL).doc(conversaId);
  const now = Date.now();

  const snap = await ref.get();
  const existing = snap.exists ? (snap.data() as HomologConversaState) : null;
  const reaberta = !!existing?.resolvido;

  // Rodada "integração do WhatsApp Meta com o painel do ERP" (2026-12-04)
  // — mesmo princípio de `decidirReaberturaAtendimentoMeta`
  // (meta_identity_bridge.ts), agora aplicado à FONTE DE VERDADE real:
  // uma mensagem genuína do cliente só devolve `modoAtendimento` para
  // "ia" quando o atendimento estava realmente `resolvido:true` E em modo
  // humano E sem trava permanente — nunca ao reabrir um atendimento que
  // nunca foi marcado como resolvido (nesse caso `modoAtendimento` só
  // muda por uma ação humana/handoff explícita, nunca por este caminho).
  const eraHumanoSemTrava = reaberta && existing?.modoAtendimento === "humano" && existing?.travaHumanaPermanente !== true;
  const modoAtendimentoFinal: ModoAtendimentoHomolog = eraHumanoSemTrava ? "ia" : (existing?.modoAtendimento ?? "ia");

  await ref.set(
    {
      conversaId,
      phoneNumberId: msg.phoneNumberId,
      from: msg.from,
      modoAtendimento: modoAtendimentoFinal,
      resolvido: false, // nova mensagem de cliente sempre reabre, se estava resolvida
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastInboundAt: now,
      ...(eraHumanoSemTrava ? { assumedBy: null, assumedAt: null } : {}),
    } as HomologConversaState,
    { merge: true }
  );

  await ref.collection(HOMOLOG_MENSAGENS_SUBCOL).doc(msg.externalMessageId).set(
    {
      externalMessageId: msg.externalMessageId,
      direction: "inbound",
      type: msg.type,
      text: msg.text,
      mediaRef: msg.mediaRef,
      contextMessageId: msg.contextMessageId,
      timestampMs: msg.timestampMs,
      createdAt: now,
    },
    { merge: false }
  );

  return { reaberta };
}

/** Registra uma mensagem de saída (origem "backend" ou "operador humano") no histórico isolado de homologação — nunca apaga mensagens anteriores (preservação de histórico). */
export async function persistOutboundHomolog(opts: {
  phoneNumberId: string;
  to: string;
  externalMessageId: string | null;
  idempotencyKey: string;
  text: string | null;
  origem: "backend" | "ia" | "humano";
}): Promise<void> {
  const conversaId = conversaDocId(opts.phoneNumberId, opts.to);
  const ref = admin.firestore().collection(HOMOLOG_CONVERSAS_COL).doc(conversaId);
  const now = Date.now();
  await ref.set({ conversaId, phoneNumberId: opts.phoneNumberId, from: opts.to, updatedAt: now }, { merge: true });
  await ref
    .collection(HOMOLOG_MENSAGENS_SUBCOL)
    .doc(opts.externalMessageId ?? `pending_${opts.idempotencyKey}`)
    .set(
      {
        externalMessageId: opts.externalMessageId,
        idempotencyKey: opts.idempotencyKey,
        direction: "outbound",
        origem: opts.origem,
        text: opts.text,
        // Fase 3.6F — ACHADO REAL: este documento nunca tinha `timestampMs`.
        // `getRecentHomologMessages` usa `.orderBy("timestampMs", "desc")` —
        // o Firestore exclui do resultado qualquer documento que não tenha
        // o campo usado no orderBy, então toda mensagem de SAÍDA (a
        // própria resposta da Valéria) ficava INVISÍVEL para o histórico
        // que o cérebro lê no próximo turno — só as mensagens do cliente
        // apareciam. Corrigido adicionando o mesmo campo que as mensagens
        // inbound já têm (ver persistInboundHomolog acima).
        timestampMs: now,
        createdAt: now,
      },
      { merge: false }
    );
}

/**
 * Persiste um evento de status (sent/delivered/read/failed), respeitando a
 * ordem de prioridade — um "sent" chegando depois de um "read" (fora de
 * ordem na rede) nunca regride o status já conhecido.
 */
export async function persistStatusHomolog(evt: MetaStatusEvent): Promise<void> {
  const ref = admin.firestore().collection("valeria_meta_homolog_status").doc(evt.externalMessageId);
  const snap = await ref.get();
  const current = snap.exists ? (snap.data() as { status?: string }) : null;

  if (!shouldApplyStatusTransition(current?.status ?? null, evt.status)) return;

  await ref.set(
    {
      externalMessageId: evt.externalMessageId,
      status: evt.status,
      recipientId: evt.recipientId,
      errors: evt.errors,
      updatedAt: Date.now(),
    },
    { merge: true }
  );
}

/** Registra, só para diagnóstico, um evento recebido de um remetente/phone_number_id NÃO autorizado — nunca cria/atualiza uma conversa de homologação para ele. */
export async function persistRejectedUnauthorized(reason: string, raw: unknown): Promise<void> {
  await admin
    .firestore()
    .collection(HOMOLOG_REJEITADOS_COL)
    .add({ reason, raw: redactRaw(raw), createdAt: Date.now() });
}

/** Nunca persiste texto de mensagem em diagnóstico de rejeição — só metadados técnicos (requisito de logging da Fase 2, seção 5). */
function redactRaw(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return null;
  const clone = { ...(raw as Record<string, unknown>) };
  delete clone.text;
  delete clone.button;
  delete clone.interactive;
  return clone;
}

export async function setModoAtendimentoHomolog(phoneNumberId: string, from: string, modo: ModoAtendimentoHomolog): Promise<void> {
  const conversaId = conversaDocId(phoneNumberId, from);
  await admin.firestore().collection(HOMOLOG_CONVERSAS_COL).doc(conversaId).set({ modoAtendimento: modo, updatedAt: Date.now() }, { merge: true });
}

export interface HomologVendedor {
  uid: string;
  nome: string;
}

export type AssumirHomologResult = { ok: true } | { ok: false; reason: "JA_HUMANO" };

/**
 * Rodada "integração do WhatsApp Meta com o painel do ERP" (2026-12-04) —
 * botão "Assumir" do painel, operando sobre a FONTE DE VERDADE real
 * (nunca só a projeção em `atendimentos`). Transacional: se outra
 * intervenção humana (handoff, echo do vendedor, ou outra chamada de
 * "Assumir") já venceu a corrida, devolve `JA_HUMANO` em vez de
 * sobrescrever silenciosamente — mesma disciplina de corrida já usada por
 * `setModoAtendimentoHumanoComHandoffPendente`.
 */
export async function assumirAtendimentoHomolog(phoneNumberId: string, from: string, vendedor: HomologVendedor): Promise<AssumirHomologResult> {
  const db = admin.firestore();
  const conversaId = conversaDocId(phoneNumberId, from);
  const ref = db.collection(HOMOLOG_CONVERSAS_COL).doc(conversaId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists ? (snap.data() as HomologConversaState) : null;
    if (existing?.modoAtendimento === "humano") {
      return { ok: false, reason: "JA_HUMANO" } as const;
    }
    const now = Date.now();
    tx.set(
      ref,
      {
        conversaId,
        phoneNumberId,
        from,
        modoAtendimento: "humano" as ModoAtendimentoHomolog,
        resolvido: false,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        assumedBy: vendedor,
        assumedAt: now,
      } as HomologConversaState,
      { merge: true }
    );
    return { ok: true } as const;
  });
}

export type ResolverHomologResult = { ok: true } | { ok: false; reason: "NOT_FOUND" };

/**
 * Botão "✓ Resolver" — marca `resolvido:true` SEM NUNCA tocar
 * `modoAtendimento` (requisito explícito: "não liberar imediatamente a
 * IA"). A IA só volta a responder quando uma mensagem genuína do cliente
 * passar pela reabertura de `persistInboundHomolog` (acima) — nunca por
 * efeito direto desta função. Idempotente: resolver um atendimento já
 * resolvido é um no-op seguro (nunca sobrescreve `resolvedBy`/`resolvedAt`
 * de uma resolução anterior com uma chamada duplicada/tardia).
 */
export async function resolverHomologConversa(phoneNumberId: string, from: string, vendedor: HomologVendedor): Promise<ResolverHomologResult> {
  const db = admin.firestore();
  const conversaId = conversaDocId(phoneNumberId, from);
  const ref = db.collection(HOMOLOG_CONVERSAS_COL).doc(conversaId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false, reason: "NOT_FOUND" } as const;
    const existing = snap.data() as HomologConversaState;
    if (existing.resolvido === true) return { ok: true } as const; // já resolvido — nunca sobrescreve o registro anterior.
    tx.set(ref, { resolvido: true, resolvedBy: vendedor, resolvedAt: Date.now(), updatedAt: Date.now() }, { merge: true });
    return { ok: true } as const;
  });
}

/** Trava permanente — nunca ligada automaticamente (só ação humana explícita, fora desta rodada de teste). Quando `true`, a reabertura automática de `persistInboundHomolog` nunca devolve `modoAtendimento` para "ia". */
export async function setTravaHumanaPermanenteHomolog(phoneNumberId: string, from: string, value: boolean): Promise<void> {
  const conversaId = conversaDocId(phoneNumberId, from);
  await admin.firestore().collection(HOMOLOG_CONVERSAS_COL).doc(conversaId).set({ travaHumanaPermanente: value, updatedAt: Date.now() }, { merge: true });
}

/**
 * Transição ESPECÍFICA para o handoff de material não cadastrado (rodada
 * "corrigir confirmação ao cliente no handoff humano", 2026-12-04) —
 * nunca usada por outro handoff/motivo. Transacional: só agenda uma
 * confirmação pendente quando ESTA chamada é quem de fato transiciona
 * `modoAtendimento` de "ia" para "humano" — requisito explícito "não
 * liberar a confirmação se um humano já tiver assumido anteriormente ou
 * houver intervenção humana concorrente" (seção 2). Se a conversa já
 * estava em modo humano (handoff anterior, echo do vendedor, ou corrida
 * concorrente que ganhou a transação primeiro), `triggered:false` — nunca
 * sobrescreve o estado existente, nunca agenda uma segunda confirmação.
 */
export async function setModoAtendimentoHumanoComHandoffPendente(
  phoneNumberId: string,
  from: string,
  handoffKey: string,
  confirmationText: string
): Promise<{ triggered: boolean }> {
  const db = admin.firestore();
  const conversaId = conversaDocId(phoneNumberId, from);
  const ref = db.collection(HOMOLOG_CONVERSAS_COL).doc(conversaId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists ? (snap.data() as HomologConversaState) : null;
    if (existing?.modoAtendimento === "humano") {
      return { triggered: false };
    }
    const now = Date.now();
    tx.set(
      ref,
      {
        conversaId,
        phoneNumberId,
        from,
        modoAtendimento: "humano" as ModoAtendimentoHomolog,
        resolvido: existing?.resolvido ?? false,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        pendingHandoffConfirmation: { key: handoffKey, text: confirmationText, claimed: false, createdAt: now } as PendingHandoffConfirmation,
      },
      { merge: true }
    );
    return { triggered: true };
  });
}

export type HandoffConfirmationClaimResult =
  | { allowed: true; text: string }
  | { allowed: false; reason: "HANDOFF_NAO_PENDENTE" | "JA_CONFIRMADO" };

/**
 * Checagem TARDIA e transacional, análoga a `claimAutoSendIfIaMode`, mas
 * restrita a UMA confirmação específica (`handoffKey`) — nunca uma
 * liberação geral de envio em modo humano. Idempotente: uma segunda
 * chamada com a MESMA `handoffKey` (reentrância dentro do mesmo processo,
 * nunca duplicidade de webhook — esta já é bloqueada antes, em
 * meta_idempotency.ts) sempre devolve `JA_CONFIRMADO`, nunca um segundo
 * envio.
 */
export async function claimHandoffConfirmationSend(phoneNumberId: string, from: string, handoffKey: string): Promise<HandoffConfirmationClaimResult> {
  const db = admin.firestore();
  const ref = db.collection(HOMOLOG_CONVERSAS_COL).doc(conversaDocId(phoneNumberId, from));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const state = snap.exists ? (snap.data() as HomologConversaState) : null;
    const pending = state?.pendingHandoffConfirmation;
    if (!pending || pending.key !== handoffKey) {
      return { allowed: false, reason: "HANDOFF_NAO_PENDENTE" } as const;
    }
    if (pending.claimed) {
      return { allowed: false, reason: "JA_CONFIRMADO" } as const;
    }
    tx.set(ref, { pendingHandoffConfirmation: { ...pending, claimed: true } }, { merge: true });
    return { allowed: true, text: pending.text } as const;
  });
}

// ── Coexistence ──────────────────────────────────────────────────────────

/**
 * Persiste um echo de mensagem enviada pelo PRÓPRIO vendedor (app WhatsApp
 * Business/companion device) — NUNCA grava como `direction:"inbound"`
 * (seria confundir com mensagem do cliente) nem alimenta a IA como
 * instrução do cliente (o cérebro só lê `direction:"inbound"`, ver
 * meta_brain_llm.ts::historyToLlmMessages — um echo nunca aparece lá como
 * mensagem de usuário).
 *
 * Reutiliza o MESMO campo `modoAtendimento` já usado pelo resto do
 * pipeline (nunca um segundo mecanismo de bloqueio) — transação única:
 * ou a mensagem é registrada E o modo vira "humano", ou nenhuma das duas
 * coisas acontece (nunca um estado parcial).
 */
export async function persistHumanEchoHomolog(echo: MetaHumanEchoMessage): Promise<void> {
  const db = admin.firestore();
  const conversaId = conversaDocId(echo.phoneNumberId, echo.to);
  const ref = db.collection(HOMOLOG_CONVERSAS_COL).doc(conversaId);
  const msgRef = ref.collection(HOMOLOG_MENSAGENS_SUBCOL).doc(echo.externalMessageId);
  const now = Date.now();

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists ? (snap.data() as HomologConversaState) : null;

    tx.set(
      ref,
      {
        conversaId,
        phoneNumberId: echo.phoneNumberId,
        from: echo.to,
        modoAtendimento: "humano" as ModoAtendimentoHomolog,
        resolvido: existing?.resolvido ?? false,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        lastInboundAt: existing?.lastInboundAt ?? null,
        lastHumanEchoAt: now,
      } as HomologConversaState & { lastHumanEchoAt: number },
      { merge: true }
    );

    tx.set(
      msgRef,
      {
        externalMessageId: echo.externalMessageId,
        direction: "outbound",
        origem: "humano",
        type: echo.type,
        text: echo.text,
        timestampMs: echo.timestampMs,
        createdAt: now,
      },
      { merge: true } // merge:true — um reenvio do MESMO echo (mesmo doc id) nunca duplica nem perde dado já gravado.
    );
  });
}

/** `smb_app_state_sync` — tratamento mínimo deliberado: só registra que o evento chegou (idempotente pela dedupeKey), nunca interpreta conteúdo, nunca toca em `valeria_meta_homolog_conversas`. */
export async function persistAppStateSyncEvent(evt: MetaAppStateSyncEvent): Promise<void> {
  await admin
    .firestore()
    .collection(HOMOLOG_COEXISTENCE_SYNC_COL)
    .doc(evt.dedupeKey)
    .set({ kind: "app_state_sync", phoneNumberId: evt.phoneNumberId, wabaId: evt.wabaId, receivedAt: Date.now() }, { merge: true });
}

/**
 * `history` — tratamento mínimo deliberado (nunca sincronização completa
 * mensagem-a-mensagem nesta fase): só metadados do chunk (fase/ordem/
 * progresso/contagens), nunca o conteúdo das mensagens, nunca cria ou
 * atualiza `valeria_meta_homolog_conversas`, nunca cria orçamento/efeito
 * financeiro, nunca promove um contato sincronizado a cadastro comercial
 * confirmado.
 */
export async function persistHistorySyncEvent(evt: MetaHistorySyncEvent): Promise<void> {
  await admin
    .firestore()
    .collection(HOMOLOG_COEXISTENCE_SYNC_COL)
    .doc(evt.dedupeKey)
    .set(
      {
        kind: "history_sync",
        phoneNumberId: evt.phoneNumberId,
        wabaId: evt.wabaId,
        phase: evt.phase,
        chunkOrder: evt.chunkOrder,
        progress: evt.progress,
        threadCount: evt.threadCount,
        messageCount: evt.messageCount,
        hasErrors: evt.hasErrors,
        receivedAt: Date.now(),
      },
      { merge: true }
    );
}

export type AutoSendClaimResult = { allowed: true } | { allowed: false; reason: "HUMANO_ATIVO" };

/**
 * Checagem TARDIA (imediatamente antes de qualquer envio automático real
 * — nunca só no início do processamento, requisito explícito desta
 * rodada): releitura do estado da conversa DENTRO de uma transação,
 * exatamente antes de `sendMetaMessage`. Reduz a janela de corrida entre
 * "IA decidiu responder" e "o envio de fato sai", mas não a elimina por
 * completo — ver limite documentado em meta_webhook.ts (o envio em si é
 * uma chamada HTTP externa à Meta, fora do alcance de qualquer transação
 * Firestore; se o echo humano for persistido DEPOIS desta checagem e
 * ANTES do envio completar, a corrida ainda pode se concretizar).
 */
export async function claimAutoSendIfIaMode(phoneNumberId: string, from: string): Promise<AutoSendClaimResult> {
  const db = admin.firestore();
  const ref = db.collection(HOMOLOG_CONVERSAS_COL).doc(conversaDocId(phoneNumberId, from));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const state = snap.exists ? (snap.data() as HomologConversaState) : null;
    if (state?.modoAtendimento === "humano") {
      return { allowed: false, reason: "HUMANO_ATIVO" } as const;
    }
    tx.set(ref, { lastAutoSendClaimedAt: Date.now() }, { merge: true });
    return { allowed: true } as const;
  });
}

// ── Política de sessão (contexto ativo do GPT, nunca o histórico persistido) ──

/**
 * Rodada "corrigir contexto temporal + persistir respostas da IA"
 * (2026-12-03) — achado real do primeiro teste do Piloto 4: um número de
 * teste reutilizado em várias rodadas ao longo de semanas tinha mensagens
 * de OUTUBRO sobre um produto diferente ("placa na parede") ainda dentro
 * da janela das `historyLimit` (10) mensagens mais recentes — o GPT tratou
 * a pergunta genérica de hoje como continuação daquela conversa antiga.
 *
 * 24h de inatividade (sugestão do pedido, adotada) — nunca configurável
 * em runtime, só esta constante, mesmo padrão de "uma linha, nunca troca
 * dinâmica" já usado para o piloto de orçamento ativo (meta_webhook.ts).
 */
export const SESSION_INACTIVITY_MS = 24 * 60 * 60 * 1000;

/**
 * Pura, testável sem Firestore. Decide se duas mensagens CONSECUTIVAS
 * (por `createdAt` — o relógio do PRÓPRIO servidor no momento em que
 * persistimos, nunca `timestampMs`, que vem do payload da Meta e reflete
 * o relógio do remetente) ainda pertencem à mesma sessão ativa.
 */
export function isSameActiveSession(previousCreatedAtMs: number, nextCreatedAtMs: number, inactivityThresholdMs: number = SESSION_INACTIVITY_MS): boolean {
  return nextCreatedAtMs - previousCreatedAtMs <= inactivityThresholdMs;
}

/**
 * Pura, testável sem Firestore — NUNCA apaga nada do Firestore, só decide
 * o que entra no CONTEXTO ATIVO que vai para o GPT. Histórico completo
 * continua em `valeria_meta_homolog_conversas/.../mensagens` para sempre
 * (preservação explícita, ver pedido desta rodada).
 *
 * Recebe a lista já em ordem cronológica (mesmo contrato de
 * `getRecentHomologMessages`) e anda de trás para frente (da mensagem
 * mais recente — sempre a que está sendo processada agora, já persistida
 * antes desta chamada — para a mais antiga), cortando no primeiro
 * intervalo entre `createdAt` consecutivos que exceda o limiar. Nunca
 * depende só de contagem fixa: uma conversa recente e contínua mantém
 * todas as `historyLimit` mensagens; uma conversa com um gap grande
 * (retomada depois de vários dias, ou histórico antigo de outro produto)
 * é cortada exatamente no gap, isolando a sessão atual de qualquer
 * sessão anterior — mesmo que ambas sejam sobre o MESMO número de
 * telefone.
 */
export function trimToActiveSession<T extends { createdAt: number }>(messagesChronological: T[], inactivityThresholdMs: number = SESSION_INACTIVITY_MS): T[] {
  if (messagesChronological.length === 0) return messagesChronological;
  let cutIndex = 0;
  for (let i = messagesChronological.length - 1; i > 0; i--) {
    const prev = messagesChronological[i - 1];
    const cur = messagesChronological[i];
    if (!isSameActiveSession(prev.createdAt, cur.createdAt, inactivityThresholdMs)) {
      cutIndex = i;
      break;
    }
  }
  return messagesChronological.slice(cutIndex);
}
