/**
 * cia_local_simulation.ts — Fase 3.7K (2026-10-22).
 *
 * Expõe, como Cloud Functions LOCAIS (nunca o webhook Meta publicado,
 * nunca um terceiro pipeline), o fluxo real já construído
 * (`meta_webhook_local_integration.ts` → `ValeriaLlmBrain` →
 * `executeTool` → `technical_briefing.ts` → projeção em
 * `atendimentos`/`valeria_briefings`) — para que a Central de
 * Inteligência consiga simular uma conversa pela INTERFACE, sem depender
 * do Terminal (seção 3 do pedido).
 *
 * Duas operações:
 *  - `ciaSimularMensagemValeria` — equivalente a "enviar mensagem do
 *    cliente" pelo webhook Meta, mas com entrada local (nunca HTTP real,
 *    nunca a Graph API, nunca OpenAI real — LLM roteirizado sempre).
 *  - `ciaExecutarCasoRegressaoLocal` — roda `regression_case_runner.ts`
 *    (o MESMO módulo que `run_regression_cases_cli.ts` usa) a partir da
 *    Central, sem Terminal.
 *
 * Segurança (seção 4 do pedido, um a um):
 *  - Firebase Auth + perfil Master — `requireMasterCaller`.
 *  - Ambiente verificado — `assertSimulacaoCentralAutorizada` (Fase 3.7M):
 *    autoriza em QUALQUER UMA de duas guardas específicas e restritas —
 *    `assertStrictEmulatorEnvironment` (emulador de desenvolvimento local
 *    de sempre, qualquer projectId `demo-*`) OU `assertHomologInternaAutorizada`
 *    (só o projeto de homologação interna exato, `erp-vrmarcas-cia-interna`,
 *    ou seu gêmeo `demo-` de teste local) — nunca uma exceção genérica
 *    que aceitaria qualquer projeto GCP não-produção.
 *  - Atendimento marcado como teste — `resolveOrCreateIdentity` já grava
 *    `isTeste` a partir do ambiente (nunca aceito do cliente); reconferido
 *    aqui depois de criado.
 *  - Organização confiável do backend — SEMPRE `VALERIA_META_ORGANIZATION_ID`
 *    (a mesma constante do pipeline real), nunca um valor do cliente.
 *  - `atendimentoId` NUNCA aceito do cliente como autoridade — o cliente
 *    só manda um `sessionId` opaco (correlação, não autorização); o
 *    `atendimentoId` real é sempre derivado no servidor
 *    (`atendimentoIdForMeta`) a partir de um `phoneNumberId` FIXO e
 *    exclusivo desta simulação (`LOCAL_SIM_PHONE_NUMBER_ID`, nunca
 *    numérico — nunca pode colidir com um `phone_number_id` real da
 *    Meta, que é sempre numérico).
 *  - Dados sintéticos — mesmo texto/payload size limit abaixo.
 *  - Limite de requisições e tamanho de payload — `enforceRateLimit` +
 *    corte de `texto` em 1000 caracteres.
 *  - Idempotência — `acquireLocalIdem` por `requestId`.
 *  - Registro de auditoria — `writeLocalAudit`.
 */
import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import * as crypto from "crypto";
import { requireMasterCaller, acquireLocalIdem, enforceRateLimit, writeLocalAudit } from "./cia_local_auth";
import { assertSimulacaoCentralAutorizada } from "./environment_guard";
import { assertLlmRealModeAuthorized } from "./cia_llm_real_mode";
import { handleMetaWebhookLocalIntegrationPost, type LocalIntegrationLlmProviderMode } from "./meta_webhook_local_integration";
import { reserveBatchBudget, settleBatchReservation, type BatchReservation } from "./cia_llm_real_mode";
import { CIA_INTERNA_OPENAI_API_KEY_SECRET } from "./cia_llm_real_mode";
import { assertPilotAuthorizationValidAndConsumeSlot } from "./cia_llm_real_mode";
import { MULTI_TURN_TEST_COST_GUARD_LIMITS, newCostGuardSessionState, type CostGuardSessionState } from "./meta_brain_cost_guard";
import { atendimentoIdForMeta, ATENDIMENTOS_COL, MENSAGENS_SUBCOL } from "./meta_identity_bridge";
import { VALERIA_META_ORGANIZATION_ID } from "./meta_brain_execution_context";
import { detectHumanHandoff } from "./handoff_detector";
import { assumirAtendimentoHumano } from "./meta_human_control";
import type { MasterCaller } from "./cia_local_auth";
import {
  executarCasoDeRegressao,
  derivarVerificacaoDeterministicaPadrao,
  type RegressionCase,
  type ClassificacaoCategoria,
} from "./regression_case_runner";

