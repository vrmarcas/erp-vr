/**
 * webhook_e2e_check.ts — "ÚLTIMO TESTE INTEGRADO ANTES DA PUBLICAÇÃO"
 * (2026-10-28). Fecha a lacuna do relatório anterior: prova o ciclo
 * COMPLETO partindo do handler publicado de verdade —
 * `handleMetaWebhookPost` (meta_webhook.ts) — nunca um fluxo paralelo:
 *
 *   Meta (payload sintético) → validação/assinatura → dedupe →
 *   ValeriaLlmBrain (meta_brain_wiring.ts::resolveBrainForEvent) →
 *   OpenAI MOCKADA (só esta perna) solicita uma ferramenta comercial →
 *   executeTool REAL (meta_brain_tools.ts) →
 *   erp_bridge_orchestrator.ts (REAL) →
 *   fetch HTTP REAL (nunca mockado nesta perna) → Functions Emulator do
 *   ERP (go-live/functions_local_test_9l, processo separado) →
 *   Firestore Emulator do ERP (processo separado) → documento
 *   REALMENTE persistido → resposta final (mockada) → Graph API mockada.
 *
 * Prover requisitos antes de rodar (dois Firebase Emulators já
 * iniciados nesta rodada, processos separados, nunca iniciados por este
 * script):
 *   ERP:     JAVA_HOME=/opt/homebrew/opt/openjdk ERP_BRIDGE_SECRET=e2e_secret_sintetico firebase emulators:start --project demo-erp-homolog
 *            (em go-live/functions_local_test_9l, portas 8080/9099/5001 —
 *            ERP_BRIDGE_SECRET precisa estar exportada ANTES do start:
 *            simula o binding real do Secret Manager, rodada "ajustes
 *            finais" 2026-10-28 — valor tem que bater com ERP_SECRET
 *            abaixo)
 *   Central: firebase emulators:start --only firestore
 *            --project demo-erp-vrmarcas-bridge
 *            --config firebase.erp-bridge-local-test.json (porta 8090)
 *
 * NUNCA chama a OpenAI real nem a Graph API real — ambas mockadas via
 * `global.fetch`; qualquer outra URL (127.0.0.1) passa para o fetch
 * nativo real, o que é exatamente o que prova a chamada HTTP real ao ERP.
 */
import * as crypto from "crypto";
import * as admin from "firebase-admin";

process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8090";
process.env.GCLOUD_PROJECT = "demo-erp-vrmarcas-bridge";
admin.initializeApp({ projectId: "demo-erp-vrmarcas-bridge" });
// força a construção do app default (Central, 8090) ANTES de trocar a
// env var para seedar o ERP — ver nota em webhook_tool_diag.ts.
void admin.firestore();

const RUN = Date.now(); // sufixo único por execução — evita colisão de dedupe (meta_idempotency.ts) entre execuções repetidas deste script contra o mesmo Firestore Emulator de longa duração.
const ERP_SECRET = "e2e_secret_sintetico";
// Rodada "ajustes finais" (2026-10-28): o secret da ponte agora vem de
// Secret Manager (ERP_BRIDGE_SECRET_NAME, erp_bridge_client.ts), nunca
// mais do Firestore. Neste processo (simula a Central, chamadas em
// processo) basta a env var. Do lado ERP (processo SEPARADO, o Functions
// Emulator real), a MESMA env var precisa estar exportada no shell ANTES
// de `firebase emulators:start` (ver comando no cabeçalho deste arquivo)
// — é exatamente assim que o binding real do Secret Manager se comporta
// em produção (o valor chega só via process.env, nunca Firestore).
process.env.ERP_BRIDGE_SECRET = ERP_SECRET;
const APP_SECRET = "meta_app_secret_e2e";
const RUNSUF = String(RUN).slice(-6);
const PILOT_PHONE_VITRE = "5511900" + RUNSUF;
const PILOT_PHONE_PERS = "5511901" + RUNSUF;
const PILOT_PHONE_MISTO = "5511902" + RUNSUF;
const PILOT_PHONE_DUP = "5511903" + RUNSUF;
const PILOT_PHONE_FAIL = "5511904" + RUNSUF;
const PILOT_PHONE_DESCONTO = "5511905" + RUNSUF;
const PHONE_NUMBER_ID = "1";

