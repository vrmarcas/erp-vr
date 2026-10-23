#!/usr/bin/env node
/**
 * test_homolog_interna_master_claim_doc_scenarios.js — Implantação
 * Controlada, Etapa 4B (2026-10-23), seção 6.
 *
 * Testa getCallerVerificado/requireRole (functions/src/auth_helper.ts) e
 * requireMasterCaller (functions-valeria/src/cia_local_auth.ts) — as
 * MESMAS funções compiladas que as Cloud Functions reais chamam, nunca
 * uma reimplementação — contra as combinações de claim×documento que a
 * suíte já existente (central_inteligencia_security_firestore_emulator.test.ts)
 * não cobre isoladamente (ela cobre master-ok/comercial-bloqueado/
 * autorUid-forjado via ciaRegistrarFeedback ponta a ponta).
 *
 * Só emulador — recusa rodar sem FIRESTORE_EMULATOR_HOST/
 * FIREBASE_AUTH_EMULATOR_HOST.
 */
'use strict';
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error('⛔ RECUSADO — só roda contra os Emulators.');
  process.exit(1);
}

// functions/ e functions-valeria/ são codebases de deploy SEPARADAS, cada
// uma com seu PRÓPRIO node_modules/firebase-admin (functions-valeria/node_modules
// aqui é até um symlink para outro worktree) — duas instâncias de módulo
// distintas, cada uma com seu próprio registro de apps. Preciso inicializar
// as DUAS, resolvidas exatamente como auth_helper.js e cia_local_auth.js
// resolveriam internamente, senão a segunda vê "nenhum app default".
const path = require('path');
const adminFunctions = require(require.resolve('firebase-admin', { paths: [path.join(__dirname, '..', 'functions')] }));
const adminValeria = require(require.resolve('firebase-admin', { paths: [path.join(__dirname, '..', 'functions-valeria')] }));
adminFunctions.initializeApp({ projectId: 'erp-vrmarcas-cia-interna' });
if (adminValeria !== adminFunctions) adminValeria.initializeApp({ projectId: 'erp-vrmarcas-cia-interna' });
const admin = adminFunctions;
const { getCallerVerificado, requireRole } = require('../functions/lib/auth_helper');
const { requireMasterCaller } = require('../functions-valeria/lib/cia_local_auth');

let passed = 0, failed = 0;
function check(desc, ok) {
  if (ok) { console.log('  ✅ ' + desc); passed++; }
  else { console.log('  ❌ ' + desc); failed++; }
}
function uniq(p) { return p + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8); }

async function esperaRejeicao(promessa, codigoEsperado) {
  try {
    await promessa;
    return { rejeitou: false };
  } catch (e) {
    return { rejeitou: true, code: e.code };
  }
}

