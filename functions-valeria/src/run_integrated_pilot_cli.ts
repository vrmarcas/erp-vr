/**
 * run_integrated_pilot_cli.ts — Fase 3.7E (2026-10-22), seção 6/7; revisado
 * na Fase 3.7E.1 (2026-10-22) — pré-voo do primeiro piloto integrado real.
 *
 * "Piloto Integrado 01" — o primeiro piloto que roda pelo FLUXO INTEGRADO
 * de verdade (`meta_webhook_local_integration.ts`, o mesmo endpoint que o
 * webhook Meta real chamaria, e o MESMO atendimento real da aba
 * Atendimentos), em vez do harness de conversa sombra que os Pilotos
 * 01/02/03 usam (`run_real_pilot_cli.ts`/`run_real_shadow_test_cli.ts`/
 * `local_shadow_conversation_harness.ts` — NUNCA modificados nem
 * reimplementados aqui, continuam existindo e funcionando exatamente
 * como antes desta fase).
 *
 * Cenário "Fernanda" (seção 5/6 do pedido, EXATAMENTE como especificado):
 *  1. Cliente: 3 mensagens roteirizadas (3mm→5mm→nome) — SEMPRE enviadas
 *     na mesma sequência/conteúdo, nunca condicionadas à resposta da IA
 *     (preservadas mesmo com a OpenAI real, que gera texto livre).
 *  2. Funcionário assume.
 *  3. Funcionário responde.
 *  4. Funcionário devolve.
 *  5. Cliente complementa as especificações.
 *  6. IA retoma (coberto pelo próprio passo 5 — o cérebro real só
 *     responde quando `modoAtendimento==="valeria"` neste ponto).
 *
 * Nunca produz preço/orçamento definitivo sem validação comercial — este
 * cenário deixa `materialId` pendente de propósito (nunca aciona
 * `executeReadyCatalogDraftSideEffects`/criação de orçamento). Verificado
 * ao final (`orcamentoOuOperacaoFinanceiraCriada` no relatório).
 *
 * PROVEDOR LLM: SEMPRE o roteirizado por padrão — este script NUNCA liga
 * `VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER=openai_real` sozinho. Só
 * repassa a variável se ela já estiver definida no ambiente de quem
 * chamou (e mesmo assim, `buildLocalIntegrationBrain` exige as MESMAS
 * precondições de `assertRealCallPreconditions` — flag+credencial+modelo
 * — antes de qualquer chamada real).
 *
 * AMBIENTE (Fase 3.7E.1, seção 2): o ÚNICO projeto aceito é
 * `demo-erp-homolog` — o MESMO `projectId` hardcoded em `index.html` para
 * o modo HOMOLOG/emulador (`firebaseConfig.projectId`), garantindo que o
 * que este piloto grava é exatamente o que a aba Atendimentos mostraria
 * se aberta contra o mesmo Emulator Suite
 * (`firebase emulators:start --only auth,firestore,functions,hosting
 * --project demo-erp-homolog`). `demo-erp-vrmarcas-meta` (usado pela
 * maioria dos testes Jest automatizados) é um namespace DIFERENTE e
 * DELIBERADAMENTE rejeitado aqui — nunca uma divergência silenciosa.
 *
 * SAÍDA (seção 7 do pedido — observabilidade): grava um relatório JSON em
 * `functions-valeria/reports/integrated_runs/<timestamp>.json`, mesmo em
 * caso de falha (dados parciais nunca descartados — Fase 3.7E.1, seção
 * 6). Todo envio registrado é EXPLICITAMENTE marcado como simulado
 * (`entregaReal:false` por mensagem, `avisoEnvio` no topo do relatório) —
 * este módulo nunca importa `meta_message_sender.ts`, nunca chama a
 * Graph API, nunca envia WhatsApp real.
 *
 * NUNCA faz parte da suíte automatizada (`npm test`) — só roda via `node`
 * (código compilado em `lib/`) explicitamente, sempre contra o Firestore
 * Emulator.
 */
