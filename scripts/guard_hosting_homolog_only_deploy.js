#!/usr/bin/env node
/**
 * guard_hosting_homolog_only_deploy.js — rodada "fechamento de segurança e
 * deploy coordenado em homologação" (2026-12-04).
 *
 * Achado real desta rodada: o Hosting deste repositório (firebase.json,
 * bloco "hosting") só tem o predeploy guard_deploy_branch.js — que checa
 * branch===master e sincronismo com origin/master, mas NUNCA confere o
 * projectId de destino. Isso significa que `firebase deploy --only
 * hosting` SEM `--project` (ou com `--project` errado) publicaria
 * silenciosamente no projeto resolvido pelo alias "default" do
 * .firebaserc deste repo — que é "erp-vrmarcas" (PRODUÇÃO). Não existe
 * alias "homolog" no .firebaserc (confirmado por leitura nesta rodada).
 *
 * Este guard é o equivalente, para Hosting, de
 * scripts/guard_homolog_only_deploy.js (worktree Valéria, Functions
 * metahomolog) — a mesma disciplina: nunca confiar em alias/convenção,
 * sempre confirmar programaticamente o projectId resolvido pelo próprio
 * Firebase CLI (via $GCLOUD_PROJECT, injetado nos predeploy hooks) antes
 * de permitir o deploy. Roda SÓ a partir de firebase-hosting-homolog.json
 * (config dedicada, nunca o firebase.json principal — que continua
 * exigindo branch=master+push, sem checagem de projeto, exatamente como
 * antes, para não alterar o caminho de produção existente).
 *
 * Falha (exit 1) se:
 *   1. $GCLOUD_PROJECT não for recebido;
 *   2. $GCLOUD_PROJECT for "erp-vrmarcas" (produção);
 *   3. $GCLOUD_PROJECT não for EXATAMENTE "erp-vrmarcas-homolog".
 *
 * Nunca silencioso — sempre imprime o motivo exato do bloqueio.
 */
'use strict';

const HOMOLOG_PROJECT_ID = 'erp-vrmarcas-homolog';
const PRODUCTION_PROJECT_ID = 'erp-vrmarcas';

function fail(msg) {
  console.error('\n⛔ DEPLOY DE HOSTING BLOQUEADO (guard de homologação) — ' + msg);
  console.error('   Este arquivo de config (firebase-hosting-homolog.json) é EXCLUSIVO do projeto "' + HOMOLOG_PROJECT_ID + '".');
  console.error('   Rode com: firebase deploy --config firebase-hosting-homolog.json --only hosting --project ' + HOMOLOG_PROJECT_ID + '\n');
  process.exit(1);
}

const project = process.env.GCLOUD_PROJECT || '';

if (!project) {
  fail('variável de ambiente GCLOUD_PROJECT não foi recebida do Firebase CLI — não é possível confirmar o destino do deploy, então ele é recusado por segurança.');
}

if (project === PRODUCTION_PROJECT_ID) {
  fail('GCLOUD_PROJECT="' + project + '" é o projeto de PRODUÇÃO. firebase-hosting-homolog.json nunca deve publicar em produção.');
}

if (project !== HOMOLOG_PROJECT_ID) {
  fail('GCLOUD_PROJECT="' + project + '" não é "' + HOMOLOG_PROJECT_ID + '". Passe --project ' + HOMOLOG_PROJECT_ID + ' explicitamente.');
}

console.log('✔ guard_hosting_homolog_only_deploy: destino confirmado = ' + project + ' (homologação). Prosseguindo.');
