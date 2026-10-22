/**
 * meta_brain_execution_context.ts — Fase 3.5G (2026-10-21).
 *
 * ACHADO DE SEGURANÇA (Fase 3.5F, teste real com gpt-5-mini): o modelo
 * INVENTOU `conversationId: "1"` e `organizationId: "vr_marcas"` nos
 * argumentos de `atualizar_qualificacao` — nada no sistema injetava esses
 * valores, então o LLM teve que preenchê-los sozinho para satisfazer o
 * schema. O estado sombra foi gravado sob a conversa fabricada, nunca a
 * conversa real do turno.
 *
 * CAUSA RAIZ: `conversationId`/`organizationId`/`channelPhone` eram
 * campos do schema que o PRÓPRIO MODELO preenchia — não existia, em
 * lugar nenhum do codebase do canal Meta, um conceito de "identidade
 * confiável da conversa" resolvido pelo backend e injetado na execução da
 * ferramenta. `conversationId` tinha uma fórmula determinística
 * (`phoneNumberId__from`, já usada por `meta_conversation_adapter.ts` e
 * duplicada em `meta_brain_llm.ts`/`meta_brain_shadow_runner.ts`), mas
 * nunca era propagada até a fronteira do executor de ferramentas — o
 * valor que efetivamente chegava a `executeAtualizarQualificacao` era
 * sempre o argumento cru do modelo. `organizationId` não tinha sequer uma
 * fórmula: não existe, hoje, nenhum conceito de tenant/organização para o
 * canal Meta (diferente do canal Chatvolt, que já resolve isso via
 * `VALERIA_ORGANIZATION_ID`, functions/src/chatvolt_provider.ts).
 *
 * CORREÇÃO: este módulo é a ÚNICA fonte de verdade da identidade de
 * execução de uma ferramenta — nunca o modelo, nunca um argumento de tool
 * call. `executeTool`/`executeToolInShadowMode` (meta_brain_tools.ts/
 * meta_brain_shadow_tools.ts) agora recebem um `TrustedExecutionContext`
 * como parâmetro SEPARADO, nunca misturado aos argumentos validados do
 * modelo — e os schemas JSON expostos ao LLM não têm mais
 * `conversationId`/`organizationId`/`channelPhone` como campos
 * preenchíveis (removidos de `AtualizarQualificacaoInput`/
 * `TransferirParaHumanoInput`/`BuscarContextoInput`, e adicionados à
 * blocklist `FORBIDDEN_ALWAYS` — se o modelo tentar mandá-los mesmo
 * assim, a chamada é REJEITADA, nunca silenciosamente ignorada).
 */
/**
 * Mesma organização real (VR Marcas) já autorizada em
 * `erp_vr/valeria_authorized_agents` e usada pelo canal Chatvolt
 * (`functions/src/chatvolt_provider.ts::VALERIA_ORGANIZATION_ID`) — nunca
 * um valor novo/inventado. Reaproveitado aqui porque é a MESMA empresa
 * real, nunca uma migração de dados: só o canal Meta passa a também
 * conhecer esse id, server-side, nunca aceito como argumento do modelo.
 *
 * LIMITAÇÃO DOCUMENTADA (seção 4 do pedido — multiempresa): esta é uma
 * constante única porque o canal Meta hoje atende só a VR Marcas — não
 * existe, ainda, nenhum mecanismo de resolver "qual organização este
 * phoneNumberId pertence" a partir de múltiplas organizações possíveis
 * (o que `meta_config.ts::authorizedPhoneNumberIds` já faz é autorizar
 * QUAIS números são aceitos, nunca a QUAL organização cada um pertence —
 * hoje é sempre a mesma, porque só há uma). Se o canal Meta algum dia
 * atender mais de uma organização, `resolveOrganizationIdForPhoneNumber`
 * abaixo é o ÚNICO ponto que precisaria mudar (hoje devolve sempre a
 * mesma constante) — nunca o modelo, nunca um argumento de tool call.
 */
export const VALERIA_META_ORGANIZATION_ID = "cmmmk6oqi02hmlcxugbddv62q";

/**
 * Identidade de execução RESOLVIDA PELO BACKEND — nunca por argumento de
 * tool-call do modelo. Única forma de uma ferramenta saber "qual
 * conversa", "qual organização", "qual cliente" — o modelo só fornece
 * dados COMERCIAIS a interpretar (categoria, medidas, sinais), nunca
 * identificadores de segurança (seção 1 do pedido).
 */