import * as admin from "firebase-admin";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { handleMetaWebhookLocalIntegrationPost, getOpenAiCostGuardSessionStateForReport } from "./meta_webhook_local_integration";
import { atendimentoIdForMeta, ATENDIMENTOS_COL, MENSAGENS_SUBCOL } from "./meta_identity_bridge";
import { assumirAtendimentoHumano, devolverAtendimentoParaIa, computeEffectiveControlMode, type EffectiveControlMode } from "./meta_human_control";
import { recordHumanReplyFromErp } from "./meta_human_message_flow";
import { loadTechnicalBriefing } from "./technical_briefing_store";
import { resolveOrganizationIdForPhoneNumber } from "./meta_brain_execution_context";
import { resolveRuntimeEnvironment } from "./environment_guard";

const APP_SECRET = process.env.META_LOCAL_INTEGRATION_TEST_SECRET || "meta_app_secret_piloto_integrado_3_7e";
const PHONE_NUMBER_ID = "phone_piloto_fernanda_3_7e";

/**
 * Fase 3.7E.1, seção 3 — SEGUNDO interruptor independente, no mesmo
 * padrão de dois estágios de `run_real_pilot_cli.ts` (Pilotos 01/02):
 * `VALERIA_ALLOW_REAL_LLM_CALLS` (checado dentro de `assertRealCallPreconditions`,
 * reaproveitado por `meta_webhook_local_integration.ts`) autoriza o
 * ADAPTADOR a existir; `VALERIA_CONFIRM_PAID_CALL` é a confirmação
 * SEPARADA de que o OPERADOR quer mesmo rodar o cenário agora, pago.
 * Nunca a mesma variável — exigir as duas reduz o risco de uma chamada
 * paga acidental por um único `export` esquecido no shell.
 */
const CONFIRM_PAID_CALL_ENV_VAR = "VALERIA_CONFIRM_PAID_CALL";

/** Fase 3.7E.1, seção 2 — ver cabeçalho do arquivo. NUNCA outro valor. */
const CANONICAL_EMULATOR_PROJECT_ID = "demo-erp-homolog";

/**
 * Porta de entrada ÚNICA para a segurança de ambiente deste piloto —
 * chamada ANTES de qualquer `admin.initializeApp`/escrita. Fail-closed:
 * qualquer sinal ausente, divergente ou fora da classificação
 * "homologacao" aborta, nunca prossegue com uma suposição otimista.
 */
function assertIntegratedPilotEnvironmentSafe(): void {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error("[run_integrated_pilot_cli] AMBIENTE: FIRESTORE_EMULATOR_HOST ausente — este piloto só roda contra o Firestore Emulator (nunca Firestore real, nem de homologação).");
  }
  const declarado = process.env.GCLOUD_PROJECT;
  if (declarado && declarado !== CANONICAL_EMULATOR_PROJECT_ID) {
    throw new Error(
      `[run_integrated_pilot_cli] AMBIENTE: GCLOUD_PROJECT="${declarado}" diverge do projeto canônico "${CANONICAL_EMULATOR_PROJECT_ID}" ` +
        `(o mesmo projectId que index.html usa em modo emulador/HOMOLOG) — nunca executa com divergência. Remova a variável ou defina-a como "${CANONICAL_EMULATOR_PROJECT_ID}".`
    );
  }
}

function ensureFirebaseAppInitialized(): void {
  if (admin.apps.length === 0) {
    // Fase 3.7E.1 — SEMPRE o valor canônico, nunca lido de uma variável
    // de ambiente não verificada (a verificação de divergência já
    // aconteceu em `assertIntegratedPilotEnvironmentSafe`, chamada antes
    // desta função em `main()`).
    admin.initializeApp({ projectId: CANONICAL_EMULATOR_PROJECT_ID });
  }
}