/**
 * Implantação Controlada, Etapa 5B (2026-10-23) — mesmo racional de
 * `functions/src/central_inteligencia.ts::CENTRAL_RUN_OPTS`: só Master
 * usa a Central, manualmente, em homologação — `maxInstances` baixo
 * limita custo/escala de verdade. `ciaSimularMensagemValeria` roda o
 * pipeline completo (identidade → briefing → LLM roteirizado), por isso
 * um timeout maior que o default; `ciaExecutarCasoRegressaoLocal` é
 * puramente determinístico em memória, mantém o default de 60s.
 */
/**
 * Etapa 8I (2026-10-27) — `secrets: [CIA_INTERNA_OPENAI_API_KEY_SECRET]`
 * declara que esta Function PODE acessar o Secret dedicado (nunca o lê
 * incondicionalmente — `.value()` só é chamado dentro do handler, e só
 * quando `modo==="llm_real"`, que hoje é SEMPRE bloqueado por
 * `assertLlmRealModeAuthorized`). `ciaExecutarCasoRegressaoLocal` nunca
 * declara este Secret — é puramente determinístico, nunca chama LLM.
 */
const CENTRAL_SIMULACAO_RUN_OPTS = functions.runWith({ maxInstances: 3, timeoutSeconds: 120, memory: "256MB", secrets: [CIA_INTERNA_OPENAI_API_KEY_SECRET] });
const CENTRAL_REGRESSAO_RUN_OPTS = functions.runWith({ maxInstances: 3, timeoutSeconds: 60, memory: "256MB" });

/** Nunca numérico — um `phone_number_id` real da Meta é SEMPRE uma sequência de dígitos; esta constante nunca pode colidir com uma identidade de cliente real, mesmo que `from` coincida por acaso. */
const LOCAL_SIM_PHONE_NUMBER_ID = "cia_simulacao_local_3_7k";

const MAX_TEXTO_CHARS = 1000;
const MAX_SIMULACOES_POR_MINUTO = 20;
const MAX_EXECUCOES_REGRESSAO_POR_MINUTO = 20;

/**
 * Etapa 8C/8F — teto PADRÃO planejado para a bateria experimental de 5
 * conversas sintéticas (seção 4 do pedido da Etapa 8F); sempre
 * overridable por `data.maxCostUsdPerBatch`, nunca um valor fixo demais
 * para uma bateria futura maior — mas nunca sem teto algum.
 */
const DEFAULT_MAX_COST_USD_PER_BATCH = 0.25;
/** Pior caso de UMA chamada real, reservado antes dela — mesmo teto técnico já usado por `buildLocalIntegrationBrain()` para os modos reais (`MULTI_TURN_TEST_COST_GUARD_LIMITS`), nunca um número novo/arbitrário. */
const WORST_CASE_COST_USD_PER_TURN = MULTI_TURN_TEST_COST_GUARD_LIMITS.maxCostUsdPerExecution;

/**
 * Assinatura interna — nunca um segredo real da Meta, só o plumbing para
 * satisfazer `verifyMetaSignature`, que `handleMetaWebhookLocalIntegrationPost`
 * já exige independentemente de quem o chama. Define o fallback UMA vez,
 * só se nada já estiver configurado no ambiente (nunca sobrescreve um
 * valor real).
 */
const INTERNAL_SIM_SIGNING_SECRET = "cia_local_simulation_internal_fase_3_7k";
if (!process.env.META_APP_SECRET && !process.env.META_LOCAL_INTEGRATION_TEST_SECRET) {
  process.env.META_LOCAL_INTEGRATION_TEST_SECRET = INTERNAL_SIM_SIGNING_SECRET;
}

