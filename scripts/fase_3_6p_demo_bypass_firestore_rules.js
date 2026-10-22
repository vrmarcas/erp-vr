/**
 * fase_3_6p_demo_bypass_firestore_rules.js — Fase 3.6P (2026-10-22).
 *
 * Demonstra o teste obrigatório #10 ("tentativa de contornar a Cloud
 * Function via Firestore direto") usando o SDK CLIENTE real (REST da
 * Identity Toolkit + REST do Firestore), nunca o Admin SDK — Admin SDK
 * sempre ignora Firestore Security Rules por design, então nenhum teste
 * baseado nele prova nada sobre bypass real.
 *
 * Só roda contra o Firestore/Auth Emulator local (localhost:9099/8080),
 * nunca produção — confirma isso antes de qualquer escrita.
 *
 * Uso: node scripts/fase_3_6p_demo_bypass_firestore_rules.js
 * (com `firebase emulators:start --only firestore,auth --project demo-erp-homolog`
 * já rodando e `node scripts/e2e_clean_env.js reset` já seedado)
 */
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
const PROJECT_ID = "demo-erp-homolog";
const SENHA_PADRAO = "FaseF2026Clean!";

if (!AUTH_HOST.startsWith("127.0.0.1") && !AUTH_HOST.startsWith("localhost")) {
  console.error("RECUSADO — AUTH_HOST não aponta para localhost:", AUTH_HOST);
  process.exit(1);
}
if (!FIRESTORE_HOST.startsWith("127.0.0.1") && !FIRESTORE_HOST.startsWith("localhost")) {
  console.error("RECUSADO — FIRESTORE_HOST não aponta para localhost:", FIRESTORE_HOST);
  process.exit(1);
}

async function signIn(email) {
  const res = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: SENHA_PADRAO, returnSecureToken: true }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`login falhou para ${email}: ${JSON.stringify(data)}`);
  return data.idToken;
}

async function readOrcamentosDoc(idToken) {
  const url = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents/erp_vr/orcamentos`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${idToken}` } });
  if (res.status === 404) return { exists: false, raw: null };
  const data = await res.json();
  if (!res.ok) return { exists: false, error: data };
  const raw = data.fields && data.fields.data ? data.fields.data.stringValue : null;
  return { exists: true, raw };
}