/** Segunda camada, DEPOIS do app inicializado — reusa `environment_guard.ts` (Fase 3.1A), nunca uma segunda implementação de classificação de ambiente. */
function assertRuntimeClassifiedAsHomologacao(): void {
  const env = resolveRuntimeEnvironment();
  if (env !== "homologacao") {
    throw new Error(`[run_integrated_pilot_cli] AMBIENTE: resolveRuntimeEnvironment()="${env}" — esperado exatamente "homologacao". Nunca executa fora desta classificação.`);
  }
}

function sign(body: Buffer): string {
  return "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(body).digest("hex");
}

function wrapMetaPayload(value: unknown) {
  return { entry: [{ id: "waba_piloto_fernanda_3_7e", changes: [{ field: "messages", value }] }] };
}

function fakeReq(payloadObj: unknown) {
  const rawBody = Buffer.from(JSON.stringify(payloadObj), "utf8");
  return { rawBody, body: payloadObj, headers: { "x-hub-signature-256": sign(rawBody) } } as never;
}

function fakeRes() {
  const res: { statusCode: number | null; body: unknown; status: (c: number) => typeof res; json: (b: unknown) => typeof res; send: (b: unknown) => typeof res } = {
    statusCode: null,
    body: null,
    status(c: number) {
      res.statusCode = c;
      return res;
    },
    json(b: unknown) {
      res.body = b;
      return res;
    },
    send(b: unknown) {
      res.body = b;
      return res;
    },
  };
  return res;
}

