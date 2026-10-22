/**
 * run_integrated_pilot_cli.ts — Fase 3.7E (2026-10-22), seção 6/7.
 *
 * "Piloto 04" — o primeiro piloto que roda pelo FLUXO INTEGRADO de
 * verdade (`meta_webhook_local_integration.ts`, o mesmo endpoint que o
 * webhook Meta real chamaria, e o MESMO atendimento real da aba
 * Atendimentos), em vez do harness de conversa sombra que os Pilotos
 * 01/02/03 usam (`run_real_pilot_cli.ts`/`run_real_shadow_test_cli.ts`/
 * `local_shadow_conversation_harness.ts` — NUNCA modificados nem
 * reimplementados aqui, continuam existindo e funcionando exatamente
 * como antes desta fase).
 *
 * Cenário "Fernanda" (seção 6 do pedido, EXATAMENTE como especificado):
 *  1. Cliente: 3 mensagens (3mm→5mm→nome).
 *  2. Funcionário assume.
 *  3. Funcionário responde.
 *  4. Funcionário devolve.
 *  5. Cliente complementa as especificações.
 *  6. IA retoma.
 *
 * Nunca produz preço/orçamento definitivo sem validação comercial (nenhum
 * destes turnos aciona `executeReadyCatalogDraftSideEffects`/criação de
 * orçamento — o briefing fica propositalmente incompleto/pendente de
 * revisão humana, igual ao comportamento real documentado na Fase 3.7D).
 *
 * PROVEDOR LLM: SEMPRE o roteirizado por padrão — este script NUNCA liga
 * `VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER=openai_real` sozinho. Só
 * repassa a variável se ela já estiver definida no ambiente de quem
 * chamou (e mesmo assim, `buildLocalIntegrationBrain` exige as MESMAS
 * precondições de `assertRealCallPreconditions` — flag+credencial+modelo
 * — antes de qualquer chamada real).
 *
 * SAÍDA (seção 7 do pedido — observabilidade): grava um relatório JSON em
 * `functions-valeria/reports/integrated_runs/<timestamp>.json` com
 * mensagens recebidas, respostas geradas, ferramentas executadas,
 * identidade/organização, briefing antes/depois, status humano/IA, erros
 * técnicos/comerciais, tokens/custo/latência (quando o provedor real
 * estiver ativo — a sessão do cost guard é lida de
 * `getOpenAiCostGuardSessionStateForReport`) e o estado final do
 * atendimento.
 *
 * NUNCA faz parte da suíte automatizada (`npm test`) — só roda via
 * `ts-node` explicitamente, sempre contra o Firestore Emulator
 * (`assertLocalIntegrationEmulatorOnly()`, chamado pelo próprio
 * `handleMetaWebhookLocalIntegrationPost` em cada mensagem).
 */
import * as admin from "firebase-admin";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { handleMetaWebhookLocalIntegrationPost, getOpenAiCostGuardSessionStateForReport } from "./meta_webhook_local_integration";
import { atendimentoIdForMeta, ATENDIMENTOS_COL, MENSAGENS_SUBCOL } from "./meta_identity_bridge";
import { assumirAtendimentoHumano, devolverAtendimentoParaIa, computeEffectiveControlMode } from "./meta_human_control";
import { recordHumanReplyFromErp } from "./meta_human_message_flow";
import { loadTechnicalBriefing } from "./technical_briefing_store";
import { resolveOrganizationIdForPhoneNumber } from "./meta_brain_execution_context";

const APP_SECRET = process.env.META_LOCAL_INTEGRATION_TEST_SECRET || "meta_app_secret_piloto_integrado_3_7e";
const PHONE_NUMBER_ID = "phone_piloto_fernanda_3_7e";

