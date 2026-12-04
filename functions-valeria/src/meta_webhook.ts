/**
 * meta_webhook.ts — Fase 2 (2026-10-21): endpoint que recebe os eventos
 * oficiais da WhatsApp Cloud API (Meta). Independente do Chatvolt — nenhum
 * import de `chatvolt_provider.ts`/`chatvolt_send_adapter.ts`/
 * `chatvolt_attachment_send.ts` (provado estaticamente em
 * `meta_static_safety.test.ts`).
 *
 * GET  → handshake de verificação de assinatura do webhook (challenge).
 * POST → eventos reais (mensagens/status). Autenticado SÓ pela assinatura
 *        criptográfica `X-Hub-Signature-256` (nunca pelo verify token, que
 *        só serve para o GET — requisito explícito da Fase 2, seção 5).
 *
 * Kill switch em duas camadas, checadas ANTES de qualquer processamento
 * de negócio:
 *  1. `isMetaChannelActive()` — se "disabled" (padrão), responde 200 e
 *     para, sem sequer tentar interpretar o corpo.
 *  2. Por evento: `metaEligibilityForEvent()` — phone_number_id/remetente
 *     fora da allowlist de homologação é persistido só para diagnóstico,
 *     nunca processado.
 *
 * Em nenhum caminho desta fase o webhook chama `meta_message_sender.ts`
 * automaticamente fora de `autoSendEnabled===true` E com o `NoOpBrain`
 * (que nunca pede um envio) — ver seção 11/12 do pedido da Fase 2.
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import type { Response as FnResponse } from "express";
// `functions.https.Request` (não o `Request` puro do express) é o tipo que
// o Firebase Functions Gen 1 realmente injeta — é o único que declara
// `rawBody: Buffer`, essencial para a verificação de assinatura HMAC.
type FnRequest = functions.https.Request;

// Fase 2B/2C — achado real em produção (homologação): no codebase completo
// `functions-valeria`, `admin.initializeApp()` roda como efeito colateral de
// importar `valeria.ts`/`catalog_tools.ts` (padrão `if (!admin.apps.length)
// admin.initializeApp();`). O pacote ISOLADO `functions-meta-homolog`
// (gerado por scripts/prepare_meta_homolog_deploy_package.js) só contém os
// módulos meta_*.ts e nunca importa esses dois arquivos — sem esta linha,
// toda chamada a `admin.firestore()` falhava com "The default Firebase app
// does not exist", capturada pelo fail-closed de `meta_config.ts` (o canal
// ficava sempre silenciosamente "disabled", nunca processando nada de
// verdade, mas também nunca quebrando nem gravando dado errado — o
// fail-closed funcionou como desenhado, só não havia init nenhum para
// funcionar de verdade). Mesmo padrão exato de `valeria.ts`/`catalog_tools.ts`,
// replicado aqui porque este é o entrypoint real do pacote isolado.
if (!admin.apps.length) admin.initializeApp();

import { verifyMetaSignature, verifySubscriptionChallenge } from "./meta_signature";
import { parseMetaWebhookPayload } from "./meta_event_parser";
import { isMetaChannelActive, isMetaAutoSendEnabled, metaEligibilityForEvent } from "./meta_config";
import { reserveInboundEvent, releaseInboundEventReservation } from "./meta_idempotency";
import {
  persistInboundHomolog,
  persistStatusHomolog,
  persistRejectedUnauthorized,
  getHomologConversaState,
  persistHumanEchoHomolog,
  persistAppStateSyncEvent,
  persistHistorySyncEvent,
  claimAutoSendIfIaMode,
  claimHandoffConfirmationSend,
  persistOutboundHomolog,
} from "./meta_conversation_adapter";
import { sendMetaMessage } from "./meta_message_sender";
import type { MetaCanonicalEvent, MetaInboundMessage, MetaStatusEvent } from "./meta_types";
import { paraE164BR } from "./telefone";
import { intakeInboundImage, persistImageIntakeRecord } from "./meta_image_intake";
import { buildTrustedExecutionContext } from "./meta_brain_execution_context";
import { mirrorInboundToPanel, mirrorOutboundToPanel, resolveAtendimentoIdForHandoff, syncAtendimentoProjection } from "./meta_identity_bridge";
import * as crypto from "crypto";
// Rodada "conexão final do GPT-5-mini ao webhook" (2026-10-28) — ver
// meta_brain_wiring.ts para as 4 camadas obrigatórias que decidem se
// `resolveBrainForEvent` devolve um `ValeriaLlmBrain` real ou (padrão,
// hoje sempre) `NoOpBrain`. Este arquivo nunca decide isso por conta
// própria — só chama o resolvedor a cada evento elegível.
import { resolveBrainForEvent } from "./meta_brain_wiring";
import { ValeriaLlmBrain } from "./meta_brain_llm";
import { persistTurnTraceHomolog, sanitizeTurnTrace } from "./meta_brain_turn_trace_store";
import { newCostGuardSessionState, type CostGuardSessionState } from "./meta_brain_cost_guard";
// Rodada "piloto real restrito" (2026-10-28) — teto PERSISTENTE
// (Firestore, nunca a `brainCostGuardSession` abaixo, que é só memória
// de processo e não sobrevive a cold start/múltiplas instâncias) do
// piloto supervisionado com GPT-5-mini real. Ver meta_pilot_budget_guard.ts.
import { reservePilotBudgetForMessage, reconcilePilotBudgetAfterCall, PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG } from "./meta_pilot_budget_guard";
// Rodada "retomada urgente para teste comercial" (2026-12-03) — o
// piloto 3 (1/1) esgotou sua cota em 28/10, sem nenhuma chamada paga
// desde então. O caminho real do webhook passa a usar explicitamente o
// piloto 4 (PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG, documento
// valeria_meta_pilot_budget/pilot_4_retomada_dezembro_2026-12-03, até
// 10 mensagens/US$0,50 no total) — cota nova e isolada, nenhum piloto
// anterior resetado. Nunca uma troca automática/dinâmica entre
// pilotos — só esta constante, editada explicitamente aqui, de
// propósito (requisito: "não crie um mecanismo genérico complexo de
// alternância"). Trocar de piloto no futuro volta a ser uma edição de
// UMA linha aqui, nunca uma decisão em runtime.
const ACTIVE_PILOT_BUDGET_CONFIG = PILOT_4_RETOMADA_DEZEMBRO_BUDGET_CONFIG;
import { OPENAI_API_KEY_SECRET_NAME } from "./local_shadow_harness";
// Rodada "ajustes finais" (2026-10-28) — o secret da ponte Central→ERP
// agora vem de Secret Manager (nunca mais do Firestore da própria
// Central) — ver erp_bridge_client.ts. Precisa estar vinculado a ESTA
// Function para existir em process.env no momento em que
// resolveBrainForEvent/executeTool chamarem a ponte.
import { ERP_BRIDGE_SECRET_NAME } from "./erp_bridge_client";
import { resolveRuntimeEnvironment } from "./environment_guard";

// ACHADO (rodada "preparação final para publicação", 2026-10-28): a
// Function hoje publicada em erp-vrmarcas-homolog (deploy de 2026-10-21,
// Fase 2/NoOpBrain) nunca precisou da credencial da OpenAI — confirmado
// por `gcloud functions describe`: `secretEnvironmentVariables` só tinha
// META_APP_SECRET/META_WEBHOOK_VERIFY_TOKEN/META_ACCESS_TOKEN. Sem este
// nome na lista, um redeploy do código local de hoje teria
// `process.env[OPENAI_API_KEY_ENV_VAR]` SEMPRE undefined em runtime —
// camada 4 do gate (meta_brain_wiring.ts) ficaria permanentemente
// bloqueada mesmo com a credencial existindo no Secret Manager do
// projeto (confirmado existente em erp-vrmarcas-homolog, nunca lido aqui
// nem seu valor exposto). Preparado agora para o próximo deploy — nunca
// aplicado sozinho a nada em produção (`secrets` só declara o BINDING;
// o valor em si continua exclusivamente no Secret Manager).
const SECRET_NAMES = ["META_APP_SECRET", "META_WEBHOOK_VERIFY_TOKEN", "META_ACCESS_TOKEN", OPENAI_API_KEY_SECRET_NAME, ERP_BRIDGE_SECRET_NAME];

// Rodada "visão — timeout para imagens" (2026-10-28) — o orçamento de
// tempo do turno (`PILOT_SAFE_MAX_WALL_CLOCK_MS`, meta_brain_wiring.ts)
// nunca muda aqui (requisito explícito: preservar os limites internos
// do cérebro). O que muda é só o teto da própria Cloud Function — com
// intake de imagem (download + armazenamento, ambos com timeout próprio,
// ver meta_image_intake.ts/meta_media_client.ts) somado ao orçamento do
// cérebro, o padrão de 60s do Gen 1 passa a correr risco real de ser
// insuficiente (ver auditoria do commit cede01c). Resolvido SÓ para
// homologação — nunca produção, que seguiria com o padrão de sempre
// mesmo que este código seja um dia deployado lá sem decisão explícita
// nova. `resolveRuntimeEnvironment()` aqui é avaliado no momento em que
// o Firebase CLI materializa as opções da Function durante o deploy
// (mesmo ambiente/projeto-alvo que decide `secrets`/`memory` hoje) —
// nunca em runtime dinâmico, nunca em cache.
const FUNCTION_TIMEOUT_SECONDS = resolveRuntimeEnvironment() === "homologacao" ? 120 : undefined;

const RUN_OPTS = functions.runWith({
  secrets: SECRET_NAMES,
  ...(FUNCTION_TIMEOUT_SECONDS !== undefined ? { timeoutSeconds: FUNCTION_TIMEOUT_SECONDS } : {}),
});

// Compartilhado entre eventos da MESMA instância quente desta Function —
// permite que o teto de custo "por sessão" do cost guard acumule de
// verdade entre turnos (nunca reinicia a cada mensagem). Nunca persistido
// entre instâncias/deploys — um cold start zera o acumulado, o que é
// aceitável: os tetos POR EXECUÇÃO (meta_brain_cost_guard.ts) continuam
// valendo independentemente disto.
const brainCostGuardSession: CostGuardSessionState = newCostGuardSessionState();

function isInbound(evt: MetaCanonicalEvent): evt is MetaInboundMessage {
  return evt.kind === "inbound_message";
}
function isStatus(evt: MetaCanonicalEvent): evt is MetaStatusEvent {
  return evt.kind === "status";
}

/** Exportado separadamente do `onRequest` wrapper para ser testável sem depender de mock de `firebase-functions` (mesmo princípio dos testes de auth.ts/valeria.ts: testar a lógica, não o wrapper do SDK). */
export async function handleMetaWebhookGet(req: FnRequest, res: FnResponse): Promise<void> {
  const mode = req.query["hub.mode"] as string | undefined;
  const token = req.query["hub.verify_token"] as string | undefined;
  const challenge = req.query["hub.challenge"] as string | undefined;

  const expectedToken = process.env.META_WEBHOOK_VERIFY_TOKEN ?? "";
  const valid = verifySubscriptionChallenge(mode, token, expectedToken);

  if (!valid) {
    console.warn("[meta_webhook] GET challenge rejeitado (mode/verify_token inválidos)");
    res.status(403).send("Forbidden");
    return;
  }
  res.status(200).send(challenge ?? "");
}

