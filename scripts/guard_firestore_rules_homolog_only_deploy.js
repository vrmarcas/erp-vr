#!/usr/bin/env node
/**
 * guard_firestore_rules_homolog_only_deploy.js — rodada "Meta App Review,
 * conta de revisão restrita" (2026-12-07).
 *
 * Mesmo padrão de scripts/guard_hosting_homolog_only_deploy.js, aplicado a
 * Firestore Rules: o predeploy padrão do bloco "firestore" do
 * firebase.json principal é guard_deploy_branch.js (exige branch=master
 * sincronizada com origin/master) — incompatível com publicar só em
 * homolog sem fazer push. Este guard roda SÓ a partir de
 * firebase-firestore-rules-homolog.json (config dedicada, nunca o
 * firebase.json principal) e confirma programaticamente o projectId
 * resolvido pelo próprio Firebase CLI antes de permitir o deploy.
 *
 * Falha (exit 1) se:
 *   1. $GCLOUD_PROJECT não for recebido;
 *   2. $GCLOUD_PROJECT for "erp-vrmarcas" (produção);
 *   3. $GCLOUD_PROJECT não for EXATAMENTE "erp-vrmarcas-homolog".
 */
'use strict';

const HOMOLOG_PROJECT_ID = 'erp-vrmarcas-homolog';
const PRODUCTION_PROJECT_ID = 'erp-vrmarcas';

function fail(msg) {
  console.error('\n⛔ DEPLOY DE FIRESTORE RULES BLOQUEADO (guard de homologação) — ' + msg);
  console.error('   Este arquivo de config (firebase-firestore-rules-homolog.json) é EXCLUSIVO do projeto "' + HOMOLOG_PROJECT_ID + '".');
  console.error('   Rode com: firebase deploy --config firebase-firestore-rules-homolog.json --only firestore:rules --project ' + HOMOLOG_PROJECT_ID + '\n');
  process.exit(1);
}

const project = process.env.GCLOUD_PROJECT || '';

if (!project) {
  fail('variável de ambiente GCLOUD_PROJECT não foi recebida do Firebase CLI — não é possível confirmar o destino do deploy, então ele é recusado por segurança.');
}

if (project === PRODUCTION_PROJECT_ID) {
  fail('GCLOUD_PROJECT="' + project + '" é o projeto de PRODUÇÃO. firebase-firestore-rules-homolog.json nunca deve publicar em produção.');
}

if (project !== HOMOLOG_PROJECT_ID) {
  fail('GCLOUD_PROJECT="' + project + '" não é "' + HOMOLOG_PROJECT_ID + '". Passe --project ' + HOMOLOG_PROJECT_ID + ' explicitamente.');
}

console.log('✔ guard_firestore_rules_homolog_only_deploy: destino confirmado = ' + project + ' (homologação). Prosseguindo.');