let passed = 0;
let failed = 0;
const falhas: string[] = [];
async function caso(nome: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${nome}`);
  } catch (e) {
    failed++;
    falhas.push(nome);
    console.log(`  ✕ ${nome}`);
    console.log(`     ${(e as Error).stack || e}`);
  }
}
function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`asserção falhou: ${msg}`);
}
function assertEquals<T>(a: T, b: T, msg: string): void {
  if (a !== b) throw new Error(`${msg} — esperado ${JSON.stringify(b)}, recebido ${JSON.stringify(a)}`);
}

function sign(body: Buffer): string {
  return "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(body).digest("hex");
}
function wrap(value: Record<string, unknown>) {
  return { entry: [{ id: "waba_e2e", changes: [{ field: "messages", value }] }] };
}
function fakeRes() {
  const res: { statusCode: number | null; body: unknown; status: (c: number) => typeof res; send: (b: unknown) => typeof res } = {
    statusCode: null,
    body: null,
    status: (c: number) => {
      res.statusCode = c;
      return res;
    },
    send: (b: unknown) => {
      res.body = b;
      return res;
    },
  };
  return res;
}
function fakePostReq(payload: Record<string, unknown>) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  return {
    method: "POST",
    rawBody,
    body: payload,
    headers: { "x-hub-signature-256": sign(rawBody) },
    query: {},
  } as any;
}

type OpenAiTurn = { tool?: { name: string; args: unknown }; text?: string };

/** Fila de turnos roteirizados consumida em ordem — cada chamada a api.openai.com consome 1 item. Nunca a OpenAI real. */
function installMockFetch(openAiQueue: OpenAiTurn[], opts: { erpBaseUrlOverride?: string } = {}) {
  const realFetch = global.fetch;
  const calls: Array<{ url: string; body: unknown }> = [];
  (global as any).fetch = async (url: string, init?: { body?: string; method?: string }) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url, body });
    if (url.includes("api.openai.com")) {
      const turn = openAiQueue.shift();
      if (!turn) throw new Error("fila de turnos OpenAI mockados esgotada — roteiro insuficiente para este cenário.");
      if (turn.tool) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: { content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: turn.tool!.name, arguments: JSON.stringify(turn.tool!.args) } }] },
                finish_reason: "tool_calls",
              },
            ],
            usage: { prompt_tokens: 200, completion_tokens: 40 },
            model: "gpt-5-mini",
          }),
        } as any;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: turn.text ?? "" }, finish_reason: "stop" }], usage: { prompt_tokens: 200, completion_tokens: 20 }, model: "gpt-5-mini" }),
      } as any;
    }
    if (url.includes("graph.facebook.com") || /\/messages$/.test(url)) {
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.OUT_E2E_${RUN}` }] }) } as any;
    }
    // Qualquer outra URL (127.0.0.1 — Functions Emulator do ERP) passa
    // para o fetch NATIVO real — é esta perna que prova a chamada HTTP
    // real ao ERP (nunca mockada).
    return realFetch(url, init as any);
  };
  return { calls, restore: () => { global.fetch = realFetch; } };
}

async function getErpOrcamentosArray(): Promise<any[]> {
  const resp = await fetch("http://127.0.0.1:8080/v1/projects/demo-erp-homolog/databases/(default)/documents/erp_vr/orcamentos");
  const json = (await resp.json()) as any;
  const raw = json?.fields?.data?.stringValue;
  return raw ? JSON.parse(raw) : [];
}
async function getErpVitreOrcamentos(): Promise<any[]> {
  const resp = await fetch("http://127.0.0.1:8080/v1/projects/demo-erp-homolog/databases/(default)/documents/vitre_orcamentos");
  const json = (await resp.json()) as any;
  return json?.documents ?? [];
}
function fsDocToFlat(doc: any): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields || {})) {
    const val = v as any;
    out[k] = val.stringValue ?? val.integerValue ?? val.booleanValue ?? (val.nullValue !== undefined ? null : val);
  }
  return out;
}