function signPayload(rawBody: Buffer): string {
  const secret = process.env.META_APP_SECRET || process.env.META_LOCAL_INTEGRATION_TEST_SECRET || INTERNAL_SIM_SIGNING_SECRET;
  return "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

function buildFakeExpressReqRes(payload: Record<string, unknown>): { req: Parameters<typeof handleMetaWebhookLocalIntegrationPost>[0]; res: Parameters<typeof handleMetaWebhookLocalIntegrationPost>[1]; result: { statusCode: number | null; body: unknown } } {
  const rawBody = Buffer.from(JSON.stringify(payload), "utf8");
  const req = { rawBody, body: payload, headers: { "x-hub-signature-256": signPayload(rawBody) } } as unknown as Parameters<typeof handleMetaWebhookLocalIntegrationPost>[0];
  const result: { statusCode: number | null; body: unknown } = { statusCode: null, body: null };
  const res = {
    status(code: number) { result.statusCode = code; return res; },
    send(body: unknown) { result.body = body; return res; },
    json(body: unknown) { result.body = body; return res; },
  } as unknown as Parameters<typeof handleMetaWebhookLocalIntegrationPost>[1];
  return { req, res, result };
}

/**
 * Implantação Controlada, Etapa 5AD (2026-10-23) — handoff humano
 * SIMULADO, EXCLUSIVO desta função (nunca `meta_brain_tools.ts`/
 * `executeTransferirParaHumano`, nunca `commercial_effects_gateway.ts`).
 *
 * Decisão explícita do pedido: "não quero liberar genericamente o
 * gateway de efeitos externos" — por isso esta função NUNCA toca
 * `assertEnvironmentForExternalEffect`/`getQuoteReviewGateway` (que
 * continuam bloqueando "erp-vrmarcas-cia-interna" como "indeterminado",
 * ver auditoria da Etapa 5AC). Em vez disso, reutiliza o MESMO contrato
 * real já usado por um funcionário humano de verdade
 * (`meta_human_control.ts::assumirAtendimentoHumano` — mesmos campos:
 * `modoAtendimento`, `responsavelUid`/`responsavelNome`,
 * `assumedBy`/`assumedAt`, transação real, idempotente) — nunca um
 * modelo paralelo/incompatível. O "funcionário" aqui é o próprio Master
 * autenticado que disparou a simulação — nunca uma identidade sintética
 * inventada, nunca aceito do cliente.
 *
 * Como o resto do pipeline (processEventLocally::computeEffectiveControlMode,
 * ValeriaLlmBrain::authorizeAutomaticSend, authorizeAndFinalizeAutomaticSend)
 * JÁ verifica `modoAtendimento` a cada turno — ver auditoria da Etapa
 * 5AC — gravar esse campo aqui já é suficiente para bloquear a
 * retomada automática em QUALQUER turno seguinte; nenhum gate novo
 * precisou ser criado.
 *
 * Defesa em profundidade própria (nunca confia só na guarda do
 * chamador): reconfirma projeto exato/gêmeo de emulador, `isTeste:true`
 * e que o `atendimentoId` pertence ao namespace exclusivo desta
 * simulação (`LOCAL_SIM_PHONE_NUMBER_ID`, nunca numérico — estrutural,
 * nunca pode ser um destino real de WhatsApp) antes de qualquer escrita
 * de estado.
 */
async function aplicarHandoffHumanoSimuladoSeNecessario(
  atendimentoId: string,
  textoBruto: string,
  caller: MasterCaller
): Promise<{ aplicado: boolean; motivoHandoff: string | null }> {
  const handoff = detectHumanHandoff({ texto: textoBruto });
  if (!handoff.requiresHuman) return { aplicado: false, motivoHandoff: null };

  assertSimulacaoCentralAutorizada("cia_simular_handoff_humano_simulado"); // 1. projeto exato ou gêmeo de emulador — nunca produção.

  if (!atendimentoId.includes(`__${LOCAL_SIM_PHONE_NUMBER_ID}__`)) {
    // Nunca alcançável na prática (este atendimentoId é sempre derivado
    // por esta própria função com o phoneNumberId fixo da simulação),
    // mas fail-closed explícito: nunca aplica o estado de controle
    // humano a um atendimentoId fora do namespace exclusivo da simulação.
    throw new functions.https.HttpsError("failed-precondition", "Handoff humano simulado recusado: atendimentoId fora do namespace exclusivo da simulação local.");
  }

  const atdSnap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  if (!atdSnap.exists || atdSnap.data()?.isTeste !== true) {
    throw new functions.https.HttpsError("failed-precondition", "Handoff humano simulado recusado: atendimento não está marcado isTeste:true.");
  }

  const resultado = await assumirAtendimentoHumano(atendimentoId, caller);
  if (!resultado.ok) {
    console.error(`[cia_local_simulation] handoff humano simulado falhou (${resultado.reason}) para atendimentoId=${atendimentoId}.`);
    return { aplicado: false, motivoHandoff: handoff.humanReason };
  }

  await writeLocalAudit("cia_simular_handoff_humano_simulado", caller.uid, { atendimentoId, motivoHandoff: handoff.humanReason, simulado: true });
  return { aplicado: true, motivoHandoff: handoff.humanReason };
}

/**
 * "Escolher um cenário de teste existente" (seção 5) — a UI monta a
 * sequência de mensagens no CLIENTE (texto puro, nunca lógica de
 * negócio) e envia uma de cada vez por este endpoint; nenhum cenário
 * fica hardcoded no backend — manter o backend genérico evita um
 * segundo lugar com regras de negócio.
 */
export const ciaSimularMensagemValeria = CENTRAL_SIMULACAO_RUN_OPTS.https.onCall(async (data, context) => {
  const caller = await requireMasterCaller(context);
  assertSimulacaoCentralAutorizada("ciaSimularMensagemValeria");

  // Etapa 8B (seção 3 do pedido) — campo opcional "modo", NUNCA capaz de
  // ativar o modo experimental "llm_real" por si só: qualquer valor
  // diferente do padrão "roteirizado" passa por `assertLlmRealModeAuthorized`,
  // que SEMPRE lança nesta etapa (ver cia_llm_real_mode.ts). Isto é
  // ADICIONAL à recusa pré-existente de `VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER=openai_real`
  // abaixo — nenhuma das duas é removida ou enfraquecida pela outra.
  const modoBruto = typeof data?.modo === "string" ? data.modo.trim() : "roteirizado";
  const modo: "roteirizado" | "llm_real" = modoBruto === "llm_real" ? "llm_real" : "roteirizado";
  if (modo === "llm_real") {
    try {
      assertLlmRealModeAuthorized("ciaSimularMensagemValeria");
    } catch (e) {
      throw new functions.https.HttpsError("failed-precondition", (e as Error).message);
    }
  }
  // Etapa 8F (seção 4 do pedido) — teto financeiro agregado por BATERIA,
  // exigido SÓ para "llm_real" (o modo roteirizado nunca custa nada,
  // nenhuma mudança de comportamento para ele). `batchId` é obrigatório
  // (nunca um valor adivinhado/implícito) para que o operador decida
  // explicitamente qual bateria esta chamada pertence — mesmo contador
  // durável da Etapa 8B/8C (`valeria_meta_homolog_batch_cost_guard`),
  // nunca um novo mecanismo.
  const batchId = typeof data?.batchId === "string" ? data.batchId.trim() : "";
  const maxCostUsdPerBatch = typeof data?.maxCostUsdPerBatch === "number" && data.maxCostUsdPerBatch > 0 ? data.maxCostUsdPerBatch : DEFAULT_MAX_COST_USD_PER_BATCH;
  if (modo === "llm_real" && !batchId) {
    throw new functions.https.HttpsError("invalid-argument", "batchId obrigatório quando modo=\"llm_real\" (teto financeiro agregado por bateria, Etapa 8F).");
  }
  // `sessionId` é só um handle de correlação (continuar a MESMA conversa
  // simulada em turnos seguintes) — NUNCA tratado como autoridade de
  // atendimentoId/organizationId; o servidor sempre deriva os dois.
  // Etapa 8X (2026-10-27) — resolvido AQUI, ANTES da checagem de
  // autorização de piloto logo abaixo, porque esta precisa do `sessionId`
  // já validado para vincular/conferir a bateria à conversa.
  const sessionIdBruto = typeof data?.sessionId === "string" ? data.sessionId.trim() : "";
  const sessionId = /^[a-zA-Z0-9_-]{1,80}$/.test(sessionIdBruto) ? sessionIdBruto : crypto.randomUUID();

  // Etapa 8K (seção 2 do pedido) — TERCEIRA camada, independente e adicional
  // às duas acima (ambiente + LLM_REAL_MODE_AUTHORIZED): autorização de
  // piloto por bateria, validada e CONSUMIDA (um slot por conversa) no
  // backend, nunca aceita de nenhum campo do request além do `batchId`
  // (handle opaco já resolvido acima — nunca uma afirmação do cliente de
  // que "esta conversa está autorizada"). `caller.uid` já vem de
  // `requireMasterCaller`, nunca de um campo livre do request — "acesso
  // exclusivo de usuário Master autenticado" já é garantido pelo próprio
  // guard que abre esta Function, reconfirmado aqui apenas como o UID que
  // consome o slot (nunca revalidado a partir de dados do cliente).
  // Etapa 8X (2026-10-27) — agora também passa o `sessionId` já validado
  // acima: a 1ª chamada válida desta bateria vincula `boundSessionId` a
  // ele; chamadas posteriores com outro `sessionId` são recusadas sem
  // consumir slot (ver cia_llm_real_mode.ts). Código hoje INALCANÇÁVEL em
  // produção — `assertLlmRealModeAuthorized` acima SEMPRE lança primeiro,
  // então nenhuma autorização de piloto chega a ser consultada ou
  // consumida enquanto LLM_REAL_MODE_AUTHORIZED=false (mesmo padrão de
  // "fiação preparada, nunca executada" já usado desde a Etapa 8F/8G/8I).
  if (modo === "llm_real") {
    try {
      await assertPilotAuthorizationValidAndConsumeSlot(batchId, caller.uid, sessionId);
    } catch (e) {
      throw new functions.https.HttpsError("failed-precondition", (e as Error).message);
    }
  }

  const requestId = String(data?.requestId || "").trim();
  if (!requestId) throw new functions.https.HttpsError("invalid-argument", "requestId obrigatório (idempotência).");
  const textoBruto = String(data?.texto || "").trim();
  if (!textoBruto) throw new functions.https.HttpsError("invalid-argument", "texto obrigatório.");
  if (textoBruto.length > MAX_TEXTO_CHARS) {
    throw new functions.https.HttpsError("invalid-argument", `texto excede o limite de ${MAX_TEXTO_CHARS} caracteres.`);
  }

  await enforceRateLimit(caller.uid, "simular_mensagem", MAX_SIMULACOES_POR_MINUTO);
  const novaIdem = await acquireLocalIdem("valeria_cia_sim_idem", requestId);
  if (!novaIdem) {
    throw new functions.https.HttpsError("already-exists", "Esta mensagem já foi processada (idempotência) — nunca enviada duas vezes.");
  }

  // Defesa extra (seção 3: "não use OpenAI real") — mesmo que alguém
  // ligue `VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER=openai_real` no
  // ambiente por engano (ex.: copiado de um script de piloto pago), esta
  // simulação da Central RECUSA rodar em vez de arriscar uma chamada
  // paga sem a confirmação explícita que os pilotos reais exigem.
  if (process.env.VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER === "openai_real") {
    throw new functions.https.HttpsError("failed-precondition", "Simulação da Central recusada: ambiente está configurado para OpenAI real — nunca permitido aqui.");
  }

  const from = `cia_sim_${sessionId}`;
  const wamid = `cia_sim_wamid_${requestId}`;
  const payload = {
    entry: [
      {
        id: "cia_local_simulation",
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: LOCAL_SIM_PHONE_NUMBER_ID },
              messages: [{ id: wamid, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: textoBruto } }],
            },
          },
        ],
      },
    ],
  };

  const { req, res, result } = buildFakeExpressReqRes(payload);

  // Etapa 8F (seção 2 do pedido) — "fiação" do modo "llm_real": SÓ
  // alcançável quando `assertLlmRealModeAuthorized` acima NÃO lançou (hoje
  // SEMPRE lança — `LLM_REAL_MODE_AUTHORIZED=false`, ver cia_llm_real_mode.ts
  // — este bloco é código morto nesta etapa, nunca executado, mas
  // preparado e testável isoladamente para quando uma etapa futura
  // autorizar). Direciona `buildLocalIntegrationBrain()`
  // (meta_webhook_local_integration.ts) para "openai_real_shadow_tools" —
  // OpenAI real + ferramentas SIMULADAS (`executeToolInShadowMode`,
  // nunca `executeTool`) — reaproveitando TODA a orquestração existente
  // (`processEventLocally`, identidade/histórico/guards/handoff), nunca um
  // segundo motor.
  //
  // Etapa 8G (2026-10-27) — ACHADO REAL corrigido: a versão anterior
  // deste bloco selecionava o modo mutando `process.env[...]` antes da
  // chamada e restaurando em `finally`. `process.env` é estado GLOBAL do
  // processo Node — compartilhado por qualquer invocação concorrente no
  // mesmo processo; `finally` só restaura DEPOIS, nunca impede uma
  // invocação concorrente de observar o valor DURANTE a janela em que
  // está mutado (provado por teste de corrida real nesta etapa). Corrigido
  // passando `providerModeOverride` por PARÂMETRO explícito, decidido
  // aqui mesmo pelo backend a partir de `modo` (nunca repassado cru do
  // cliente, nunca lido de uma variável global) — cada invocação carrega
  // sua própria configuração isolada, do início ao fim, sem nenhum estado
  // mutável compartilhado entre chamadas concorrentes.
  const providerModeOverride: LocalIntegrationLlmProviderMode | undefined = modo === "llm_real" ? "openai_real_shadow_tools" : undefined;
  // Etapa 8G (2026-10-27) — SEGUNDO achado real de concorrência, encontrado
  // ao escrever os testes desta etapa: `getOpenAiCostGuardSessionStateForReport()`
  // lia um singleton de MÓDULO compartilhado por QUALQUER invocação
  // concorrente — duas chamadas "llm_real" concorrentes (baterias
  // diferentes) somavam o custo UMA DA OUTRA ao delta usado para liquidar
  // sua própria reserva (confirmado por teste real: `actualCostUsd` da
  // chamada que falhou incluía o custo da chamada válida concorrente).
  // Isto NUNCA permitia gastar MAIS do que o teto (o bloqueio preventivo
  // usa o valor FIXO reservado, nunca este delta — ver `reserveBatchBudget`),
  // mas distorcia a contabilidade (`costUsdAccumulated`) de uma bateria com
  // o gasto de outra. Corrigido com um `CostGuardSessionState` NOVO e
  // exclusivo desta invocação (nunca o singleton de módulo) quando
  // modo==="llm_real" — propagado pelo mesmo parâmetro explícito, nunca
  // lido de volta de um estado compartilhado.
  const costGuardSessionStateOverride: CostGuardSessionState | undefined = modo === "llm_real" ? newCostGuardSessionState() : undefined;
  // Etapa 8I (2026-10-27) — credencial dedicada da Central, lida do Secret
  // Manager via `defineSecret().value()` (mecanismo nativo v2, nunca
  // `process.env` direto) SOMENTE quando modo==="llm_real" — nunca em
  // qualquer outro caminho, nunca hardcoded. Propagada por PARÂMETRO
  // explícito (mesmo princípio da correção de concorrência da Etapa 8G) —
  // nunca lida de volta de uma variável global em outro ponto do código.
  // Fail-closed: Secret ausente/vazio em runtime bloqueia explicitamente
  // aqui, antes mesmo de tentar reservar orçamento ou chamar o provedor —
  // nunca cai silenciosamente para a credencial de produção.
  let apiKeyOverride: string | undefined;
  if (modo === "llm_real") {
    apiKeyOverride = CIA_INTERNA_OPENAI_API_KEY_SECRET.value();
    if (!apiKeyOverride) {
      throw new functions.https.HttpsError(
        "failed-precondition",
        "Secret VALERIA_CIA_INTERNA_OPENAI_API_KEY ausente/vazio em runtime — modo llm_real bloqueado (fail-closed, nunca cai para outra credencial)."
      );
    }
  }
  let reservation: BatchReservation | null = null;
  if (modo === "llm_real") {
    // Reserva PREVENTIVA (Etapa 8C) do pior caso ANTES de qualquer chamada
    // — nunca depois (ver cia_llm_real_mode.ts). Fail-closed: se a reserva
    // lançar (teto da bateria já comprometido, ou o Firestore não puder
    // ser consultado), a chamada ao provedor NUNCA é iniciada.
    try {
      reservation = await reserveBatchBudget(batchId, maxCostUsdPerBatch, WORST_CASE_COST_USD_PER_TURN);
    } catch (e) {
      throw new functions.https.HttpsError("resource-exhausted", (e as Error).message);
    }
  }
  try {
    // Etapa 8R — `centralPilotAuthorizedCall:true` só quando modo==="llm_real",
    // e só alcançável AQUI depois que `assertLlmRealModeAuthorized`,
    // `assertPilotAuthorizationValidAndConsumeSlot` e `reserveBatchBudget`
    // (todas acima, síncronas/await em sequência) já passaram sem lançar —
    // nunca um valor aceito de `data`/request. Dispensa só a checagem
    // genérica `VALERIA_ALLOW_REAL_LLM_CALLS` (pensada para CLI manual,
    // nunca para Cloud Function), nunca nenhuma das camadas acima.
    await handleMetaWebhookLocalIntegrationPost(req, res, providerModeOverride, costGuardSessionStateOverride, apiKeyOverride, modo === "llm_real");
  } finally {
    // Liquidação SEMPRE em `finally` (nunca só no caminho de sucesso) —
    // custo real = o próprio estado de sessão EXCLUSIVO desta chamada
    // (0 se a chamada falhou antes de qualquer resposta com `usage` — um
    // `CostGuardSessionState` novo sempre começa em 0, nunca precisa de
    // "antes/depois" porque nunca é compartilhado), nunca o pior caso
    // reservado (que seria superestimar o gasto real).
    if (reservation) {
      const actualCostUsd = costGuardSessionStateOverride?.costUsd ?? 0;
      await settleBatchReservation(reservation, actualCostUsd);
    }
  }
  if (result.statusCode !== 200) {
    throw new functions.https.HttpsError("internal", `Falha ao processar simulação (status ${result.statusCode}).`);
  }
  const body = result.body as { results?: Array<{ atendimentoId: string | null; outcome: string }> };
  const primeiro = body?.results?.[0] ?? null;
  const atendimentoId = primeiro?.atendimentoId ?? atendimentoIdForMeta(VALERIA_META_ORGANIZATION_ID, LOCAL_SIM_PHONE_NUMBER_ID, from);

  // Defesa em profundidade — nunca confia que o pipeline marcou isTeste
  // corretamente sem reconferir aqui antes de devolver qualquer dado.
  const atdSnap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  if (!atdSnap.exists || atdSnap.data()?.isTeste !== true) {
    console.error(`[cia_local_simulation] atendimento resultante NÃO está marcado isTeste:true (atendimentoId=${atendimentoId}) — resposta recusada por segurança.`);
    throw new functions.https.HttpsError("failed-precondition", "Falha de segurança: o atendimento resultante não está marcado como teste.");
  }

  // Só devolve uma "resposta da Valéria" quando ESTE turno de fato gerou
  // uma (outcome==="sent") — nunca a última mensagem histórica de um
  // turno anterior, que daria a falsa impressão de resposta nova quando
  // o controle humano está ativo (outcome==="skipped_human_in_control")
  // ou quando nenhuma regra de negócio autorizou o envio.
  const outcomeAtual = primeiro?.outcome ?? null;
  const ultimaValeriaSnap = outcomeAtual === "sent" ? await atdSnap.ref.collection(MENSAGENS_SUBCOL).where("actorType", "==", "valeria").orderBy("createdAt", "desc").limit(1).get() : null;
  const respostaValeria = ultimaValeriaSnap && !ultimaValeriaSnap.empty ? ultimaValeriaSnap.docs[0].data() : null;

  const briefingSnap = await admin.firestore().collection("valeria_briefings").doc(atendimentoId).get();

  // Etapa 5AD — handoff humano SIMULADO, depois da resposta normal deste
  // turno já ter sido lida acima (a cliente ainda recebe a resposta da
  // Valéria para ESTA mensagem; só o PRÓXIMO turno fica bloqueado).
  const handoffSimulado = await aplicarHandoffHumanoSimuladoSeNecessario(atendimentoId, textoBruto, caller);
  const modoAtendimentoFinal = handoffSimulado.aplicado ? "humano" : ((await atdSnap.ref.get()).data()?.modoAtendimento ?? null);

  await writeLocalAudit("cia_simular_mensagem_valeria", caller.uid, { atendimentoId, sessionId, outcome: primeiro?.outcome ?? null });

  return {
    ok: true,
    sessionId,
    atendimentoId,
    outcome: primeiro?.outcome ?? null,
    respostaValeria: respostaValeria
      ? { text: respostaValeria.text ?? null, model: respostaValeria.model ?? null, promptVersion: respostaValeria.promptVersion ?? null, entregaReal: respostaValeria.entregaReal ?? false }
      : null,
    briefing: briefingSnap.exists ? briefingSnap.data() : null,
    modoAtendimento: modoAtendimentoFinal,
    handoffHumanoSimulado: { aplicado: handoffSimulado.aplicado, motivo: handoffSimulado.motivoHandoff },
  };
});