async function writeOrcamentosDocRaw(idToken, jsonString) {
  const url = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents/erp_vr/orcamentos`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      fields: {
        data: { stringValue: jsonString },
        ts: { integerValue: String(Date.now()) },
      },
    }),
  });
  const data = await res.json();
  return { status: res.status, ok: res.ok, data };
}

async function main() {
  console.log("=== Fase 3.6P — demonstração do teste #10 (bypass das Firestore Rules) ===\n");

  // 1. Login como Comercial (role com permissão real de escrita em orcamentos).
  const idTokenComercial = await signIn("e2e_fasef_20260805_comercial@example.com");
  console.log("✓ login comercial ok");

  // 2. Seedar um pré-orçamento Valéria com revisaoPendente:true (via o MESMO
  // token comercial — Rules já permitem a Comercial escrever o documento
  // inteiro, então isto também já demonstra parte do problema).
  const orcId = "orc_bypass_demo_" + Date.now();
  const orcPendente = {
    id: orcId, n: 1, num: "000777", nomeCliente: "[TESTE] Bypass Demo", cliente: "[TESTE] Bypass Demo",
    telCliente: "5511900000000", total: 999, totalCost: 999, status: "aguardando",
    revisaoPendente: true, origem: "valeria", marca: "vr", isTest: true,
  };
  const seedResult = await writeOrcamentosDocRaw(idTokenComercial, JSON.stringify([orcPendente]));
  console.log(`✓ seed do pré-orçamento pendente: HTTP ${seedResult.status}`);
  if (!seedResult.ok) {
    console.error("FALHA ao seedar — não é possível continuar a demonstração:", JSON.stringify(seedResult.data));
    process.exit(1);
  }

  // 3. TENTATIVA DE BYPASS: sobrescrever o MESMO documento, direto via
  // Firestore REST (nunca passando por orcAprovarValeria), setando
  // status:"aprovado" + revisaoPendente:false — exatamente o que as novas
  // Cloud Functions da Fase 3.6P deveriam ser a ÚNICA forma de fazer.
  const orcBypassado = { ...orcPendente, status: "aprovado", revisaoPendente: false, aprovadoPorUid: "BYPASS_DIRETO_NUNCA_PASSOU_PELA_CLOUD_FUNCTION" };
  const bypassResult = await writeOrcamentosDocRaw(idTokenComercial, JSON.stringify([orcBypassado]));
  console.log(`\n>>> TENTATIVA DE BYPASS (Comercial, escrita direta): HTTP ${bypassResult.status}`);
  if (bypassResult.ok) {
    console.log("    ⚠️  RESULTADO: BYPASS BEM-SUCEDIDO — a escrita direta foi aceita pelas Firestore Rules.");
    console.log("    As Rules atuais (`allow write: if isComercial() && docId == 'orcamentos'`) permitem");
    console.log("    sobrescrever o documento INTEIRO, incluindo campos que as novas Cloud Functions");
    console.log("    (orcAprovarValeria/orcMarcarRevisadoValeria) deveriam controlar com exclusividade.");
  } else {
    console.log("    RESULTADO: bypass bloqueado —", JSON.stringify(bypassResult.data));
  }

  // 4. Confirma a leitura final — o documento realmente ficou com o status indevido?
  const final = await readOrcamentosDoc(idTokenComercial);
  const listaFinal = final.raw ? JSON.parse(final.raw) : [];
  const orcFinal = listaFinal.find((o) => o.id === orcId);
  console.log(`\n>>> Estado final do orçamento após a tentativa de bypass: status="${orcFinal && orcFinal.status}" revisaoPendente=${orcFinal && orcFinal.revisaoPendente}`);

  // 5. Controle negativo — mesmo teste com role SEM permissão (produção) —
  // deve ser REJEITADO pelas Rules, confirmando que o controle de ROLE
  // (ainda que não de campo/transição) funciona.
  console.log("\n=== Controle negativo: mesma tentativa com role SEM permissão (Produção) ===");
  const idTokenProducao = await signIn("e2e_fasef_20260805_producao@example.com");
  const bypassProducao = await writeOrcamentosDocRaw(idTokenProducao, JSON.stringify([orcBypassado]));
  console.log(`>>> Tentativa de escrita direta por Produção: HTTP ${bypassProducao.status}`);
  console.log(bypassProducao.ok ? "    ⚠️  INESPERADO: Produção conseguiu escrever (não deveria)." : "    ✓ Esperado: rejeitado — Rules controlam ROLE corretamente, só não controlam TRANSIÇÃO.");

  console.log("\n=== Controle negativo: tentativa SEM autenticação (sem Authorization header) ===");
  const urlSemAuth = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents/erp_vr/orcamentos`;
  const resSemAuth = await fetch(urlSemAuth, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields: { data: { stringValue: JSON.stringify([orcBypassado]) }, ts: { integerValue: String(Date.now()) } } }),
  });
  console.log(`>>> Tentativa de escrita direta SEM autenticação: HTTP ${resSemAuth.status}`);
  console.log(resSemAuth.ok ? "    ⚠️  INESPERADO: sem auth conseguiu escrever (não deveria)." : "    ✓ Esperado: rejeitado.");

  console.log("\n=== CONCLUSÃO ===");
  console.log("A proteção de backend (Cloud Functions) é REAL e funciona para quem a usa.");
  console.log("Mas NÃO impede um cliente Comercial autenticado de escrever DIRETO no Firestore,");
  console.log("contornando toda a validação (revisaoPendente/status/concorrência/idempotência/auditoria).");
  console.log("Fechar isso de verdade exige `allow write: if false` em erp_vr/orcamentos + migrar");
  console.log("TODAS as mutações (humanas e da Valéria) para Cloud Functions — mudança estrutural");
  console.log("ampla, não executada nesta fase (ver relatório da Fase 3.6P, seção 5/9).");
}

main().catch((e) => { console.error("ERRO:", e); process.exit(1); });
