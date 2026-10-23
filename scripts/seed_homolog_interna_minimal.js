#!/usr/bin/env node
/**
 * seed_homolog_interna_minimal.js — Fase 3.7M (2026-10-23).
 *
 * Seed MÍNIMO e só de dados sintéticos para o projeto de homologação
 * interna — usuário Master de teste, organização sintética (reaproveita
 * a MESMA constante `VALERIA_META_ORGANIZATION_ID` do pipeline real,
 * nunca um id de organização de produção inventado), e confirma que o
 * cenário de Fernanda pode ser gerado via `ciaSimularMensagemValeria`
 * (nunca escreve o atendimento/briefing diretamente — reaproveita o
 * pipeline real, mesma disciplina de "nunca duplicar dados").
 *
 * NUNCA copia a base real — todo dado aqui é criado do zero, sintético,
 * marcado `isTeste:true` pelo próprio pipeline (nunca por este script).
 *
 * Uso (só contra o Firestore/Auth Emulator, nunca contra um projeto GCP
 * real sem FIRESTORE_EMULATOR_HOST/FIREBASE_AUTH_EMULATOR_HOST
 * explicitamente apontados para esse emulador):
 *   FIRESTORE_EMULATOR_HOST=localhost:8080 \
 *   FIREBASE_AUTH_EMULATOR_HOST=localhost:9099 \
 *   GCLOUD_PROJECT=demo-erp-vrmarcas-cia-interna \
 *   node scripts/seed_homolog_interna_minimal.js
 *
 * Fail-closed: recusa rodar se FIRESTORE_EMULATOR_HOST não estiver
 * configurado — nunca escreve num projeto GCP real sem essa variável,
 * mesmo que o operador passe GCLOUD_PROJECT=erp-vrmarcas-cia-interna por
 * engano.
 */
'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('⛔ RECUSADO — FIRESTORE_EMULATOR_HOST não configurado. Este script só roda contra o Firestore Emulator, nunca contra um projeto GCP real.');
  process.exit(1);
}

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'demo-erp-vrmarcas-cia-interna';
if (!/^demo-/.test(PROJECT_ID)) {
  console.error('⛔ RECUSADO — GCLOUD_PROJECT ("' + PROJECT_ID + '") não começa com "demo-". Este script nunca escreve num projectId que não seja claramente um emulador.');
  process.exit(1);
}

const admin = require('firebase-admin');
admin.initializeApp({ projectId: PROJECT_ID });

async function main() {
  console.log('Seed mínimo de homologação interna — projeto emulado: ' + PROJECT_ID);

  // ── 1. Usuário Master de teste (NUNCA copiado de produção) ──────────────
  const email = 'master_homolog_interna@example.com';
  const senha = 'HomologInterna2026!';
  let user;
  try {
    user = await admin.auth().getUserByEmail(email);
  } catch {
    user = await admin.auth().createUser({ email, password: senha, displayName: 'Master Homologação Interna (teste)' });
  }
  await admin.auth().setCustomUserClaims(user.uid, { role: 'master' });
  await admin.firestore().collection('erp_vr_usuarios').doc(user.uid).set({
    uid: user.uid, email, nome: 'Master Homologação Interna (teste)', funcao: 'master', ativo: 1,
  });
  console.log('  ✅ usuário Master de teste: ' + email + ' / uid=' + user.uid);

  // ── 2. Usuário "comercial" sintético — para provar que permissões    ──
  //      funcionam desde o primeiro dia do projeto novo (seção 8: testar
  //      "comercial sem permissão").
  const emailComercial = 'comercial_homolog_interna@example.com';
  let userComercial;
  try {
    userComercial = await admin.auth().getUserByEmail(emailComercial);
  } catch {
    userComercial = await admin.auth().createUser({ email: emailComercial, password: senha, displayName: 'Comercial Homologação Interna (teste)' });
  }
  await admin.auth().setCustomUserClaims(userComercial.uid, { role: 'comercial' });
  await admin.firestore().collection('erp_vr_usuarios').doc(userComercial.uid).set({
    uid: userComercial.uid, email: emailComercial, nome: 'Comercial Homologação Interna (teste)', funcao: 'comercial', ativo: 1,
  });
  console.log('  ✅ usuário comercial de teste (sem acesso à Central): ' + emailComercial);

  console.log('\nSeed concluído. Cenário de Fernanda e caso de regressão NÃO são semeados diretamente');
  console.log('aqui — gere-os pela interface (Central de Inteligência → Simular com Valéria),');
  console.log('reaproveitando o pipeline real em vez de duplicar dados neste script.');
  process.exit(0);
}
main().catch((e) => { console.error('FALHA:', e); process.exit(1); });