function toRegressionCaseLocal(id: string, doc: Record<string, unknown>): RegressionCase {
  let verificacaoDeterministica = (doc.verificacaoDeterministica as RegressionCase["verificacaoDeterministica"]) ?? null;
  const camposQuePrecisamPermanecerIntactos = (doc.camposQuePrecisamPermanecerIntactos as RegressionCase["camposQuePrecisamPermanecerIntactos"]) ?? [];
  const categoria = (doc.classificacao as { categoria?: string } | null)?.categoria as ClassificacaoCategoria | undefined;
  if (!verificacaoDeterministica && categoria) {
    // Etapa 6G — "repetiu_pergunta" só ganha uma verificação real quando
    // a categoria comercial e o contexto anterior (ambos já gravados no
    // próprio doc desde a Fase 3.7I) estão disponíveis; nunca inventado.
    const estadoComercial = doc.estadoComercialAtendimento as { categoriaComercial?: string | null } | null;
    verificacaoDeterministica = derivarVerificacaoDeterministicaPadrao(
      categoria,
      camposQuePrecisamPermanecerIntactos,
      (doc.mensagemQueMotivouResposta as string | null) ?? null,
      {
        contextoAnterior: (doc.contextoAnterior as string | null) ?? null,
        categoriaComercial: (estadoComercial?.categoriaComercial as "caixa" | "trofeu" | "placa" | null | undefined) ?? null,
      }
    );
  }
  return {
    id,
    feedbackId: String(doc.feedbackId || ""),
    origemAvaliacao: doc.origemAvaliacao as RegressionCase["origemAvaliacao"],
    classificacao: (doc.classificacao as RegressionCase["classificacao"]) ?? { categoria: "outro", prioridade: "media", observacoes: null },
    contextoAnterior: (doc.contextoAnterior as string | null) ?? null,
    mensagemQueMotivouResposta: (doc.mensagemQueMotivouResposta as string | null) ?? null,
    estadoComercialAtendimento: (doc.estadoComercialAtendimento as RegressionCase["estadoComercialAtendimento"]) ?? null,
    respostaOriginal: (doc.respostaOriginal as string | null) ?? null,
    respostaEsperadaOuCriteriosAceitacao: (doc.respostaEsperadaOuCriteriosAceitacao as string | null) ?? null,
    camposQuePrecisamPermanecerIntactos,
    acoesQueNaoDevemAcontecer: (doc.acoesQueNaoDevemAcontecer as string[]) ?? [],
    verificacaoDeterministica,
  };
}