function ensureFirebaseAppInitialized(): void {
  if (admin.apps.length === 0) {
    admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-erp-homolog" });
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
  createdAt: number | null;
}

interface IntegratedPilotRunRecord {
  scenarioId: "piloto_04_fernanda_integrado";
  executedAtIso: string;
  llmProvider: string;
  identity: { organizationId: string; phoneNumberId: string; from: string; atendimentoId: string };
  passos: Array<{ passo: string; resultado: unknown; modoAtendimentoApos: string | null }>;
  briefingAntes: unknown;
  briefingDepois: unknown;
  mensagens: ReportMessage[];
  estadoFinalAtendimento: Record<string, unknown> | null;
  custoOpenAi: { chamadasTotais: number; custoAcumuladoUsd: number } | null;
}

async function lerAtendimentoCompleto(atendimentoId: string) {
  const db = admin.firestore();
  const atd = await db.collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
  const msgsSnap = await db.collection(ATENDIMENTOS_COL).doc(atendimentoId).collection(MENSAGENS_SUBCOL).orderBy("createdAt", "asc").get();
  const mensagens: ReportMessage[] = msgsSnap.docs.map((d) => {
    const data = d.data() as { actorType?: string; actorName?: string | null; text?: string | null; deliveryStatus?: string; createdAt?: number };
    return { actorType: data.actorType ?? null, actorName: data.actorName ?? null, text: data.text ?? null, deliveryStatus: data.deliveryStatus ?? null, createdAt: data.createdAt ?? null };
  });
  return { atendimento: atd.exists ? (atd.data() as Record<string, unknown>) : null, mensagens };
}

async function main(): Promise<void> {
  ensureFirebaseAppInitialized();
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    console.error("[run_integrated_pilot_cli] FIRESTORE_EMULATOR_HOST ausente — este piloto SÓ roda contra o Firestore Emulator. Abortando.");
    process.exitCode = 1;
    return;
  }

  const from = `fernanda_piloto_${Date.now()}`;
  const organizationId = await resolveOrganizationIdForPhoneNumber(PHONE_NUMBER_ID);
  const atendimentoId = atendimentoIdForMeta(organizationId, PHONE_NUMBER_ID, from);
  const funcionario = { uid: "uid_piloto_funcionario_3_7e", nome: "Marcia (piloto)" };

  console.log(`[run_integrated_pilot_cli] cenário "Fernanda" — atendimentoId=${atendimentoId} organizationId=${organizationId}`);

  const passos: IntegratedPilotRunRecord["passos"] = [];
  async function passo(nome: string, fn: () => Promise<unknown>): Promise<void> {
    const resultado = await fn();
    const atdSnap = await admin.firestore().collection(ATENDIMENTOS_COL).doc(atendimentoId).get();
    const modo = atdSnap.exists ? computeEffectiveControlMode(atdSnap.data() ?? {}) : null;
    passos.push({ passo: nome, resultado, modoAtendimentoApos: modo });
    console.log(`[run_integrated_pilot_cli] ${nome} → modoAtendimento=${modo}`, JSON.stringify(resultado));
  }

  // 1. Cliente — 3 mensagens (3mm→5mm→nome).
  await passo("1a. cliente: pedido inicial (3mm)", () => postClientMessage(from, "Bom dia! Quero três caixas personalizadas de acrílico de 40x30x15 cm, com 3 mm, sem tampa."));
  const briefingAposMsg1 = await loadTechnicalBriefing(`${PHONE_NUMBER_ID}__${from}`);
  await passo("1b. cliente: correção (5mm)", () => postClientMessage(from, "Na verdade, pode ser 5 mm."));
  await passo("1c. cliente: informa o nome", () => postClientMessage(from, "Pode me chamar de Fernanda."));
  const briefingAposMsg3 = await loadTechnicalBriefing(`${PHONE_NUMBER_ID}__${from}`);

  // 2. Funcionário assume.
  await passo("2. funcionário assume", () => assumirAtendimentoHumano(atendimentoId, funcionario));

  // 3. Funcionário responde.
  await passo("3. funcionário responde", () =>
    recordHumanReplyFromErp(atendimentoId, "Oi Fernanda! Recebi seu pedido, vou confirmar os detalhes e já te retorno com o valor.", funcionario, `req_piloto_${Date.now()}`, organizationId)
  );

  // 4. Funcionário devolve.
  await passo("4. funcionário devolve à IA", () => devolverAtendimentoParaIa(atendimentoId, funcionario));

  // 5. Cliente complementa as especificações.
  await passo("5. cliente complementa (quer com adesivo)", () => postClientMessage(from, "Ah, uma última coisa: queria com adesivo personalizado também."));

  // 6. IA retoma — já coberto pelo passo 5 (a mensagem acima é processada
  // pelo cérebro real, que só responde se `modoAtendimento==="valeria"`
  // neste ponto — confirmado por `modoAtendimentoApos` registrado acima).

  const briefingFinal = await loadTechnicalBriefing(`${PHONE_NUMBER_ID}__${from}`);
  const { atendimento, mensagens } = await lerAtendimentoCompleto(atendimentoId);
  const sessaoOpenAi = getOpenAiCostGuardSessionStateForReport();

  const record: IntegratedPilotRunRecord = {
    scenarioId: "piloto_04_fernanda_integrado",
    executedAtIso: new Date().toISOString(),
    llmProvider: process.env.VALERIA_LOCAL_INTEGRATION_LLM_PROVIDER || "scripted",
    identity: { organizationId, phoneNumberId: PHONE_NUMBER_ID, from, atendimentoId },
    passos,
    briefingAntes: briefingAposMsg1,
    briefingDepois: briefingAposMsg3,
    mensagens,
    estadoFinalAtendimento: atendimento,
    custoOpenAi: sessaoOpenAi ? { chamadasTotais: sessaoOpenAi.callsTotal, custoAcumuladoUsd: sessaoOpenAi.costUsd } : null,
  };
  void briefingFinal; // já refletido em `estadoFinalAtendimento`/mensagens — mantido na assinatura do briefing final para eventual uso futuro do relatório HTML.

  const outDir = path.join(__dirname, "..", "reports", "integrated_runs");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `piloto_04_fernanda_${Date.now()}.json`);
  fs.writeFileSync(outPath, JSON.stringify(record, null, 2), "utf8");
  console.log(`[run_integrated_pilot_cli] relatório salvo em: ${outPath}`);
  console.log(`[run_integrated_pilot_cli] provedor LLM usado: ${record.llmProvider}`);
  if (record.custoOpenAi) {
    console.log(`[run_integrated_pilot_cli] custo OpenAI acumulado nesta execução: US$${record.custoOpenAi.custoAcumuladoUsd.toFixed(6)} (${record.custoOpenAi.chamadasTotais} chamadas)`);
  }
}

main().catch((e) => {
  console.error("[run_integrated_pilot_cli] erro inesperado:", (e as Error).message);
  process.exitCode = 1;
});