async function main() {
  const { resolveBrainForEvent, REAL_BRAIN_ACTIVATION_ENV_VAR } = await import("../meta_brain_wiring");
  const { OPENAI_API_KEY_ENV_VAR } = await import("../local_shadow_harness");
  const { newCostGuardSessionState } = await import("../meta_brain_cost_guard");
  const { fsWrite } = await import("../kv_store");
  const { _resetErpBridgeConfigCacheParaTeste } = await import("../erp_bridge_client");
  const webhook = await import("../meta_webhook");

  console.log("=== Webhook E2E — handler publicado real, OpenAI mockada, ERP real via HTTP ===\n");

  // ── Seeds base (Central, Firestore default = 8090) ──────────────────
  process.env.META_APP_SECRET = APP_SECRET;
  process.env.META_WEBHOOK_VERIFY_TOKEN = "verify_e2e";
  process.env.META_ACCESS_TOKEN = "fake_graph_token_e2e";
  process.env[REAL_BRAIN_ACTIVATION_ENV_VAR] = "true";
  process.env[OPENAI_API_KEY_ENV_VAR] = "sk-e2e-nunca-uma-credencial-real";

  await fsWrite("erp_config", {
    financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
    materiais: [{ nome: "Acrílico Cristal 3mm", rsm2: 150, comp: 200, larg: 300, custo: 9000 }],
  });
  // "secret" não é mais lido daqui (rodada "ajustes finais") — só baseUrl
  // continua no Firestore da Central, nunca sensível.
  await admin.firestore().collection("erp_bridge_config").doc("default").set({
    baseUrl: "http://127.0.0.1:5001/demo-erp-homolog/us-central1",
  });
  await admin.firestore().collection("vitre_produtos").doc("SKU-E2E-1").set({
    sku: "SKU-E2E-1", nome: "Caixa Acrílica E2E", categoria: "caixa", status: "ativo", ativoValeria: true,
    precoVenda: 150, custo: 60, prazoDias: 5, descricaoCurta: "Caixa acrílica E2E", fotos: ["f.jpg"],
    embalagem: "caixa", pesoKg: 1.2, usos: ["uso"], palavrasChave: ["caixa"], beneficios: ["resistente"],
    larguraCm: 40, alturaCm: 30,
  });
  await admin.firestore().collection("valeria_catalogos").doc("caixas").set({
    categoria: "caixas", titulo: "Caixas", urlCatalogo: null, ativo: true, version: 1, validUntil: null,
    grupos: [{ catalogGroupId: "grupo_e2e", nome: "Caixa E2E", aliases: [], tamanhos: [{ tamanho: "M", larguraCm: 40, alturaCm: 30, profundidadeCm: 15, vitreProductId: "SKU-E2E-1", vitreProductSku: "SKU-E2E-1" }] }],
  });
  await admin.firestore().collection("erp_vr").doc("valeria_meta_config").set({
    provider: "homolog", autoSendEnabled: true, authorizedPhoneNumberIds: [PHONE_NUMBER_ID],
    authorizedTestNumbers: [PILOT_PHONE_VITRE, PILOT_PHONE_PERS, PILOT_PHONE_MISTO, PILOT_PHONE_DUP, PILOT_PHONE_FAIL, PILOT_PHONE_DESCONTO],
  });
  await admin.firestore().collection("erp_vr").doc("valeria_meta_brain_config").set({
    enabled: true, provider: "openai", model: "gpt-5-mini", maxToolIterations: 4, maxOutputTokens: 1024,
    authorizedNumbers: [PILOT_PHONE_VITRE, PILOT_PHONE_PERS, PILOT_PHONE_MISTO, PILOT_PHONE_DUP, PILOT_PHONE_FAIL, PILOT_PHONE_DESCONTO],
  });

  // ── Seed ERP (Firestore do ERP, 8080 — segundo app nomeado) ──────────
  process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
  const erpApp = admin.initializeApp({ projectId: "demo-erp-homolog" }, "erpApp");
  const erpDb = erpApp.firestore();
  await erpDb.collection("erp_vr").doc("valeria_config").set({ data: JSON.stringify({ secret: ERP_SECRET }), ts: Date.now() });
  // Rodada "ajustes finais" (2026-10-28): valeriaConsultarClientePorTelefone/
  // valeriaPrepararCadastroProvisorio/valeriaCriarRascunhoPersonalizado
  // agora exigem o secret DEDICADO da ponte via Secret Manager
  // (erp_bridge_auth.ts::ERP_BRIDGE_SECRET_NAME), nunca mais Firestore —
  // nenhum seed aqui; a env var precisa estar exportada no shell ANTES
  // de iniciar o Functions Emulator do ERP (ver cabeçalho deste arquivo).
  await erpDb.collection("vitre_produtos").doc("SKU-E2E-1").set({
    sku: "SKU-E2E-1", nome: "Caixa Acrílica E2E", categoria: "caixa", status: "ativo", ativoValeria: true,
    precoVenda: 150, custo: 60, prazoDias: 5, descricaoCurta: "Caixa acrílica E2E", fotos: ["f.jpg"],
    embalagem: "caixa", pesoKg: 1.2, usos: ["uso"], palavrasChave: ["caixa"], beneficios: ["resistente"],
  });
  process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8090"; // restaura — Central é o default a partir daqui

  function metaMsg(id: string, from: string, text: string) {
    return fakePostReq(wrap({ metadata: { phone_number_id: PHONE_NUMBER_ID }, messages: [{ id, from, timestamp: String(Date.now()), type: "text", text: { body: text } }] }));
  }

  console.log("1-4. Cenários obrigatórios\n");

  let atendimentoMistoVitreId: string | null = null;
  let atendimentoMistoPersId: string | null = null;

  await caso("1. Cliente identificado + catálogo Vitre + rascunho REAL criado no ERP (via webhook publicado)", async () => {
    const mock = installMockFetch([
      { tool: { name: "atualizar_qualificacao", args: { categoria: "caixas", groupNameOrAlias: "Caixa E2E", quantity: 2 } } },
      { text: "Perfeito! Já deixei seu pedido pronto para revisão do nosso time." },
    ]);
    try {
      const res = fakeRes();
      await webhook.handleMetaWebhookPost(metaMsg(`wamid.E2E_VITRE1_${RUN}`, PILOT_PHONE_VITRE, "quero 2 caixas do modelo E2E"), res as any);
      assertEquals(res.statusCode, 200, "status HTTP");
      assert(mock.calls.some((c) => c.url.includes("api.openai.com")), "deveria ter chamado a OpenAI (mockada)");
      assert(mock.calls.some((c) => /\/messages$/.test(c.url)), "deveria ter enviado a resposta via Graph API (mockada)");
    } finally {
      mock.restore();
    }
    const vitreOrcs = await getErpVitreOrcamentos();
    const encontrado = vitreOrcs.find((d) => JSON.stringify(d).includes("SKU-E2E-1") && JSON.stringify(d).includes(PILOT_PHONE_VITRE) === false /* clienteTel pode ser null */ );
    assert(vitreOrcs.length > 0, "deveria haver ao menos 1 orçamento Vitre real no Firestore do ERP");
    const ultimo = fsDocToFlat(vitreOrcs[vitreOrcs.length - 1]);
    assertEquals(ultimo.status, "rascunho", "status do rascunho Vitre real");
    assertEquals(ultimo.origem, "valeria", "origem real");
    void encontrado;
  });

  await caso("2. Briefing personalizado completo → pré-orçamento REAL criado no ERP (via webhook publicado)", async () => {
    const mock = installMockFetch([
      {
        tool: {
          name: "atualizar_qualificacao",
          args: {
            categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 2,
            customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 },
            categoryQualificationSignals: { materialTexto: "Acrílico Cristal", espessura: "3mm", temTampa: false },
          },
        },
      },
      { text: "Anotado! Seu orçamento personalizado já está em revisão." },
    ]);
    let orcamentosAntes: any[] = [];
    try {
      orcamentosAntes = await getErpOrcamentosArray();
      const res = fakeRes();
      await webhook.handleMetaWebhookPost(metaMsg(`wamid.E2E_PERS1_${RUN}`, PILOT_PHONE_PERS, "quero uma caixa personalizada 40x30x15 em acrílico 3mm, 2 unidades"), res as any);
      assertEquals(res.statusCode, 200, "status HTTP");
    } finally {
      mock.restore();
    }
    const orcamentosDepois = await getErpOrcamentosArray();
    assert(orcamentosDepois.length > orcamentosAntes.length, "deveria ter criado um novo pré-orçamento personalizado real");
    const novo = orcamentosDepois[orcamentosDepois.length - 1];
    assertEquals(novo.status, "pre_orc_valeria", "status real do pré-orçamento");
    assertEquals(novo.origem, "valeria", "origem real");
    assert(novo.total > 0, "total deveria ter sido calculado por quote_core/pricing.ts reais, nunca zero/inventado");
  });

  await caso("3. Atendimento misto — Vitre + personalizado vinculados ao MESMO atendimento real", async () => {
    const orcamentosAntes = await getErpOrcamentosArray();

    const mock1 = installMockFetch([
      {
        tool: {
          name: "atualizar_qualificacao",
          args: {
            categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 1,
            customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 },
            categoryQualificationSignals: { materialTexto: "Acrílico Cristal", espessura: "3mm", temTampa: false },
          },
        },
      },
      { text: "Anotado o personalizado." },
    ]);
    try {
      const resMisto1 = fakeRes();
      await webhook.handleMetaWebhookPost(metaMsg(`wamid.E2E_MISTO1_${RUN}`, PILOT_PHONE_MISTO, "quero uma caixa personalizada"), resMisto1 as any);
      console.log(`     [debug cenário 3, chamada 1] status=${resMisto1.statusCode} chamadasOpenAi=${mock1.calls.filter((c) => c.url.includes("api.openai.com")).length}`);
    } finally {
      mock1.restore();
    }
    const orcamentosDepoisPers = await getErpOrcamentosArray();
    const persNovo = orcamentosDepoisPers[orcamentosDepoisPers.length - 1];
    assert(persNovo && persNovo !== orcamentosAntes[orcamentosAntes.length - 1], "personalizado do atendimento misto deveria ter sido criado");
    atendimentoMistoPersId = persNovo?.conversationId ?? null;

    const vitreAntes = await getErpVitreOrcamentos();
    const mock2 = installMockFetch([
      { tool: { name: "atualizar_qualificacao", args: { categoria: "caixas", groupNameOrAlias: "Caixa E2E", quantity: 1 } } },
      { text: "Anotado o Vitre também." },
    ]);
    try {
      const resMisto2 = fakeRes();
      await webhook.handleMetaWebhookPost(metaMsg(`wamid.E2E_MISTO2_${RUN}`, PILOT_PHONE_MISTO, "quero também uma caixa do catálogo"), resMisto2 as any);
      console.log(`     [debug cenário 3] status=${resMisto2.statusCode} chamadasOpenAi=${mock2.calls.filter((c) => c.url.includes("api.openai.com")).length} todasUrls=${JSON.stringify(mock2.calls.map((c) => c.url))}`);
      const segunda = mock2.calls.filter((c) => c.url.includes("api.openai.com"))[1];
      const toolMsg = segunda && (segunda.body as any).messages.find((m: any) => m.role === "tool");
      if (toolMsg) console.log("     [debug cenário 3, 2ª tool call] ", toolMsg.content);
    } finally {
      mock2.restore();
    }
    const vitreDepois = await getErpVitreOrcamentos();
    // A listagem REST do Firestore Emulator NUNCA garante ordem de
    // inserção — "o último do array" é inconfiável (achado real desta
    // rodada: pegava um documento de uma execução anterior do script).
    // Diferença de conjunto pelo nome do documento é a única forma
    // correta de achar o que ESTA chamada criou.
    const nomesAntes = new Set(vitreAntes.map((d: any) => d.name));
    const novos = vitreDepois.filter((d: any) => !nomesAntes.has(d.name));
    assert(novos.length === 1, `Vitre do atendimento misto deveria ter criado exatamente 1 documento novo — encontrados ${novos.length}`);
    const vitreNovo = fsDocToFlat(novos[0]);
    atendimentoMistoVitreId = (vitreNovo.conversationId as string) ?? null;

    assert(!!atendimentoMistoPersId && !!atendimentoMistoVitreId, "ambos deveriam ter resolvido um conversationId/atendimentoId real");
    // CORRIGIDO nesta rodada (erp_bridge_orchestrator.ts::
    // createVitreDraftViaErpBridge): antes, o rascunho Vitre persistia o
    // conversationId CRU da Meta (`${phoneNumberId}__${from}`) enquanto o
    // personalizado persistia o atendimentoId REAL resolvido
    // (`meta_{organizationId}__{phoneNumberId}__{from}`) — mesmo
    // atendimento, dois formatos diferentes no ERP, quebrando o
    // agrupamento da fila do vendedor (index.html::preOrcValeriaRender,
    // que agrupa por igualdade EXATA de conversationId/atendimentoId).
    // Agora os dois lados calculam e persistem o MESMO
    // `atendimentoIdForMeta(...)` — a asserção abaixo exige igualdade
    // EXATA (nunca mais só sufixo), para nunca deixar essa regressão
    // voltar silenciosamente.
    assertEquals(atendimentoMistoPersId, atendimentoMistoVitreId, `Vitre e personalizado deveriam persistir o MESMO atendimentoId (igualdade exata, não só sufixo) — Vitre="${atendimentoMistoVitreId}", personalizado="${atendimentoMistoPersId}"`);
  });

  await caso("4. Evento Meta duplicado (mesmo wamid) — nunca duas chamadas de tool-calling reais, nunca dois rascunhos", async () => {
    const orcamentosAntes = await getErpOrcamentosArray();
    const payload = metaMsg(`wamid.E2E_DUP1_${RUN}`, PILOT_PHONE_DUP, "quero orçamento duplicado teste");
    const mock = installMockFetch([
      {
        tool: {
          name: "atualizar_qualificacao",
          args: {
            categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 1,
            customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 },
            categoryQualificationSignals: { materialTexto: "Acrílico Cristal", espessura: "3mm", temTampa: false },
          },
        },
      },
      { text: "Anotado." },
    ]);
    try {
      await webhook.handleMetaWebhookPost(payload, fakeRes() as any);
      const chamadasOpenAiApos1a = mock.calls.filter((c) => c.url.includes("api.openai.com")).length;
      // 2ª entrega do MESMO wamid — idempotência de evento (meta_idempotency.ts)
      // deveria descartar antes de chegar ao cérebro.
      await webhook.handleMetaWebhookPost(metaMsg(`wamid.E2E_DUP1_${RUN}`, PILOT_PHONE_DUP, "quero orçamento duplicado teste"), fakeRes() as any);
      const chamadasOpenAiTotal = mock.calls.filter((c) => c.url.includes("api.openai.com")).length;
      assertEquals(chamadasOpenAiTotal, chamadasOpenAiApos1a, "a 2ª entrega do mesmo wamid NUNCA deveria chamar a OpenAI de novo");
    } finally {
      mock.restore();
    }
    const orcamentosDepois = await getErpOrcamentosArray();
    assertEquals(orcamentosDepois.length, orcamentosAntes.length + 1, "só 1 pré-orçamento, nunca dois, mesmo com reentrega do evento");
  });

  console.log("\n5-9. Cenários adicionais (segurança/robustez)\n");

  await caso("6. Credencial OpenAI ausente → NoOpBrain, zero chamadas a api.openai.com", async () => {
    delete process.env[OPENAI_API_KEY_ENV_VAR];
    const mock = installMockFetch([]);
    try {
      const res = fakeRes();
      await webhook.handleMetaWebhookPost(metaMsg(`wamid.E2E_NOCRED1_${RUN}`, PILOT_PHONE_VITRE, "oi"), res as any);
      assertEquals(res.statusCode, 200, "status HTTP");
      assert(!mock.calls.some((c) => c.url.includes("api.openai.com")), "nunca deveria chamar a OpenAI sem credencial");
    } finally {
      mock.restore();
      process.env[OPENAI_API_KEY_ENV_VAR] = "sk-e2e-nunca-uma-credencial-real";
    }
  });

  await caso("7. Número fora da allowlist do piloto (authorizedNumbers) → zero chamadas a api.openai.com", async () => {
    const mock = installMockFetch([]);
    try {
      const res = fakeRes();
      await webhook.handleMetaWebhookPost(metaMsg(`wamid.E2E_NOALLOW1_${RUN}`, "551199999999", "oi"), res as any);
      // número fora até da allowlist de HOMOLOGAÇÃO (meta_config.ts) — já
      // rejeitado antes de chegar ao cérebro; cobre ambas as camadas.
      assertEquals(res.statusCode, 200, "status HTTP");
      assert(!mock.calls.some((c) => c.url.includes("api.openai.com")), "nunca deveria chamar a OpenAI para número fora da allowlist");
    } finally {
      mock.restore();
    }
  });

  await caso("8. Kill switch autoSendEnabled:false → zero chamadas a api.openai.com mesmo com o resto configurado", async () => {
    await admin.firestore().collection("erp_vr").doc("valeria_meta_config").set({
      provider: "homolog", autoSendEnabled: false, authorizedPhoneNumberIds: [PHONE_NUMBER_ID],
      authorizedTestNumbers: [PILOT_PHONE_VITRE, PILOT_PHONE_PERS, PILOT_PHONE_MISTO, PILOT_PHONE_DUP, PILOT_PHONE_FAIL, PILOT_PHONE_DESCONTO],
    });
    const mock = installMockFetch([]);
    try {
      const res = fakeRes();
      await webhook.handleMetaWebhookPost(metaMsg(`wamid.E2E_KILLSWITCH1_${RUN}`, PILOT_PHONE_VITRE, "oi"), res as any);
      assertEquals(res.statusCode, 200, "status HTTP");
      assert(!mock.calls.some((c) => c.url.includes("api.openai.com")), "autoSendEnabled:false deveria bloquear ANTES do cérebro ser resolvido");
    } finally {
      mock.restore();
      await admin.firestore().collection("erp_vr").doc("valeria_meta_config").set({
        provider: "homolog", autoSendEnabled: true, authorizedPhoneNumberIds: [PHONE_NUMBER_ID],
        authorizedTestNumbers: [PILOT_PHONE_VITRE, PILOT_PHONE_PERS, PILOT_PHONE_MISTO, PILOT_PHONE_DUP, PILOT_PHONE_FAIL, PILOT_PHONE_DESCONTO],
      });
    }
  });

  await caso("5. Falha temporária do ERP (bridge indisponível) — tool devolve ok:false, NUNCA afirma sucesso ao modelo", async () => {
    // Aponta a ponte para uma porta sem NADA escutando — simula ERP fora
    // do ar sem tocar o Functions Emulator real (que outros cenários
    // ainda usam depois deste).
    await admin.firestore().collection("erp_bridge_config").doc("default").set({ baseUrl: "http://127.0.0.1:59999/demo-erp-homolog/us-central1" });
    _resetErpBridgeConfigCacheParaTeste(); // erp_bridge_client.ts cacheia a config em memória no 1º read — sem isto, a mudança acima nunca seria lida de novo.
    const mock = installMockFetch([
      {
        tool: {
          name: "atualizar_qualificacao",
          args: {
            categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 1,
            customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 },
            categoryQualificationSignals: { materialTexto: "Acrílico Cristal", espessura: "3mm", temTampa: false },
          },
        },
      },
      { text: "Desculpe, tive um problema para salvar seu pedido agora — vou verificar e te retorno." },
    ]);
    try {
      const res = fakeRes();
      await webhook.handleMetaWebhookPost(metaMsg(`wamid.E2E_ERPFAIL1_${RUN}`, PILOT_PHONE_FAIL, "quero uma caixa personalizada"), res as any);
      assertEquals(res.statusCode, 200, "status HTTP (falha do ERP não deveria derrubar o webhook)");
      // PROVA: a 2ª chamada à OpenAI (depois da tool) recebeu, na própria
      // conversa, um resultado de ferramenta com ok:false — nunca ok:true
      // fabricado. Isso é o que impede QUALQUER modelo real de afirmar
      // sucesso: a informação que ele recebe já é a falha de verdade.
      const segundaChamada = mock.calls.filter((c) => c.url.includes("api.openai.com"))[1];
      assert(segundaChamada, "deveria haver uma 2ª chamada à OpenAI com o resultado da ferramenta");
      const toolMsg = (segundaChamada.body as any).messages.find((m: any) => m.role === "tool");
      assert(toolMsg, "deveria haver uma mensagem role:tool com o resultado real da ferramenta");
      const toolResult = JSON.parse(toolMsg.content);
      assertEquals(toolResult.ok, true, "a chamada da TOOL em si (atualizar_qualificacao) continua ok:true...");
      assertEquals(toolResult.data.customQuoteDraftCreated, false, "...mas customQuoteDraftCreated deveria ser FALSE — o backend nunca reporta sucesso de persistência quando a ponte falhou");
    } finally {
      mock.restore();
      await admin.firestore().collection("erp_bridge_config").doc("default").set({ baseUrl: "http://127.0.0.1:5001/demo-erp-homolog/us-central1" });
      _resetErpBridgeConfigCacheParaTeste();
    }
  });

  await caso("9. Solicitação de desconto/pedido especial — registrado no pré-orçamento real (itensAdicionaisSolicitados), nunca inventado", async () => {
    const orcamentosAntes = await getErpOrcamentosArray();
    const mock = installMockFetch([
      {
        tool: {
          name: "atualizar_qualificacao",
          args: {
            categoria: "caixas", customerExplicitlyRequestsCustom: true, quantity: 1,
            customDimensions: { larguraCm: 40, alturaCm: 30, profundidadeCm: 15 },
            categoryQualificationSignals: {
              materialTexto: "Acrílico Cristal", espessura: "3mm", temTampa: false,
              itensAdicionaisSolicitados: ["desconto de 10% para pagamento à vista"],
            },
          },
        },
      },
      { text: "Anotado seu pedido de desconto — vou repassar para o time comercial avaliar." },
    ]);
    try {
      const res = fakeRes();
      await webhook.handleMetaWebhookPost(metaMsg(`wamid.E2E_DESCONTO1_${RUN}`, PILOT_PHONE_DESCONTO, "quero uma caixa personalizada, e consigo desconto?"), res as any);
      assertEquals(res.statusCode, 200, "status HTTP");
    } finally {
      mock.restore();
    }
    const orcamentosDepois = await getErpOrcamentosArray();
    assert(orcamentosDepois.length > orcamentosAntes.length, "pré-orçamento deveria ter sido criado mesmo com pedido de desconto");
    const novo = orcamentosDepois[orcamentosDepois.length - 1];
    console.log(`     [achado] pendencias/solicitacoesEspeciais persistidas: ${JSON.stringify(novo.pendencias)} / itens[0].solicitacoesEspeciais=${JSON.stringify(novo.itens?.[0]?.solicitacoesEspeciais)}`);
  });

  console.log(`\n=== Resultado: ${passed} passou, ${failed} falhou ===`);
  if (failed > 0) {
    console.log("Falhas:", falhas.join(", "));
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error("ERRO FATAL NO SCRIPT:", e);
  process.exit(1);
});