export interface TrustedExecutionContext {
  /** SEMPRE `${phoneNumberId}__${from}` — nunca um valor livre. */
  conversationId: string;
  /** SEMPRE resolvido pelo backend (hoje, a constante única da VR Marcas) — nunca fornecido pelo modelo. */
  organizationId: string;
  phoneNumberId: string;
  /** Telefone do cliente (E.164 sem "+") — substitui o antigo campo `channelPhone` que o modelo preenchia; agora sempre o valor real do evento recebido. */
  from: string;
  /**
   * Fase 3.6G.1 — nome de exibição do perfil do WhatsApp
   * (`MetaInboundMessage.profileName`), quando o evento o carregava.
   * Opcional de propósito: contextos construídos antes desta fase (e a
   * maioria dos testes) nunca o definem — `undefined`/`null` é tratado
   * sempre como "sem nome de exibição disponível", nunca um erro. SEMPRE
   * resolvido pelo backend a partir do payload real da Meta — nunca
   * fornecido pelo modelo (mesma regra de ouro de todo este arquivo).
   */
  profileName?: string | null;
  /**
   * Fase 3.7D — seção 4 do pedido: "sequência de processamento não é
   * necessariamente a mesma coisa que ordem da intenção do cliente".
   * Este campo é a ÚNICA fonte de ordenação aceita para decidir se um
   * patch de briefing técnico pode sobrescrever outro: um contador
   * monotônico por conversa, atribuído no RECEBIMENTO do evento pelo
   * webhook (nunca o `timestampMs` do payload do cliente, nunca o
   * horário em que o processamento termina). Opcional de propósito —
   * `undefined`/`null` preserva EXATAMENTE o comportamento anterior a
   * esta fase (merge simples, sem ordenação) em todo chamador que não o
   * define, incluindo o webhook publicado (`meta_webhook.ts`, que usa
   * `NoOpBrain` e nunca chega a construir este campo de qualquer forma).
   * Ver `technical_briefing_store.ts::allocateBriefingEventSeq`/
   * `applyTechnicalBriefingPatchOrdered` e
   * `meta_brain_tools.ts::executeAtualizarQualificacao`.
   */
  briefingEventSeq?: number | null;
  /**
   * Fase 3.7F — texto CRU da mensagem do cliente que originou este turno,
   * SEMPRE resolvido pelo backend a partir do payload real do evento
   * (`evt.message.text`, nunca reinterpretado/resumido pelo LLM). Único
   * consumidor: `confirmed_field_guard.ts`, que decide se uma tentativa
   * de SOBRESCREVER um campo técnico já confirmado (dimensões, espessura,
   * material, tampa, modelo/SKU) tem evidência textual nesta mensagem —
   * nunca usado para extrair dados comerciais diretamente (isso continua
   * sendo feito só pelas ferramentas/LLM). Opcional de propósito —
   * `undefined`/`null` é tratado como "sem evidência disponível", nunca
   * como "evidência presumida" (fail-closed: protege o campo confirmado).
   */
  currentMessageText?: string | null;
  /**
   * Fase 3.7H, seção 2 — identificador único deste TURNO (nunca da
   * mensagem, nunca do evento inbound), gerado UMA vez por
   * `meta_brain_llm.ts::runTurn` e repassado tanto para o
   * `OutboundReplyRequest` (mensagem persistida) quanto para qualquer
   * registro de observabilidade deste turno (`valeria_briefing_patch_log`)
   * — é o que permite ligar "esta resposta da Valéria" às ferramentas que
   * a geraram, sem depender de proximidade de horário. Opcional de
   * propósito — `undefined`/`null` em qualquer contexto construído antes
   * desta fase ou fora do fluxo real do turno.
   */
  executionId?: string | null;
}

/** Mesma fórmula de `meta_conversation_adapter.ts::conversaDocId` — nunca duplicar a lógica, só reexportar o formato por um nome mais explícito neste módulo de segurança. */
export function conversationIdFor(phoneNumberId: string, from: string): string {
  return `${phoneNumberId}__${from}`;
}

/**
 * Resolve a organização de um `phoneNumberId` — hoje sempre a constante
 * única (ver nota de limitação acima). Assíncrona de propósito: um futuro
 * cenário multiempresa precisaria de uma consulta real (Firestore), e
 * mudar a assinatura depois quebraria todo chamador — melhor já começar
 * assíncrona, mesmo sem I/O real ainda.
 */
export async function resolveOrganizationIdForPhoneNumber(_phoneNumberId: string): Promise<string> {
  void _phoneNumberId;
  return VALERIA_META_ORGANIZATION_ID;
}

export type TrustedContextFailureReason = "MISSING_FIELD" | "INCONSISTENT_CONVERSATION_ID";

/**
 * Fail-closed (seção 3 do pedido: "o sistema deve falhar de maneira
 * segura caso não consiga determinar a identidade"): nunca lança — devolve
 * um motivo explícito para o chamador decidir como bloquear.
 */
export function validateTrustedExecutionContext(context: TrustedExecutionContext | null | undefined): { ok: true } | { ok: false; reason: TrustedContextFailureReason; message: string } {
  if (!context || !context.conversationId || !context.organizationId || !context.phoneNumberId || !context.from) {
    return { ok: false, reason: "MISSING_FIELD", message: "Contexto de execução confiável ausente ou incompleto — nunca prossegue sem identidade resolvida." };
  }
  if (context.conversationId !== conversationIdFor(context.phoneNumberId, context.from)) {
    return { ok: false, reason: "INCONSISTENT_CONVERSATION_ID", message: `conversationId "${context.conversationId}" não corresponde a phoneNumberId/from (esperado "${conversationIdFor(context.phoneNumberId, context.from)}") — nunca aceito como inconsistência silenciosa.` };
  }
  return { ok: true };
}

/** Monta o contexto confiável a partir do evento recebido — único ponto de construção no caminho REAL (meta_brain_llm.ts). */
export async function buildTrustedExecutionContext(phoneNumberId: string, from: string, profileName: string | null = null): Promise<TrustedExecutionContext> {
  const organizationId = await resolveOrganizationIdForPhoneNumber(phoneNumberId);
  return { conversationId: conversationIdFor(phoneNumberId, from), organizationId, phoneNumberId, from, profileName };
}

/**
 * Constrói um contexto confiável para o MODO SOMBRA — mesma fórmula,
 * nunca gerada pelo LLM, mas usando identificadores SINTÉTICOS explícitos
 * do cenário de teste (seção 4 do pedido: "no modo sombra, utilize
 * identificadores sintéticos explícitos, associados ao cenário de teste,
 * mas nunca gerados pelo LLM"). Idêntica à função real — existe como nome
 * próprio só para deixar explícito, no call site, que esta é a variante
 * usada por harnesses de teste/sombra.
 */
export async function buildSyntheticTrustedExecutionContext(phoneNumberId: string, from: string, profileName: string | null = null): Promise<TrustedExecutionContext> {
  return buildTrustedExecutionContext(phoneNumberId, from, profileName);
}
