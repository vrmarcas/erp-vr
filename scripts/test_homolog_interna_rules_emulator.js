#!/usr/bin/env node
/**
 * test_homolog_interna_rules_emulator.js — Implantação Controlada, Etapa 3
 * (2026-10-22), item "8. Teste essas regras no Firestore Emulator com
 * usuários Master, comercial e não autenticados."
 *
 * Testa a ENFORCEMENT real das firestore.rules (o mesmo arquivo que seria
 * publicado, sem nenhuma cópia/variante) para as coleções da Central de
 * Inteligência, usando o padrão já estabelecido nesta base (Fase 3.7H):
 * Admin SDK só para SEMEAR dados (ignora Rules por definição) — a
 * VERIFICAÇÃO de cada regra usa Auth Emulator real (custom token →
 * signInWithCustomToken) + chamada HTTP direta à API REST do Firestore
 * Emulator com o ID token resultante. Isso prova a regra de verdade, nunca
 * o Admin SDK.
 *
 * NUNCA toca em um projeto GCP real — recusa-se a rodar sem
 * FIRESTORE_EMULATOR_HOST/FIREBASE_AUTH_EMULATOR_HOST e sem um
 * GCLOUD_PROJECT começando com "demo-" (mesma disciplina de
 * seed_homolog_interna_minimal.js).
 *
 * Uso:
 *   firebase emulators:exec \
 *     --config firebase.homolog-interna.local-test.json \
 *     --project demo-erp-vrmarcas-cia-interna \
 *     "node scripts/test_homolog_interna_rules_emulator.js"
 */
'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error('⛔ RECUSADO — FIRESTORE_EMULATOR_HOST e FIREBASE_AUTH_EMULATOR_HOST precisam estar configurados. Este script só roda contra os Emulators, nunca contra um projeto GCP real.');
  process.exit(1);
}

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'demo-erp-vrmarcas-cia-interna';
if (!/^demo-/.test(PROJECT_ID)) {
  console.error('⛔ RECUSADO — GCLOUD_PROJECT ("' + PROJECT_ID + '") não começa com "demo-". Este script nunca roda contra um projectId que não seja claramente um emulador.');
  process.exit(1);
}

const admin = require('firebase-admin');
admin.initializeApp({ projectId: PROJECT_ID });

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST;

let passed = 0, failed = 0;
function check(desc, ok) {
  if (ok) { console.log('  ✅  ' + desc); passed++; }
  else { console.log('  ❌  ' + desc); failed++; }
}

function uniq(prefix) {
  return prefix + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

async function idTokenFor(uid) {
  const customToken = await admin.auth().createCustomToken(uid);
  const res = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: customToken, returnSecureToken: true }),
  });
  const body = await res.json();
  if (!body.idToken) throw new Error('Falha ao obter idToken para ' + uid + ': ' + JSON.stringify(body));
  return body.idToken;
}

async function restGet(docPath, idToken) {
  const headers = idToken ? { Authorization: `Bearer ${idToken}` } : {};
  const res = await fetch(`http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${docPath}`, { headers });
  return res.status;
}