async function postClientMessage(from: string, text: string): Promise<unknown> {
  const payload = wrapMetaPayload({
    metadata: { phone_number_id: PHONE_NUMBER_ID },
    messages: [{ id: "wamid_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8), from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
  });
  const res = fakeReq(payload);
  const r = fakeRes();
  await handleMetaWebhookLocalIntegrationPost(res, r as never);
  return r.body;
}

interface ReportMessage {
  actorType: string | null;
  actorName: string | null;
  text: string | null;
  deliveryStatus: string | null;
  /** Fase 3.7E.1, seção 4 — SEMPRE `false` neste piloto. Nenhuma mensagem deste relatório passou pela Graph API real; nenhuma chegou a um WhatsApp de verdade. */
  entregaReal: false;
  createdAt: number | null;
}

/** Fase 3.7E.1, seção 6 — categorias de diagnóstico, nunca dispara outra chamada paga automaticamente. */
type DiagnosticCategory = "AMBIENTE" | "OPENAI" | "ORCAMENTO_DE_TOKENS_OU_CUSTO" | "FERRAMENTAS" | "FIRESTORE" | "HISTORICO" | "CONTROLE_HUMANO" | "PROJECAO_BRIEFING" | "DESCONHECIDO";

function classifyFailure(e: Error): DiagnosticCategory {
  const m = e.message || "";
  if (/AMBIENTE:|EMULATOR_HOST|GCLOUD_PROJECT|homologacao/i.test(m)) return "AMBIENTE";
  if (/cost_guard|BLOQUEADO antes de qualquer chamada real|MODEL_NOT_ALLOWED|LIMIT_EXCEEDED|SESSION_COST_LIMIT/i.test(m)) return "ORCAMENTO_DE_TOKENS_OU_CUSTO";
  if (/openai|OPENAI_/i.test(m)) return "OPENAI";
  if (/Transaction|INVALID_ARGUMENT|FAILED_PRECONDITION|firestore/i.test(m)) return "FIRESTORE";
  if (/historyLoader|hist[oó]rico/i.test(m)) return "HISTORICO";
  if (/HUMAN_IN_CONTROL|ALREADY_ASSUMED|NOT_IN_HUMAN_CONTROL|controle humano/i.test(m)) return "CONTROLE_HUMANO";
  if (/briefing|painel/i.test(m)) return "PROJECAO_BRIEFING";
  if (/ferramenta|tool/i.test(m)) return "FERRAMENTAS";
  return "DESCONHECIDO";
}

interface PassoRegistrado {
  passo: string;
  resultado: unknown;
  modoAtendimentoApos: EffectiveControlMode | null;
  modoEsperado: EffectiveControlMode | null;
  anomaliaDeslocamento: string | null;
}

interface IntegratedPilotRunRecord {
  scenarioId: "piloto_integrado_01_fernanda";
  executedAtIso: string;
  status: "CONCLUIDO" | "FALHOU_PARCIAL";
  llmProvider: string;
  avisoEnvio: string;
  garantias: {
    grafoApiChamada: false;
    whatsappEnviado: false;
    chatvoltAlterado: false;
    webhookMetaPublicadoAlterado: false;
    orcamentoOuOperacaoFinanceiraCriada: boolean;
    clienteAtendimentoSintetico: true;
  };
  identity: { organizationId: string; phoneNumberId: string; from: string; atendimentoId: string };
  passos: PassoRegistrado[];
  briefingAposCorrecao: unknown;
  briefingFinal: unknown;
  mensagens: ReportMessage[];
  estadoFinalAtendimento: Record<string, unknown> | null;
  custoOpenAi: { chamadasTotais: number; custoAcumuladoUsd: number } | null;
  erro: { categoria: DiagnosticCategory; mensagem: string } | null;
}

async function lerAtendimentoCompleto(atendimentoId: string) {
  const db = admin.firestore();
  const atd = await db.collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  const msgsSnap = await db.collection(ATENDIMENTOS_COL).doc(atendimentoId).collection(MENSAGENS_SUBCOL).orderBy("createdAt", "asc").get();
  const mensagens: ReportMessage[] = msgsSnap.docs.map((d) => {
    const data = d.data() as { actorType?: string; actorName?: string | null; text?: string | null; deliveryStatus?: string; createdAt?: number };
    return { actorType: data.actorType ?? null, actorName: data.actorName ?? null, text: data.text ?? null, deliveryStatus: data.deliveryStatus ?? null, entregaReal: false, createdAt: data.createdAt ?? null };
  });
  return { atendimento: atd.exists ? (atd.data() as Record<string, unknown>) : null, mensagens };
}

function writeReport(record: IntegratedPilotRunRecord): string {
  const outDir = path.join(__dirname, "..", "reports", "integrated_runs");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `piloto_integrado_01_fernanda_${Date.now()}.json`);
  fs.writeFileSync(outPath, JSON.stringify(record, null, 2), "utf8");
  return outPath;
}

async function main(): Promise<void> {
  assertIntegratedPilotEnvironmentSafe();
  ensureFirebaseAppInitialized();
  assertRuntimeClassifiedAsHomologacao();

  const from = `fernanda_piloto_${Date.now()}`;
  const organizationId = await resolveOrganizationIdForPhoneNumber(PHONE_NUMBER_ID);
  const atendimentoId = atendimentoIdForMeta(organizationId, PHONE_NUMBER_ID, from);
  const funcionario = { uid: "uid_piloto_funcionario_3_7e", nome: "Marcia (piloto)" };
  const llmProvider = process.env.VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER || "scripted";

  console.log(`[run_integrated_pilot_cli] cenário "Fernanda" — atendimentoId=${atendimentoId} organizationId=${organizationId} provedor=${llmProvider}`);

  if (llmProvider === "openai_real" && process.env[CONFIRM_PAID_CALL_ENV_VAR] !== "true") {
    // Fase 3.7E.1, seção 3 — segundo estágio: mesmo com
    // VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER=openai_real +
    // VALERIA_ALLOW_REAL_LLM_CALLS=true + credencial presentes, este
    // script NUNCA roda o cenário (nem gera o atendimento sintético) sem
    // esta SEGUNDA confirmação explícita — zero mutação, zero chamada,
    // igual ao estágio de verificação de `run_real_pilot_cli.ts`.
    console.log(
      `[run_integrated_pilot_cli] Modo "openai_real" pedido, mas ${CONFIRM_PAID_CALL_ENV_VAR} não é "true" — NENHUMA ação foi tomada (nem o atendimento sintético foi criado). Defina também ${CONFIRM_PAID_CALL_ENV_VAR}=true para autorizar a execução real e paga deste piloto.`
    );
    return;
  }

  try {
    await runScenario({ from, organizationId, atendimentoId, funcionario, llmProvider });
  } catch (e) {
    // Fase 3.7E.1, seção 6 — preserva os dados/relatório PARCIAIS já
    // coletados (identidade, passos até aqui, mensagens já gravadas no
    // atendimento real) mesmo quando o cenário falha no meio — nunca
    // descarta o que já foi observado.
    const categoria = classifyFailure(e as Error);
    const { atendimento, mensagens } = await lerAtendimentoCompleto(atendimentoId).catch(() => ({ atendimento: null, mensagens: [] as ReportMessage[] }));
    const partial: IntegratedPilotRunRecord = {
      scenarioId: "piloto_integrado_01_fernanda",
      executedAtIso: new Date().toISOString(),
      status: "FALHOU_PARCIAL",
      llmProvider,
      avisoEnvio:
        "Todas as mensagens 'sent' deste relatório PARCIAL são SIMULADAS (entregaReal:false em cada uma) — este módulo nunca chama a Graph API real.",
      garantias: { grafoApiChamada: false, whatsappEnviado: false, chatvoltAlterado: false, webhookMetaPublicadoAlterado: false, orcamentoOuOperacaoFinanceiraCriada: !!(atendimento?.orcamentoId ?? null), clienteAtendimentoSintetico: true },
      identity: { organizationId, phoneNumberId: PHONE_NUMBER_ID, from, atendimentoId },
      passos: ultimosPassosObservados,
      briefingAposCorrecao: null,
      briefingFinal: null,
      mensagens,
      estadoFinalAtendimento: atendimento,
      custoOpenAi: (() => {
        const s = getOpenAiCostGuardSessionStateForReport();
        return s ? { chamadasTotais: s.callsTotal, custoAcumuladoUsd: s.costUsd } : null;
      })(),
      erro: { categoria, mensagem: (e as Error).message },
    };
    const outPath = writeReport(partial);
    console.error(`[run_integrated_pilot_cli] FALHOU no meio do cenário (categoria=${categoria}) — relatório PARCIAL salvo em: ${outPath}`);
    // Já persistiu o relatório parcial rico (com passos/mensagens/identidade)
    // aqui — nunca relança para o `main().catch()` externo, que só grava um
    // relatório mínimo para falhas ANTERIORES ao início do cenário (ex.:
    // divergência de ambiente). Relançar aqui duplicaria o relatório.
    process.exitCode = 1;
  }
}

let ultimosPassosObservados: PassoRegistrado[] = [];

async function runScenario(ctx: {
  from: string;
  organizationId: string;
  atendimentoId: string;
  funcionario: { uid: string; nome: string };
  llmProvider: string;
}): Promise<void> {
  const { from, organizationId, atendimentoId, funcionario, llmProvider } = ctx;
  const passos: PassoRegistrado[] = [];
  ultimosPassosObservados = passos;
  async function passo(nome: string, modoEsperado: EffectiveControlMode | null, fn: () => Promise<unknown>): Promise<void> {
    const resultado = await fn();
    const atdSnap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
    const modo = atdSnap.exists ? computeEffectiveControlMode(atdSnap.data() ?? {}) : null;
    // Fase 3.7E.1, seção 5 — "se uma mensagem roteirizada ficar
    // artificialmente deslocada, registre esse fato": aqui "deslocada"
    // significa processada num modo de controle diferente do que o
    // roteiro do piloto esperava (ex.: cliente respondendo enquanto o
    // humano ainda deveria estar no controle) — nunca descartado
    // silenciosamente, sempre anotado no relatório.
    const anomaliaDeslocamento = modoEsperado !== null && modo !== modoEsperado ? `esperado modoAtendimento="${modoEsperado}" após "${nome}", mas estado real foi "${modo}"` : null;
    // Fase 3.7E.1, seção 6 — achado real deste pré-voo:
    // `handleMetaWebhookLocalIntegrationPost` CAPTURA a exceção de cada
    // evento internamente (libera a reserva para retry futuro) e resolve
    // a requisição normalmente com `results:[]` para aquele evento —
    // nunca propaga a falha para quem chamou o webhook. Sem esta
    // checagem, um piloto inteiro poderia "concluir" com toda resposta
    // da IA silenciosamente ausente. Qualquer passo que postou uma
    // mensagem de cliente (tem `results` no corpo da resposta) mas
    // devolveu um array VAZIO é tratado como falha do passo, nunca como
    // sucesso silencioso.
    const corpoWebhook = resultado as { results?: unknown[] } | undefined;
    const falhaSilenciosaDoWebhook = Array.isArray(corpoWebhook?.results) && corpoWebhook.results.length === 0;
    passos.push({ passo: nome, resultado, modoAtendimentoApos: modo, modoEsperado, anomaliaDeslocamento });
    if (falhaSilenciosaDoWebhook) {
      throw new Error(`[run_integrated_pilot_cli] FERRAMENTAS/OPENAI: o webhook local processou o evento de "${nome}" sem produzir nenhum resultado (results:[]) — ver logs acima para a causa real (capturada e logada por handleMetaWebhookLocalIntegrationPost, nunca propagada automaticamente).`);
    }
    console.log(`[run_integrated_pilot_cli] ${nome} → modoAtendimento=${modo}${anomaliaDeslocamento ? " ⚠ " + anomaliaDeslocamento : ""}`, JSON.stringify(resultado));
  }

  // 1. Cliente — 3 mensagens roteirizadas (3mm→5mm→nome) — SEMPRE
  // enviadas nesta ordem/conteúdo, nunca condicionadas à resposta da IA.
  await passo("1a. cliente: pedido inicial (3mm)", "IA_ATIVA", () =>
    postClientMessage(from, "Bom dia! Quero três caixas personalizadas de acrílico de 40x30x15 cm, com 3 mm, sem tampa.")
  );
  await passo("1b. cliente: correção (5mm)", "IA_ATIVA", () => postClientMessage(from, "Na verdade, pode ser 5 mm."));
  const briefingAposCorrecao = await loadTechnicalBriefing(`${PHONE_NUMBER_ID}__${from}`);
  await passo("1c. cliente: informa o nome", "IA_ATIVA", () => postClientMessage(from, "Pode me chamar de Fernanda."));

  // 2. Funcionário assume.
  await passo("2. funcionário assume", "HUMANO_ASSUMIU", () => assumirAtendimentoHumano(atendimentoId, funcionario));

  // 3. Funcionário responde.
  await passo("3. funcionário responde", "HUMANO_ASSUMIU", () =>
    recordHumanReplyFromErp(atendimentoId, "Oi Fernanda! Recebi seu pedido, vou confirmar os detalhes e já te retorno com o valor.", funcionario, `req_piloto_${Date.now()}`, organizationId)
  );

  // 4. Funcionário devolve.
  await passo("4. funcionário devolve à IA", "IA_ATIVA", () => devolverAtendimentoParaIa(atendimentoId, funcionario));

  // 5. Cliente complementa as especificações. 6. IA retoma (mesmo passo —
  // o cérebro real só responde quando `modoAtendimento==="valeria"`).
  await passo("5/6. cliente complementa (adesivo) e IA retoma", "IA_ATIVA", () => postClientMessage(from, "Ah, uma última coisa: queria com adesivo personalizado também."));

  const briefingFinal = await loadTechnicalBriefing(`${PHONE_NUMBER_ID}__${from}`);
  const { atendimento, mensagens } = await lerAtendimentoCompleto(atendimentoId);
  const sessaoOpenAi = getOpenAiCostGuardSessionStateForReport();

  const record: IntegratedPilotRunRecord = {
    scenarioId: "piloto_integrado_01_fernanda",
    executedAtIso: new Date().toISOString(),
    status: "CONCLUIDO",
    llmProvider,
    avisoEnvio:
      "Todas as mensagens 'sent' deste relatório são SIMULADAS (entregaReal:false em cada uma) — este módulo nunca importa meta_message_sender.ts, nunca chama a Graph API da Meta, nenhuma mensagem foi entregue a um WhatsApp real.",
    garantias: {
      grafoApiChamada: false,
      whatsappEnviado: false,
      chatvoltAlterado: false,
      webhookMetaPublicadoAlterado: false,
      orcamentoOuOperacaoFinanceiraCriada: !!(atendimento?.orcamentoId ?? null),
      clienteAtendimentoSintetico: true,
    },
    identity: { organizationId, phoneNumberId: PHONE_NUMBER_ID, from, atendimentoId },
    passos,
    briefingAposCorrecao,
    briefingFinal,
    mensagens,
    estadoFinalAtendimento: atendimento,
    custoOpenAi: sessaoOpenAi ? { chamadasTotais: sessaoOpenAi.callsTotal, custoAcumuladoUsd: sessaoOpenAi.costUsd } : null,
    erro: null,
  };

  const outPath = writeReport(record);
  console.log(`[run_integrated_pilot_cli] relatório salvo em: ${outPath}`);
  console.log(`[run_integrated_pilot_cli] provedor LLM usado: ${record.llmProvider}`);
  if (record.garantias.orcamentoOuOperacaoFinanceiraCriada) {
    console.error("[run_integrated_pilot_cli] ACHADO INESPERADO: orcamentoId presente no atendimento — este cenário nunca deveria produzir orçamento. Investigar antes de qualquer piloto pago.");
  }
  if (record.custoOpenAi) {
    console.log(`[run_integrated_pilot_cli] custo OpenAI acumulado nesta execução: US$${record.custoOpenAi.custoAcumuladoUsd.toFixed(6)} (${record.custoOpenAi.chamadasTotais} chamadas)`);
  }
  const anomalias = passos.filter((p) => p.anomaliaDeslocamento);
  if (anomalias.length > 0) {
    console.warn(`[run_integrated_pilot_cli] ${anomalias.length} anomalia(s) de deslocamento detectada(s) — ver campo "passos[].anomaliaDeslocamento" no relatório.`);
  }
}

main().catch((e: Error) => {
  // Fase 3.7E.1, seção 6 — nunca descarta dados parciais, nunca dispara
  // outra chamada paga automaticamente (nenhum retry aqui — o operador
  // decide manualmente após ler o diagnóstico).
  const categoria = classifyFailure(e);
  console.error(`[run_integrated_pilot_cli] FALHOU (categoria=${categoria}): ${e.message}`);
  try {
    const partial: Partial<IntegratedPilotRunRecord> = {
      scenarioId: "piloto_integrado_01_fernanda",
      executedAtIso: new Date().toISOString(),
      status: "FALHOU_PARCIAL",
      erro: { categoria, mensagem: e.message },
    };
    const outDir = path.join(__dirname, "..", "reports", "integrated_runs");
    fs.mkdirSync(outDir, { recursive: true });
    const outPath = path.join(outDir, `piloto_integrado_01_fernanda_FALHA_${Date.now()}.json`);
    fs.writeFileSync(outPath, JSON.stringify(partial, null, 2), "utf8");
    console.error(`[run_integrated_pilot_cli] relatório PARCIAL (falha) salvo em: ${outPath}`);
  } catch (writeErr) {
    console.error("[run_integrated_pilot_cli] falha adicional ao tentar salvar o relatório parcial:", (writeErr as Error).message);
  }
  process.exitCode = 1;
});