/** Processa um único evento já reservado na idempotência — nunca lança; qualquer erro interno é capturado e logado sem conteúdo sensível. */
async function processEvent(evt: MetaCanonicalEvent): Promise<void> {
  if (evt.kind === "unsupported") {
    console.warn("[meta_webhook] evento não suportado:", evt.reason);
    return;
  }

  if (isStatus(evt)) {
    await persistStatusHomolog(evt);
    return;
  }

  // Coexistence — mensagem enviada pelo próprio vendedor no app WhatsApp
  // Business. Reusa a MESMA checagem de elegibilidade (business
  // phone_number_id + contraparte autorizados) que filtra mensagens de
  // cliente — nunca um segundo mecanismo de allowlist — aplicada aqui com
  // `evt.to` (o cliente da conversa) no lugar do remetente, já que o
  // "remetente" de um echo é sempre o próprio número de negócio. Nunca
  // chega ao "cérebro" — só registra a intervenção humana e bloqueia
  // resposta automática concorrente (reusa modoAtendimento).
  if (evt.kind === "human_echo") {
    const elig = await metaEligibilityForEvent(evt.phoneNumberId, evt.to);
    if (!elig.eligible) {
      await persistRejectedUnauthorized(elig.reason, evt.raw);
      return;
    }
    await persistHumanEchoHomolog(evt);
    try {
      const echoContext = await buildTrustedExecutionContext(evt.phoneNumberId, evt.to, null);
      await mirrorOutboundToPanel(echoContext, { externalMessageId: evt.externalMessageId, idempotencyKey: evt.externalMessageId, text: evt.text ?? "", origem: "humano" });
      const echoIdentity = await resolveAtendimentoIdForHandoff(echoContext);
      if (echoIdentity.ok) {
        await syncAtendimentoProjection(echoIdentity.atendimentoId, { modoAtendimento: "humano", requiresHuman: true });
      }
    } catch (e) {
      console.error("[meta_webhook] falha ao espelhar echo humano para o painel (atendimento real segue intacto):", (e as Error).message);
    }
    return;
  }

  // Coexistence — sincronização de estado do app/contatos. Nunca mensagem
  // nova, nunca alimenta IA, nunca cria/atualiza conversa real.
  if (evt.kind === "app_state_sync") {
    await persistAppStateSyncEvent(evt);
    return;
  }

  // Coexistence — sincronização de histórico (one-time). Tratamento
  // mínimo deliberado — ver meta_conversation_adapter.ts::persistHistorySyncEvent.
  if (evt.kind === "history_sync") {
    await persistHistorySyncEvent(evt);
    return;
  }

  if (isInbound(evt)) {
    const elig = await metaEligibilityForEvent(evt.phoneNumberId, evt.from);
    if (!elig.eligible) {
      await persistRejectedUnauthorized(elig.reason, evt.raw);
      return;
    }

    await persistInboundHomolog(evt);

    // Rodada "visão e briefing comercial" (2026-10-28) — intake de
    // imagem ANTES de qualquer decisão de cérebro/orçamento: nunca
    // consome cota do piloto por si só (só baixa/valida/armazena),
    // nunca chama a OpenAI. Falha aqui NUNCA derruba o webhook — sem
    // imagem utilizável, o atendimento segue normalmente só com texto/
    // legenda (describeInboundForLlm, meta_brain_llm.ts).
    const accessToken = process.env.META_ACCESS_TOKEN ?? "";
    let imageForAnalysis: { dataUrl: string; mimeType: string } | null = null;
    if (evt.type === "image" && evt.mediaRef) {
      const intake = await intakeInboundImage(evt.phoneNumberId, evt.externalMessageId, evt.mediaRef, accessToken);
      await persistImageIntakeRecord({
        externalMessageId: evt.externalMessageId,
        conversationId: `${evt.phoneNumberId}__${evt.from}`,
        phoneNumberId: evt.phoneNumberId,
        from: evt.from,
        mediaId: evt.mediaRef.mediaId,
        caption: evt.mediaRef.caption,
        result: intake,
      });
      if (intake.status !== "stored") {
        console.warn(`[meta_webhook] intake de imagem não concluído (motivo=${intake.status}/${intake.errorCode}) — atendimento segue só com texto/legenda.`);
      } else if (intake.dataUrl && intake.mimeType) {
        imageForAnalysis = { dataUrl: intake.dataUrl, mimeType: intake.mimeType };
      }
    }

    const conversaState = await getHomologConversaState(evt.phoneNumberId, evt.from);

    // Rodada "integração do WhatsApp Meta com o painel do ERP" (2026-12-04)
    // — espelha esta mensagem e o estado real (JÁ incluindo a reabertura
    // aplicada por `persistInboundHomolog` acima) para a projeção que o
    // painel exibe. Best-effort (nunca lança, nunca influencia a decisão
    // comercial abaixo) — ver `mirrorInboundToPanel`.
    const panelMirrorContext = await buildTrustedExecutionContext(evt.phoneNumberId, evt.from, evt.profileName);
    await mirrorInboundToPanel(
      panelMirrorContext,
      { externalMessageId: evt.externalMessageId, text: evt.text ?? null, attachments: [], timestampMs: evt.timestampMs },
      { modoAtendimento: conversaState?.modoAtendimento ?? "ia", resolvido: conversaState?.resolvido ?? false }
    );

    if (conversaState?.modoAtendimento === "humano") {
      // Requisito explícito: nunca responder automaticamente com humano atendendo.
      return;
    }

    const autoSend = await isMetaAutoSendEnabled();
    if (!autoSend) return; // desligado por padrão — não chama nem o "cérebro"

    const { brain, authorization } = await resolveBrainForEvent(evt.from, brainCostGuardSession);
    if (authorization !== "AUTHORIZED") {
      // Nenhuma das 4 camadas obrigatórias (meta_brain_wiring.ts) foi
      // satisfeita — `brain` aqui é sempre `NoOpBrain`, mesmo
      // comportamento de sempre. Logado só o motivo (nunca a credencial
      // nem o texto da mensagem).
      console.warn(`[meta_webhook] cérebro real não autorizado para este evento (motivo=${authorization}) — usando NoOpBrain.`);
    } else {
      // Rodada "piloto real restrito" (2026-10-28) — só reserva
      // orçamento/cota quando uma chamada REAL está de fato prestes a
      // acontecer (nunca para NoOpBrain). Reserva ANTES de qualquer
      // chamada paga — se não couber, bloqueia aqui, nunca chega a
      // `brain.handleInboundEvent` (que faria a chamada real à OpenAI).
      const pilotBudget = await reservePilotBudgetForMessage(evt.dedupeKey, evt.from, ACTIVE_PILOT_BUDGET_CONFIG);
      if (!pilotBudget.allowed) {
        console.warn(`[meta_webhook] piloto bloqueado pelo orçamento/cota persistente (motivo=${pilotBudget.reason}).`);
        return;
      }
    }

    // Achado real AO VIVO (rodada "piloto real restrito", 2ª mensagem
    // paga de verdade) — um ÚNICO turno pode fazer MAIS DE UMA chamada
    // real (laço de tool-calling, meta_brain_llm.ts); a reconciliação
    // somava só a ÚLTIMA entrada da telemetria da sessão, subcontando
    // qualquer turno com mais de 1 chamada. Marca o tamanho ANTES da
    // chamada e soma só as entradas adicionadas DURANTE ESTE turno
    // (nunca a sessão inteira, que também acumula turnos anteriores).
    const telemetryLengthBeforeCall = brainCostGuardSession.telemetry.length;

    // FRENTE 1 (rodada "fechamento de confiabilidade", 2026-12-04) —
    // `handleInboundEventWithTrace` sempre existiu (meta_brain_llm.ts),
    // mas nunca era chamado por este webhook (achado real do pedido
    // anterior) — toda observabilidade do turno real era descartada.
    // `instanceof` (nunca um campo opcional na interface `ValeriaBrain`)
    // evita qualquer mudança de contrato para `NoOpBrain`/testes
    // existentes que só conhecem `handleInboundEvent`. O rastro é
    // persistido SÓ DEPOIS de `reply` já estar decidido (ver chamada mais
    // abaixo) — nunca pode, por construção, influenciar a decisão deste
    // turno nem custar uma chamada extra ao provedor.
    const brainInvocation =
      brain instanceof ValeriaLlmBrain
        ? await brain.handleInboundEventWithTrace({
            message: evt,
            conversationState: { modoAtendimento: conversaState?.modoAtendimento ?? "ia", resolvido: conversaState?.resolvido ?? false },
            imageForAnalysis,
          })
        : { reply: await brain.handleInboundEvent({
            message: evt,
            conversationState: { modoAtendimento: conversaState?.modoAtendimento ?? "ia", resolvido: conversaState?.resolvido ?? false },
            imageForAnalysis,
          }), trace: null };
    const reply = brainInvocation.reply;
    if (brainInvocation.trace) {
      await persistTurnTraceHomolog(`${evt.phoneNumberId}__${evt.from}`, sanitizeTurnTrace(brainInvocation.trace));
    }

    if (authorization === "AUTHORIZED") {
      // Reconcilia SÓ depois que a chamada terminou (este ponto só é
      // alcançado se o `await` acima não lançou) — nunca no caminho de
      // exceção: uma falha aqui propaga para o catch de
      // `handleMetaWebhookPost`, que libera só a reserva de EVENTO
      // (meta_idempotency.ts) para permitir retry — nunca esta reserva
      // de orçamento, de propósito (requisito explícito do piloto:
      // resultado incerto fica como se tivesse ocorrido).
      const callsThisTurn = brainCostGuardSession.telemetry.slice(telemetryLengthBeforeCall);
      const actualCostUsd = callsThisTurn.reduce((sum, call) => sum + (call.blocked ? 0 : call.costUsd), 0);
      await reconcilePilotBudgetAfterCall(evt.dedupeKey, actualCostUsd, ACTIVE_PILOT_BUDGET_CONFIG);
    }

    // Rodada "corrigir confirmação ao cliente no handoff humano"
    // (2026-12-04) — ACHADO REAL (5º teste real do Piloto 4): o handoff
    // de material não cadastrado bloqueava a IA corretamente
    // (`modoAtendimento:"humano"`), mas a resposta final do próprio
    // turno era suprimida pela checagem geral de envio automático
    // (`claimAutoSendIfIaMode`, mais abaixo) por já estar em modo humano
    // — o cliente ficava sem NENHUMA confirmação. Independente de
    // `reply` (a confirmação nunca depende do texto que o GPT gerou,
    // nunca uma chamada nova ao provedor): procura, no rastro JÁ
    // capturado deste turno (nenhum canal novo), a chamada de
    // `atualizar_qualificacao` que acionou de fato este handoff
    // (`materialNotFoundHandoffNewlyTriggered===true` — nunca a
    // ramificação idempotente de um handoff já existente) e tenta
    // reivindicar o envio da ÚNICA confirmação agendada para ele.
    const handoffToolCall = brainInvocation.trace?.toolCalls.find(
      (call) =>
        call.toolName === "atualizar_qualificacao" &&
        call.ok &&
        (call.resultData as { materialNotFoundHandoffNewlyTriggered?: boolean } | null)?.materialNotFoundHandoffNewlyTriggered === true
    );
    if (handoffToolCall) {
      const handoffResult = handoffToolCall.resultData as { materialNotFoundHandoffKey?: string | null };
      const handoffKey = handoffResult.materialNotFoundHandoffKey ?? null;
      if (handoffKey) {
        const confirmationClaim = await claimHandoffConfirmationSend(evt.phoneNumberId, evt.from, handoffKey);
        if (!confirmationClaim.allowed) {
          console.warn(`[meta_webhook] confirmação de handoff não enviada (motivo=${confirmationClaim.reason}).`);
        } else {
          const to = paraE164BR(evt.from)?.replace(/^\+/, "") ?? evt.from;
          const confirmationIdempotencyKey = `meta_brain_handoff_confirmation_${crypto.createHash("sha256").update(handoffKey).digest("hex").slice(0, 32)}`;
          const confirmationSendResult = await sendMetaMessage(
            {
              kind: "text",
              phoneNumberId: evt.phoneNumberId,
              to,
              idempotencyKey: confirmationIdempotencyKey,
              text: confirmationClaim.text,
              replyToMessageId: evt.externalMessageId,
            },
            accessToken
          );
          // Mesma disciplina do resto deste arquivo: só persiste como
          // enviada quando a Meta de fato aceitou, com o id REAL dela —
          // se o envio falhar, o handoff já está registrado (ver
          // meta_brain_tools.ts) e a reivindicação já foi consumida
          // (`claimed:true`) — nunca um reenvio automático.
          if (confirmationSendResult.ok && confirmationSendResult.externalMessageId) {
            await persistOutboundHomolog({
              phoneNumberId: evt.phoneNumberId,
              to: evt.from,
              externalMessageId: confirmationSendResult.externalMessageId,
              idempotencyKey: confirmationIdempotencyKey,
              text: confirmationClaim.text,
              origem: "backend",
            });
            await mirrorOutboundToPanel(panelMirrorContext, {
              externalMessageId: confirmationSendResult.externalMessageId,
              idempotencyKey: confirmationIdempotencyKey,
              text: confirmationClaim.text,
              origem: "backend",
            });
          } else {
            console.error(`[meta_webhook] falha ao enviar confirmação de handoff (handoffKey=${handoffKey}) — handoff preservado, sem reenvio automático.`);
          }
        }
      }
    }

    // Rodada "integração do WhatsApp Meta com o painel do ERP" (2026-12-04)
    // — o handoff (acima) pode ter mudado `modoAtendimento` para "humano"
    // na FONTE DE VERDADE real DEPOIS do espelhamento inicial deste
    // turno (que leu o estado PRÉ-turno). Resincroniza a projeção com o
    // estado real agora — best-effort, nunca lança, nunca influencia a
    // decisão de envio abaixo (que sempre relê a fonte de verdade real
    // via `claimAutoSendIfIaMode`/`getHomologConversaState`, nunca esta
    // projeção).
    try {
      const postTurnState = await getHomologConversaState(evt.phoneNumberId, evt.from);
      const handoffIdentity = await resolveAtendimentoIdForHandoff(panelMirrorContext);
      if (handoffIdentity.ok) {
        await syncAtendimentoProjection(handoffIdentity.atendimentoId, {
          modoAtendimento: postTurnState?.modoAtendimento === "humano" ? "humano" : "valeria",
          status: postTurnState?.resolvido ? "resolvido" : "aberto",
          requiresHuman: postTurnState?.modoAtendimento === "humano",
        });
      }
    } catch (e) {
      console.error("[meta_webhook] falha ao ressincronizar a projeção do painel após o handoff (atendimento real segue intacto):", (e as Error).message);
    }

    if (!reply) {
      // Rodada "correção de latência e conclusão do atendimento"
      // (2026-10-28) — achado real: antes desta correção, QUALQUER
      // encerramento sem FINAL_TEXT (MAX_WALL_CLOCK, MAX_TOKENS,
      // MAX_ITERATIONS, TRUNCATED_RESPONSE, EMPTY_RESPONSE,
      // PROVIDER_ERROR, COST_GUARD_BLOCKED) deixava o cliente em
      // silêncio total, mesmo já tendo um atendimento real em
      // andamento (3 chamadas pagas, 3 ferramentas executadas com
      // sucesso) — péssima experiência, e silenciosa demais para um
      // operador perceber sem olhar logs. Só envia esta mensagem de
      // CONTINGÊNCIA quando `authorization==="AUTHORIZED"` (uma
      // tentativa REAL de verdade foi feita) e nunca durante
      // atendimento humano (já checado acima). Nunca para NoOpBrain
      // (authorization!=="AUTHORIZED") nem para o piloto bloqueado por
      // orçamento/cota — nesses casos o silêncio continua sendo o
      // comportamento correto (nada foi genuinamente tentado).
      //
      // Texto FIXO, deliberadamente — isto NUNCA substitui o GPT-5-mini
      // em operação normal (só dispara quando ele JÁ falhou em
      // terminar a tempo/dentro do orçamento): nunca inventa produto,
      // preço, disponibilidade, nem confirma qualquer ação comercial
      // — só reconhece o recebimento, verdadeiro por construção (a
      // mensagem FOI recebida e persistida antes deste ponto).
      //
      // Chave de idempotência PRÓPRIA (nunca a mesma de uma resposta
      // real) — nunca duplica em retry (mesma garantia de
      // meta_idempotency.ts::reserveOutboundSend usada por
      // sendMetaMessage). Destinatário normalizado pelo MESMO
      // `paraE164BR` da resposta real (revisão 11) — nunca um
      // passthrough do "from" cru.
      if (authorization === "AUTHORIZED") {
        // Checagem TARDIA (requisito explícito desta rodada — "verificar
        // novamente o estado da conversa antes do envio", nunca só no
        // início): o `brain.handleInboundEvent` acima pode ter levado
        // segundos; um echo humano pode ter chegado enquanto isso. Releitura
        // transacional imediatamente antes do envio — ver limite real
        // documentado em claimAutoSendIfIaMode (a corrida nunca é 100%
        // eliminável quando o próprio envio é uma chamada HTTP externa).
        const claim = await claimAutoSendIfIaMode(evt.phoneNumberId, evt.from);
        if (!claim.allowed) {
          console.warn(`[meta_webhook] envio de contingência suprimido — humano assumiu durante o processamento (motivo=${claim.reason}).`);
        } else {
          const to = paraE164BR(evt.from)?.replace(/^\+/, "") ?? evt.from;
          const idempotencyKey = `meta_brain_contingency_${crypto.createHash("sha256").update(evt.externalMessageId).digest("hex").slice(0, 32)}`;
          const contingenciaText = "Recebi sua mensagem! Só um instante, já volto com você.";
          const sendResult = await sendMetaMessage(
            {
              kind: "text",
              phoneNumberId: evt.phoneNumberId,
              to,
              idempotencyKey,
              text: contingenciaText,
              replyToMessageId: evt.externalMessageId,
            },
            accessToken
          );
          // Rodada "persistir respostas da IA" (2026-12-03) — só grava como
          // enviada quando a Meta de fato aceitou (ok:true +
          // externalMessageId real dela, nunca um id inventado aqui) —
          // nunca para "rejected"/"rate_limited"/"timeout"/etc. (ver
          // sendMetaMessage/meta_message_sender.ts).
          if (sendResult.ok && sendResult.externalMessageId) {
            // ACHADO REAL (testes desta rodada): `to` acima é o número
            // NORMALIZADO (9º dígito BR, paraE164BR) usado para o envio de
            // verdade — correto para a Graph API, mas DIFERENTE da chave
            // de conversa que `persistInboundHomolog` usa (`evt.from`, cru,
            // como a Meta manda). Persistir com `to` abriria um SEGUNDO
            // documento de conversa, nunca visto por getRecentHomologMessages
            // do atendimento real. Usa sempre `evt.from` aqui — a MESMA
            // chave do lado inbound, nunca o número normalizado.
            await persistOutboundHomolog({
              phoneNumberId: evt.phoneNumberId,
              to: evt.from,
              externalMessageId: sendResult.externalMessageId,
              idempotencyKey,
              text: contingenciaText,
              origem: "ia",
            });
            await mirrorOutboundToPanel(panelMirrorContext, {
              externalMessageId: sendResult.externalMessageId,
              idempotencyKey,
              text: contingenciaText,
              origem: "valeria",
            });
          }
        }
      }
      return; // NoOpBrain, piloto bloqueado pelo orçamento, atendimento humano, ou contingência já enviada/suprimida acima.
    }

    // Mesma checagem tardia (ver comentário acima) antes da resposta real.
    const claimReply = await claimAutoSendIfIaMode(evt.phoneNumberId, evt.from);
    if (!claimReply.allowed) {
      console.warn(`[meta_webhook] envio de resposta real suprimido — humano assumiu durante o processamento (motivo=${claimReply.reason}).`);
      return;
    }

    const replySendResult = await sendMetaMessage(
      {
        kind: "text",
        phoneNumberId: reply.phoneNumberId,
        to: reply.to,
        idempotencyKey: reply.idempotencyKey,
        text: reply.text,
        replyToMessageId: reply.replyToMessageId ?? undefined,
      },
      accessToken
    );
    // Rodada "persistir respostas da IA" (2026-12-03) — mesma disciplina
    // da contingência acima: só grava quando a Meta de fato aceitou,
    // sempre com o id REAL dela — nunca para um envio rejeitado. Isola a
    // resposta real do turno (não a contingência) no histórico
    // persistido, para que o PRÓXIMO turno veja o que a Valéria
    // realmente disse (achado real: antes desta rodada, nenhuma resposta
    // de IA ficava gravada — `persistOutboundHomolog` existia mas nunca
    // era chamada no caminho real).
    if (replySendResult.ok && replySendResult.externalMessageId) {
      // Mesmo achado documentado acima: `reply.to` é o número normalizado
      // usado para o ENVIO real — a chave de CONVERSA (persistência)
      // precisa ser `evt.from`, a mesma que `persistInboundHomolog` usa,
      // nunca o número normalizado (abriria uma conversa duplicada).
      await persistOutboundHomolog({
        phoneNumberId: reply.phoneNumberId,
        to: evt.from,
        externalMessageId: replySendResult.externalMessageId,
        idempotencyKey: reply.idempotencyKey,
        text: reply.text,
        origem: "ia",
      });
      await mirrorOutboundToPanel(panelMirrorContext, {
        externalMessageId: replySendResult.externalMessageId,
        idempotencyKey: reply.idempotencyKey,
        text: reply.text,
        origem: "valeria",
      });
    }
  }
}