/**
 * Equivalente, pela interface, a rodar `run_regression_cases_cli.ts`
 * para UM caso já existente — mesmo módulo (`regression_case_runner.ts`),
 * mesma semântica de 3 camadas (nunca finge testar qualidade de
 * linguagem), mesmo formato de persistência. Nunca altera o prompt da
 * Valéria (seção 6 do pedido).
 */
export const ciaExecutarCasoRegressaoLocal = CENTRAL_REGRESSAO_RUN_OPTS.https.onCall(async (data, context) => {
  const caller = await requireMasterCaller(context);
  assertSimulacaoCentralAutorizada("ciaExecutarCasoRegressaoLocal");

  const requestId = String(data?.requestId || "").trim();
  if (!requestId) throw new functions.https.HttpsError("invalid-argument", "requestId obrigatório (idempotência).");
  const caseId = String(data?.caseId || "").trim();
  if (!caseId) throw new functions.https.HttpsError("invalid-argument", "caseId obrigatório.");

  await enforceRateLimit(caller.uid, "executar_caso_regressao", MAX_EXECUCOES_REGRESSAO_POR_MINUTO);
  const novaIdem = await acquireLocalIdem("valeria_cia_sim_idem", requestId);
  if (!novaIdem) {
    throw new functions.https.HttpsError("already-exists", "Esta execução já foi processada (idempotência).");
  }

  const ref = admin.firestore().collection("valeria_regression_case").doc(caseId);
  const snap = await ref.get();
  if (!snap.exists) throw new functions.https.HttpsError("not-found", "Caso de regressão não encontrado.");

  let resultado;
  let erro: string | null = null;
  try {
    const caso = toRegressionCaseLocal(caseId, snap.data() as Record<string, unknown>);
    resultado = executarCasoDeRegressao(caso);
    const historicoAnterior = ((snap.data() as Record<string, unknown>).historicoExecucoes as unknown[]) ?? [];
    await ref.set(
      {
        verificacaoDeterministica: caso.verificacaoDeterministica ?? null,
        status: resultado.statusGeral,
        ultimoResultado: resultado,
        motivoFalha: resultado.camadas.find((c) => c.status === "falhou")?.detalhe ?? null,
        historicoExecucoes: [...historicoAnterior, resultado].slice(-20),
        executadoEm: resultado.executadoEm,
      },
      { merge: true }
    );
  } catch (e) {
    erro = (e as Error).message;
    console.error(`[cia_local_simulation] falha ao executar caso de regressão ${caseId}:`, erro);
  }

  await writeLocalAudit("cia_executar_caso_regressao_local", caller.uid, { caseId, statusGeral: resultado?.statusGeral ?? null, erro });

  if (erro) throw new functions.https.HttpsError("internal", `Falha ao executar caso de regressão: ${erro}`);
  return { ok: true, resultado };
});