async function main() {
  console.log('\n' + '='.repeat(72));
  console.log(' Cenários de autorização Master — claim × erp_vr_usuarios (seção 6)');
  console.log('='.repeat(72) + '\n');

  // ── 1. Master correto autentica ──────────────────────────────────────────
  const uidMasterOk = uniq('uid_master_ok');
  await admin.firestore().collection('erp_vr_usuarios').doc(uidMasterOk).set({ uid: uidMasterOk, funcao: 'master', ativo: 1 });
  const ctxMasterOk = { auth: { uid: uidMasterOk, token: { role: 'master' } } };
  const r1a = await getCallerVerificado(ctxMasterOk);
  check('1. Master correto (claim=master + doc ativo/master) → getCallerVerificado resolve {uid, role:master}', r1a.role === 'master' && r1a.uid === uidMasterOk);
  const r1b = await requireMasterCaller(ctxMasterOk);
  check('1. Master correto → requireMasterCaller resolve sem lançar', r1b.uid === uidMasterOk);

  // ── 2. Claim diz master, mas NÃO existe erp_vr_usuarios/{uid} ────────────
  const uidSemDoc = uniq('uid_sem_doc');
  const ctxSemDoc = { auth: { uid: uidSemDoc, token: { role: 'master' } } };
  const e2a = await esperaRejeicao(getCallerVerificado(ctxSemDoc));
  check('2. Claim=master SEM documento erp_vr_usuarios → getCallerVerificado REJEITA (permission-denied)', e2a.rejeitou && e2a.code === 'permission-denied');
  const e2b = await esperaRejeicao(requireMasterCaller(ctxSemDoc));
  check('2. Claim=master SEM documento → requireMasterCaller REJEITA (permission-denied)', e2b.rejeitou && e2b.code === 'permission-denied');

  // ── 3. Documento existe (master, ativo), mas claim AUSENTE no token ──────
  const uidSemClaim = uniq('uid_sem_claim');
  await admin.firestore().collection('erp_vr_usuarios').doc(uidSemClaim).set({ uid: uidSemClaim, funcao: 'master', ativo: 1 });
  const ctxSemClaim = { auth: { uid: uidSemClaim, token: {} } };
  const e3a = await esperaRejeicao(getCallerVerificado(ctxSemClaim));
  check('3. Documento master/ativo, SEM claim no token → getCallerVerificado REJEITA (permission-denied)', e3a.rejeitou && e3a.code === 'permission-denied');
  const e3b = await esperaRejeicao(requireMasterCaller(ctxSemClaim));
  check('3. Documento master/ativo, SEM claim → requireMasterCaller REJEITA (permission-denied)', e3b.rejeitou && e3b.code === 'permission-denied');

  // ── 4. Comercial é bloqueado na Central (requireMasterCaller e requireRole) ─
  const uidComercial = uniq('uid_comercial');
  await admin.firestore().collection('erp_vr_usuarios').doc(uidComercial).set({ uid: uidComercial, funcao: 'comercial', ativo: 1 });
  const ctxComercial = { auth: { uid: uidComercial, token: { role: 'comercial' } } };
  const e4a = await esperaRejeicao(requireMasterCaller(ctxComercial));
  check('4. Comercial (claim+doc corretos, mas não é master) → requireMasterCaller REJEITA (permission-denied)', e4a.rejeitou && e4a.code === 'permission-denied');
  const callerComercial = await getCallerVerificado(ctxComercial);
  let rejeitouRequireRole = false, codeRequireRole = null;
  try { requireRole(callerComercial, [], 'avaliar respostas da Valéria'); } catch (e) { rejeitouRequireRole = true; codeRequireRole = e.code; }
  check('4. Comercial → requireRole(caller, [], "avaliar respostas") (mesma regra de ciaRegistrarFeedback) REJEITA', rejeitouRequireRole && codeRequireRole === 'permission-denied');

  // ── 5. Conta recém-criada sem NENHUMA autorização (self-signup simulado) ──
  const uidRecemCriada = uniq('uid_recem_criada');
  // Nenhum doc erp_vr_usuarios, nenhum claim — exatamente o estado de quem
  // se autocadastrou pela API REST do Firebase Auth sem nunca passar por
  // um Master que concedesse acesso.
  const ctxRecemCriada = { auth: { uid: uidRecemCriada, token: {} } };
  const e5a = await esperaRejeicao(getCallerVerificado(ctxRecemCriada));
  check('5. Conta recém-criada (sem claim, sem doc) → getCallerVerificado REJEITA (permission-denied)', e5a.rejeitou && e5a.code === 'permission-denied');
  const e5b = await esperaRejeicao(requireMasterCaller(ctxRecemCriada));
  check('5. Conta recém-criada → requireMasterCaller REJEITA (permission-denied)', e5b.rejeitou && e5b.code === 'permission-denied');

  // ── Bônus — conta DESATIVADA (ativo:0), claim e doc "master" ─────────────
  const uidDesativado = uniq('uid_desativado');
  await admin.firestore().collection('erp_vr_usuarios').doc(uidDesativado).set({ uid: uidDesativado, funcao: 'master', ativo: 0 });
  const ctxDesativado = { auth: { uid: uidDesativado, token: { role: 'master' } } };
  const eBonus = await esperaRejeicao(getCallerVerificado(ctxDesativado));
  check('Bônus — Master com conta desativada (ativo:0) → getCallerVerificado REJEITA (permission-denied)', eBonus.rejeitou && eBonus.code === 'permission-denied');

  // ── Bônus — divergência claim≠doc (claim=master, doc=comercial) ──────────
  const uidDivergente = uniq('uid_divergente');
  await admin.firestore().collection('erp_vr_usuarios').doc(uidDivergente).set({ uid: uidDivergente, funcao: 'comercial', ativo: 1 });
  const ctxDivergente = { auth: { uid: uidDivergente, token: { role: 'master' } } };
  const eBonus2 = await esperaRejeicao(getCallerVerificado(ctxDivergente));
  check('Bônus — claim=master MAS doc.funcao=comercial (divergência) → getCallerVerificado REJEITA (permission-denied)', eBonus2.rejeitou && eBonus2.code === 'permission-denied');

  console.log('\n' + '='.repeat(72));
  console.log(' RESULTADO: ' + passed + ' passed, ' + failed + ' failed');
  console.log('='.repeat(72) + '\n');
  await admin.app().delete();
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error('FALHA:', e); process.exit(1); });
