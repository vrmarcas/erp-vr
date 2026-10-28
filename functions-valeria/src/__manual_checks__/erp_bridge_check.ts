/**
 * erp_bridge_check.ts — verificação manual da ponte Central↔ERP (2026-10-28).
 *
 * Roda contra DOIS Firestore Emulators simultâneos: o da Central
 * (projeto demo-erp-vrmarcas-bridge, FIRESTORE_EMULATOR_HOST) e, via
 * HTTP real (fetch, nunca admin SDK), o Functions Emulator do ERP
 * (go-live/functions_local_test_9l, porta 5001) — prova de ponta a
 * ponta real, não só unitária.
 */
import * as admin from "firebase-admin";

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-erp-vrmarcas-bridge";
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });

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

function telSintetico(): string {
  return `55119${Math.floor(10000000 + Math.random() * 89999999)}`;
}

async function main() {
  console.log("=== Ponte Central↔ERP — verificação manual (dois Firestore Emulators + Functions Emulator do ERP real) ===\n");

  const { identificarClienteViaErp, prepararRascunhoVitreViaErp, prepararRascunhoPersonalizadoViaErp } = await import("../erp_bridge_orchestrator");
  const { consultarClientePorTelefoneNoErp, buscarCatalogoVitreNoErp } = await import("../erp_bridge_client");
  const { emptyTechnicalBriefing } = await import("../technical_briefing");
  const { fsWrite } = await import("../kv_store");

  // Rodada "ajustes finais" (2026-10-28) — ACHADO: este script nunca
  // seedava `erp_bridge_config/default` (baseUrl) nem a env var do
  // secret, dependendo silenciosamente de outro script já ter deixado
  // esse estado no mesmo Firestore Emulator de longa duração. Corrigido
  // para ser autossuficiente — mesmo contrato de webhook_e2e_check.ts.
  process.env.ERP_BRIDGE_SECRET = process.env.ERP_BRIDGE_SECRET || "erp_bridge_check_secret_sintetico";
  await admin.firestore().collection("erp_bridge_config").doc("default").set({
    baseUrl: "http://127.0.0.1:5001/demo-erp-homolog/us-central1",
  });

  // Mesmo padrão de seed real já usado por
  // meta_custom_quote_orchestrator_firestore_emulator.test.ts (Fase 3.6D)
  // — preço REAL (pricing.ts/quote_core.ts), nunca inventado aqui.
  async function seedErpConfigCentral(): Promise<void> {
    await fsWrite("erp_config", {
      financeiro: { overhead: 41.16, vrml: 20, impostos: 0 },
      materiais: [{ nome: "Acrílico Cristal 3mm", rsm2: 150, comp: 200, larg: 300, custo: 9000 }],
    });
  }
  function caixaBriefingPronto(overrides: Record<string, unknown> = {}) {
    return {
      ...emptyTechnicalBriefing(), categoriaComercial: "caixa" as const, productId: "Caixa",
      dimensions: { larguraMm: 400, alturaMm: 300, profundidadeMm: 150 },
      thicknessMm: 3, materialId: "cfg_0", quantity: 2, ...overrides,
    };
  }

  console.log("1. Identidade (client lookup/provisório real no ERP)\n");

  await caso("1a. Cliente já existente no ERP real — identificado via bridge", async () => {
    const r = await identificarClienteViaErp("+5511966665555", "atd_bridge_1a");
    assertEquals(r.status, "cliente_oficial_unico", "status");
    if (r.status === "cliente_oficial_unico") assertEquals(r.clienteId, "c_bridge_1", "clienteId");
  });

  await caso("1b. Cliente novo — cadastro provisório criado via bridge (nunca erp_vr/clientes)", async () => {
    const tel = telSintetico();
    const r = await identificarClienteViaErp(tel, "atd_bridge_1b");
    assertEquals(r.status, "cliente_provisorio", "status");
  });

  console.log("\n2. Catálogo + rascunho Vitre pronto (via Functions Emulator real do ERP)\n");

  await caso("2a. Busca catálogo real via bridge — encontra o produto semeado", async () => {
    const r = await buscarCatalogoVitreNoErp({ q: "Placa Pronta Ponte" });
    assert(r.ok, "resposta ok");
    assert(r.produtos.some((p) => p.sku === "SKU-BRIDGE-1"), "deveria encontrar SKU-BRIDGE-1");
  });

  await caso("2b. Cria rascunho Vitre REAL no ERP via bridge", async () => {
    const atd = `atd_bridge_2b_${Date.now()}`;
    const r = await prepararRascunhoVitreViaErp({
      conversationId: atd, organizationId: "org_bridge_teste", clienteNome: "Cliente Bridge Vitre",
      requestId: `req_${atd}`, itens: [{ sku: "SKU-BRIDGE-1", qtd: 2 }], clienteTel: "+5511966665555",
    });
    assertEquals(r.outcome, "DRAFT_CREATED_PENDING_REVIEW", "outcome");
    assert(r.orcamentoId, "deveria retornar orcamentoId real");
  });

  console.log("\n3. Rascunho personalizado (reaproveita executeCalculateQuote real; persiste no ERP via bridge)\n");

  await caso("3a. Troféu — sempre handoff humano, nunca cria rascunho (nem local nem no ERP)", async () => {
    const atd = `atd_bridge_${Date.now()}_from`;
    const context = { conversationId: `pn_bridge__${atd}`, organizationId: "org_bridge_teste", phoneNumberId: "pn_bridge", from: atd };
    const briefing = { ...emptyTechnicalBriefing(), categoriaComercial: "trofeu" as const };
    const r = await prepararRascunhoPersonalizadoViaErp(context, briefing, "trofeu", { clienteOficialId: null, clienteProvisorioId: null }, "Cliente Bridge Trofeu", "+5511900000000", { isTest: true });
    assertEquals(r.outcome, "ALWAYS_HUMAN_TROFEU", "outcome");
    assertEquals(r.orcamentoId, null, "nunca cria orçamento para troféu");
  });

  await caso("3b. Briefing incompleto (sem dimensões/material) — nunca cria rascunho, pede mais informação", async () => {
    const atd = `atd_bridge_${Date.now()}_from2`;
    const context = { conversationId: `pn_bridge__${atd}`, organizationId: "org_bridge_teste", phoneNumberId: "pn_bridge", from: atd };
    const briefing = { ...emptyTechnicalBriefing(), categoriaComercial: "placa" as const };
    const r = await prepararRascunhoPersonalizadoViaErp(context, briefing, "placa", { clienteOficialId: null, clienteProvisorioId: null }, "Cliente Bridge Placa Incompleta", "+5511900000001", { isTest: true });
    assert(r.outcome !== "DRAFT_CREATED_PENDING_REVIEW", "nunca deveria criar rascunho com briefing incompleto");
    assertEquals(r.orcamentoId, null, "nunca cria orçamento");
  });

  await caso("3c. Caixa com briefing COMPLETO — preço REAL calculado (quote_core/pricing.ts), rascunho persistido no ERP real", async () => {
    await seedErpConfigCentral();
    const telCliente = "55169" + String(Date.now()).slice(-8);
    const { phoneNumberId, from, conversationId: _c, organizationId } = { phoneNumberId: "123", from: telCliente, conversationId: "", organizationId: "org_bridge_teste" };
    const context = { conversationId: `${phoneNumberId}__${from}`, organizationId, phoneNumberId, from };
    const r = await prepararRascunhoPersonalizadoViaErp(context, caixaBriefingPronto(), "caixa", { clienteOficialId: null, clienteProvisorioId: null }, "Cliente Bridge Caixa Completa", "+" + telCliente, { isTest: false });
    assertEquals(r.outcome, "DRAFT_CREATED_PENDING_REVIEW", "outcome");
    assert(r.orcamentoId, "deveria retornar orcamentoId real do ERP");
  });

  await caso("3d. Idempotência — mesma simulação (mesmo simulationId) não cria um segundo registro no ERP", async () => {
    await seedErpConfigCentral();
    const telCliente = "55169" + String(Date.now()).slice(-8);
    const context = { conversationId: `123__${telCliente}`, organizationId: "org_bridge_teste", phoneNumberId: "123", from: telCliente };
    const r1 = await prepararRascunhoPersonalizadoViaErp(context, caixaBriefingPronto(), "caixa", { clienteOficialId: null, clienteProvisorioId: null }, "Cliente Bridge Idem", "+" + telCliente, { isTest: false });
    const r2 = await prepararRascunhoPersonalizadoViaErp(context, caixaBriefingPronto(), "caixa", { clienteOficialId: null, clienteProvisorioId: null }, "Cliente Bridge Idem", "+" + telCliente, { isTest: false });
    assertEquals(r1.orcamentoId, r2.orcamentoId, "mesmo id nas duas chamadas (mesma simulação)");
  });

  console.log("\n4. Atendimento misto (Vitre + personalizado no MESMO atendimento) e bloqueio pós-revisão\n");

  await caso("4. Atendimento misto — 1 cliente, 1 atendimento, Vitre + personalizado vinculados ao mesmo atendimentoId real", async () => {
    await seedErpConfigCentral();
    const telCliente = "55169" + String(Date.now()).slice(-8);
    const context = { conversationId: `123__${telCliente}`, organizationId: "org_bridge_teste", phoneNumberId: "123", from: telCliente };

    const rPers = await prepararRascunhoPersonalizadoViaErp(context, caixaBriefingPronto(), "caixa", { clienteOficialId: null, clienteProvisorioId: null }, "Cliente Bridge Misto", "+" + telCliente, { isTest: false });
    assertEquals(rPers.outcome, "DRAFT_CREATED_PENDING_REVIEW", "personalizado criado");
    const atendimentoReal = rPers.atendimentoId!;

    const rVitre = await prepararRascunhoVitreViaErp({
      conversationId: atendimentoReal, organizationId: "org_bridge_teste", clienteNome: "Cliente Bridge Misto",
      requestId: `req_misto_${Date.now()}`, itens: [{ sku: "SKU-BRIDGE-1", qtd: 1 }], clienteTel: "+" + telCliente,
    });
    assertEquals(rVitre.outcome, "DRAFT_CREATED_PENDING_REVIEW", "vitre criado no MESMO atendimento");
    assertEquals(rVitre.atendimentoId, atendimentoReal, "mesmo atendimentoId real para as duas modalidades");
  });

  await caso("5. Bloqueio pós-revisão — Valéria NUNCA sobrescreve um atendimento já REVISADO pelo vendedor", async () => {
    // Assume + conclui a revisão diretamente no ERP (mesmas Cloud
    // Functions reais que o vendedor usa, Etapas 9I/9L) antes de a
    // Central tentar escrever de novo.
    const atd = `atd_bridge_revisado_${Date.now()}`;
    async function tokenParaComercial(): Promise<string> {
      const resp = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "vendedor.bridge@local.demo", password: "senha123456", returnSecureToken: true }),
      });
      return (await resp.json()).idToken;
    }
    const token = await tokenParaComercial();
    async function chamarOnCall(fn: string, data: unknown) {
      const r = await fetch(`http://127.0.0.1:5001/demo-erp-homolog/us-central1/${fn}`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ data }),
      });
      return { status: r.status, json: await r.json() };
    }
    const assumir = await chamarOnCall("vendedorAssumirRevisaoPreOrcamento", { atendimentoId: atd });
    assertEquals(assumir.status, 200, "assumir deveria funcionar (usuário já semeado no ERP)");
    const concluir = await chamarOnCall("vendedorConcluirRevisaoPreOrcamento", { atendimentoId: atd });
    assertEquals(concluir.status, 200, "concluir deveria funcionar");

    const rVitre = await prepararRascunhoVitreViaErp({
      conversationId: atd, organizationId: "org_bridge_teste", clienteNome: "Cliente Pós-Revisão",
      requestId: `req_posrev_${Date.now()}`, itens: [{ sku: "SKU-BRIDGE-1", qtd: 1 }],
    });
    assertEquals(rVitre.outcome, "BRIDGE_UNAVAILABLE", "ERP deveria recusar (409 PENDING_HUMAN_REVIEW) — bridge reporta indisponível, nunca cria o rascunho");
  });

  console.log(`\n=== Resultado: ${passed} passou, ${failed} falhou ===`);
  if (failed > 0) {
    console.log("Falhas:", falhas.join(", "));
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => { console.error("ERRO FATAL NO SCRIPT:", e); process.exit(1); });
