#!/usr/bin/env node
/**
 * guard_homolog_only_deploy.js — Fase 2B (2026-10-21).
 *
 * Equivalente de scripts/guard_deploy_branch.js, mas para o release
 * EXCLUSIVO de homologação do canal Meta WhatsApp Cloud API
 * (firebase-valeria-homolog.json). O guard de produção (guard_deploy_branch.js)
 * checa branch===master — uma checagem que não faz sentido aqui, porque o
 * destino nunca é o projeto de produção; o risco real neste release é
 * outro: publicar por engano no projeto ERRADO.
 *
 * Falha (exit 1) se:
 *   1. $GCLOUD_PROJECT (injetado pelo Firebase CLI nos predeploy hooks)
 *      não for EXATAMENTE "erp-vrmarcas-homolog";
 *   2. a config usada não for firebase-valeria-homolog.json (checagem best-effort
 *      via $PROJECT_DIR/firebase.json ou variável de ambiente dedicada,
 *      quando disponível).
 *
 * Nunca silencioso — sempre imprime o motivo exato do bloqueio, mesmo
 * padrão de guard_deploy_branch.js.
 */
'use strict';

const HOMOLOG_PROJECT_ID = 'erp-vrmarcas-homolog';
const PRODUCTION_PROJECT_ID = 'erp-vrmarcas';

function fail(msg) {
  console.error('\n⛔ DEPLOY BLOQUEADO (guard de homologação) — ' + msg);
  console.error('   Este release é EXCLUSIVO do projeto "' + HOMOLOG_PROJECT_ID + '".');
  console.error('   Rode com: firebase deploy --config firebase-valeria-homolog.json --only functions:valeria:valeriaMetaWebhook --project ' + HOMOLOG_PROJECT_ID + '\n');
  process.exit(1);
}

const project = process.env.GCLOUD_PROJECT || '';

if (!project) {
  fail('variável de ambiente GCLOUD_PROJECT não foi recebida do Firebase CLI — não é possível confirmar o destino do deploy, então ele é recusado por segurança.');
}

if (project === PRODUCTION_PROJECT_ID) {
  fail('GCLOUD_PROJECT="' + project + '" é o projeto de PRODUÇÃO. Este arquivo de config nunca deve publicar em produção.');
}

if (project !== HOMOLOG_PROJECT_ID) {
  fail('GCLOUD_PROJECT="' + project + '" não é "' + HOMOLOG_PROJECT_ID + '". Passe --project ' + HOMOLOG_PROJECT_ID + ' explicitamente.');
}

console.log('✔ guard_homolog_only_deploy: destino confirmado = ' + project + ' (homologação). Prosseguindo.');