export async function handleMetaWebhookPost(req: FnRequest, res: FnResponse): Promise<void> {
  const appSecret = process.env.META_APP_SECRET ?? "";
  const signatureOk = verifyMetaSignature(req.rawBody, req.headers["x-hub-signature-256"], appSecret);
  if (!signatureOk) {
    console.warn("[meta_webhook] assinatura X-Hub-Signature-256 inválida ou ausente — rejeitado");
    res.status(403).send("Forbidden");
    return;
  }

  const channelActive = await isMetaChannelActive();
  if (!channelActive) {
    // Kill switch: responde 200 (não queremos que a Meta fique em retry-storm
    // por causa de um canal que desligamos de propósito) e não processa nada.
    res.status(200).send("EVENT_RECEIVED");
    return;
  }

  let events: MetaCanonicalEvent[];
  try {
    events = parseMetaWebhookPayload(req.body);
  } catch (e) {
    console.error("[meta_webhook] falha inesperada ao normalizar payload:", (e as Error).message);
    res.status(200).send("EVENT_RECEIVED"); // corpo malformado não deve virar retry infinito da Meta
    return;
  }

  let hadPersistenceFailure = false;

  for (const evt of events) {
    if (evt.kind === "unsupported") {
      console.warn("[meta_webhook] evento não suportado:", evt.reason);
      continue;
    }

    const dedupeKey = evt.dedupeKey;
    const reserve = await reserveInboundEvent(dedupeKey, { kind: evt.kind, phoneNumberId: evt.phoneNumberId });
    if (!reserve.reserved) {
      // Duplicado — já processado antes (reenvio da Meta ou dois workers concorrentes). Nunca reprocessa.
      continue;
    }

    try {
      await processEvent(evt);
    } catch (e) {
      // Erro real de I/O (ex.: Firestore indisponível no meio do
      // processamento) — libera a reserva (Fase 2B, achado da auditoria da
      // seção 7: sem isso, o retry que a Meta faz ao receber nosso 500
      // reenviaria o MESMO evento, que seria descartado como "duplicado"
      // sem nunca ter sido processado de verdade — um sucesso enganoso na
      // prática, mesmo respondendo 500 desta vez). Só um evento que
      // termina de processar COM SUCESSO fica permanentemente marcado
      // como dedupe.
      await releaseInboundEventReservation(dedupeKey);
      console.error("[meta_webhook] falha ao processar evento (reserva liberada para retry):", (e as Error).message);
      hadPersistenceFailure = true;
    }
  }

  res.status(hadPersistenceFailure ? 500 : 200).send(hadPersistenceFailure ? "INTERNAL_ERROR" : "EVENT_RECEIVED");
}

export const valeriaMetaWebhook = RUN_OPTS.https.onRequest(async (req, res) => {
  if (req.method === "GET") {
    await handleMetaWebhookGet(req, res);
    return;
  }
  if (req.method === "POST") {
    await handleMetaWebhookPost(req, res);
    return;
  }
  res.status(405).send("Method Not Allowed");
});