async function restCreate(collectionPath, idToken, fields) {
  const headers = idToken ? { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
  const res = await fetch(`http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collectionPath}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ fields: fields || { probe: { booleanValue: true } } }),
  });
  return res.status;
}

async function criarUsuario(funcao) {
  const uid = uniq('uid_' + funcao);
  await admin.auth().createUser({ uid });
  await admin.auth().setCustomUserClaims(uid, { role: funcao });
  await admin.firestore().collection('erp_vr_usuarios').doc(uid).set({ uid, nome: 'Teste ' + funcao, funcao, ativo: 1 });
  return uid;
}

// GET: 200 = permitido a ler (documento existe e a regra permitiu).
//      403 = PERMISSION_DENIED (regra negou).
//      404 = documento não encontrado MAS a regra de leitura permitiu
//            (Firestore só retorna 404 depois de aprovar a leitura; se a
//            regra tivesse negado, o status seria 403, nunca 404) — por
//            isso todo cenário aqui semeia o documento antes de testar.
async function testarLeitura(label, docPath, esperado) {
  for (const [quem, idToken] of Object.entries(esperado)) {
    const status = await restGet(docPath, idToken.token);
    const ok = idToken.allow ? status === 200 : status === 403;
    check(`${label} — leitura por ${quem}: esperado ${idToken.allow ? 'PERMITIDO (200)' : 'NEGADO (403)'}, obtido HTTP ${status}`, ok);
  }
}

async function testarEscrita(label, collectionPath, tokens) {
  for (const [quem, idToken] of Object.entries(tokens)) {
    const status = await restCreate(collectionPath, idToken, {});
    check(`${label} — escrita direta (client) por ${quem}: esperado SEMPRE NEGADO (403), obtido HTTP ${status}`, status === 403);
  }
}

async function main() {
  console.log('\n' + '='.repeat(72));
  console.log(' test_homolog_interna_rules_emulator.js — projeto emulado: ' + PROJECT_ID);
  console.log('='.repeat(72) + '\n');

  console.log('── Semeando usuários Master/Comercial (Auth Emulator + erp_vr_usuarios) ──');
  const uidMaster = await criarUsuario('master');
  const uidComercial = await criarUsuario('comercial');
  const tokenMaster = await idTokenFor(uidMaster);
  const tokenComercial = await idTokenFor(uidComercial);
  console.log('  master uid=' + uidMaster + '  comercial uid=' + uidComercial + '\n');

  console.log('── Semeando um documento por coleção da Central (Admin SDK — ignora Rules, só para ter algo a ler) ──');
  const atendimentoId = uniq('atd_sec');
  await admin.firestore().collection('atendimentos').doc(atendimentoId).set({ id: atendimentoId, organizationId: 'org_teste', isTeste: true, nome: 'Fernanda (teste)', createdAt: Date.now() });
  const mensagemRef = admin.firestore().collection('atendimentos').doc(atendimentoId).collection('mensagens').doc();
  await mensagemRef.set({ id: mensagemRef.id, atendimentoId, actorType: 'valeria', text: 'Anotado: 5mm.', createdAt: Date.now() });
  await admin.firestore().collection('atendimentos_idem').doc('idem_teste').set({ criadoEm: Date.now() });
  await admin.firestore().collection('atendimentos_audit_log').doc('audit_teste').set({ criadoEm: Date.now() });
  await admin.firestore().collection('valeria_briefings').doc(atendimentoId).set({ atendimentoId, produto: 'Caixa', criadoEm: Date.now() });
  await admin.firestore().collection('valeria_feedback').doc('feedback_teste').set({ mensagemId: mensagemRef.id, resultado: 'adequada', autorUid: uidMaster, dataAvaliacao: Date.now() });
  await admin.firestore().collection('valeria_briefing_patch_log').doc('patch_teste').set({ atendimentoId, criadoEm: Date.now() });
  await admin.firestore().collection('valeria_feedback_classificacao').doc('classificacao_teste').set({ feedbackId: 'feedback_teste', criadoEm: Date.now() });
  await admin.firestore().collection('valeria_regression_case').doc('caso_teste').set({ criadoEm: Date.now() });
  await admin.firestore().collection('valeria_cia_sim_idem').doc('simidem_teste').set({ criadoEm: Date.now() });
  await admin.firestore().collection('valeria_cia_sim_ratelimit').doc('simratelimit_teste').set({ criadoEm: Date.now() });
  console.log('  11 documentos semeados.\n');

  console.log('── Leitura: erp_vr_usuarios (próprio doc vs. doc de outro usuário) ──');
  await testarLeitura('erp_vr_usuarios/{própriouid}', `erp_vr_usuarios/${uidMaster}`, {
    'Master (próprio doc)': { token: tokenMaster, allow: true },
  });
  await testarLeitura('erp_vr_usuarios/{outrouid}', `erp_vr_usuarios/${uidComercial}`, {
    'Master (lê doc de outro — permitido, é master)': { token: tokenMaster, allow: true },
    'Comercial (lê o PRÓPRIO doc)': { token: tokenComercial, allow: true },
    'Não autenticado': { token: null, allow: false },
  });
  await testarLeitura('erp_vr_usuarios/{outrouid} — comercial lendo doc de OUTRO uid', `erp_vr_usuarios/${uidMaster}`, {
    'Comercial (lê doc do Master — negado, não é o próprio nem é master)': { token: tokenComercial, allow: false },
  });

  console.log('\n── Leitura: coleções Central — só Master ──');
  const somenteMaster = [
    ['valeria_feedback', `valeria_feedback/feedback_teste`],
    ['valeria_briefing_patch_log', `valeria_briefing_patch_log/patch_teste`],
    ['valeria_feedback_classificacao', `valeria_feedback_classificacao/classificacao_teste`],
    ['valeria_regression_case', `valeria_regression_case/caso_teste`],
    ['valeria_cia_sim_idem', `valeria_cia_sim_idem/simidem_teste`],
    ['valeria_cia_sim_ratelimit', `valeria_cia_sim_ratelimit/simratelimit_teste`],
    ['atendimentos_audit_log', `atendimentos_audit_log/audit_teste`],
  ];
  for (const [label, path] of somenteMaster) {
    await testarLeitura(label, path, {
      'Master': { token: tokenMaster, allow: true },
      'Comercial': { token: tokenComercial, allow: false },
      'Não autenticado': { token: null, allow: false },
    });
  }

  console.log('\n── Leitura: coleções Central — Comercial e Master (Atendimentos/Briefings) ──');
  const comercialEMaster = [
    ['atendimentos', `atendimentos/${atendimentoId}`],
    ['atendimentos/mensagens', `atendimentos/${atendimentoId}/mensagens/${mensagemRef.id}`],
    ['valeria_briefings', `valeria_briefings/${atendimentoId}`],
  ];
  for (const [label, path] of comercialEMaster) {
    await testarLeitura(label, path, {
      'Master': { token: tokenMaster, allow: true },
      'Comercial': { token: tokenComercial, allow: true },
      'Não autenticado': { token: null, allow: false },
    });
  }

  console.log('\n── Leitura: atendimentos_idem — negado para TODOS, inclusive Master ──');
  await testarLeitura('atendimentos_idem', `atendimentos_idem/idem_teste`, {
    'Master (ainda assim negado — allow read: if false)': { token: tokenMaster, allow: false },
    'Comercial': { token: tokenComercial, allow: false },
    'Não autenticado': { token: null, allow: false },
  });

  console.log('\n── Escrita direta do client (sempre negada, para TODAS as coleções acima) ──');
  const todasAsColecoes = [
    'erp_vr_usuarios', 'valeria_feedback', 'valeria_briefing_patch_log', 'valeria_feedback_classificacao',
    'valeria_regression_case', 'valeria_cia_sim_idem', 'valeria_cia_sim_ratelimit', 'atendimentos_audit_log',
    'atendimentos', 'valeria_briefings', 'atendimentos_idem',
  ];
  for (const col of todasAsColecoes) {
    await testarEscrita(col, col, { 'Master': tokenMaster, 'Comercial': tokenComercial, 'Não autenticado': null });
  }

  console.log('\n' + '='.repeat(72));
  console.log(' RESULTADO: ' + passed + ' passed, ' + failed + ' failed');
  console.log('='.repeat(72));
  if (failed > 0) { console.log('\n❌ Regras de homologação interna NÃO estão corretas — ver falhas acima.\n'); process.exit(1); }
  console.log('\n✅ Todas as regras testadas se comportam exatamente como auditado em firestore.rules.\n');
}

main()
  .then(() => admin.app().delete())
  .catch((e) => { console.error('FALHA:', e); process.exit(1); });
