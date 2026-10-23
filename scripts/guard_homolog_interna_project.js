#!/usr/bin/env node
/**
 * guard_homolog_interna_project.js — Fase 3.7M (2026-10-23).
 *
 * Roda como `predeploy` em firebase.homolog-interna.json — ABORTA o
 * deploy se o Firebase CLI não resolver o projeto ativo para EXATAMENTE
 * "erp-vrmarcas-cia-interna". Isso bloqueia:
 *  - usar o alias "default" do .firebaserc (que aponta para "erp-vrmarcas",
 *    produção) sem passar --project explicitamente;
 *  - usar --project com QUALQUER outro valor (erp-vrmarcas-homolog, um
 *    typo, etc.) — mesma disciplina de `assertHomologInternaAutorizada`
 *    (functions-valeria/src/environment_guard.ts), espelhada aqui do
 *    lado do Firebase CLI/deploy, nunca uma exceção genérica.
 *
 * O Firebase CLI expõe o projeto ativo resolvido via `firebase use` (ou
 * via variável de ambiente `FIREBASE_PROJECT` quando `--project` foi
 * passado na linha de comando) — lemos os dois, fail-closed se nenhum
 * bater exatamente.
 */
'use strict';
const { execSync } = require('child_process');

const HOMOLOG_INTERNA_PROJECT_ID = 'erp-vrmarcas-cia-interna';

function fail(msg) {
  console.error('\n⛔ DEPLOY BLOQUEADO — ' + msg);
  console.error('   Este comando só pode rodar com --project ' + HOMOLOG_INTERNA_PROJECT_ID + ' explícito.');
  console.error('   Nunca o alias "default" do Firebase CLI (aponta para produção).');
  console.error('   Ver scripts/guard_homolog_interna_project.js.\n');
  process.exit(1);
}

let resolvedProjectId = process.env.FIREBASE_PROJECT || null;
if (!resolvedProjectId) {
  try {
    const out = execSync('firebase use', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    // Saída típica: "Active Project: erp-vrmarcas-cia-interna (alias)" ou só o projectId.
    const m = out.match(/([a-z0-9-]{6,30})/i);
    resolvedProjectId = m ? m[1] : null;
  } catch (e) {
    fail('não foi possível determinar o projeto ativo do Firebase CLI (' + e.message + ').');
  }
}

if (resolvedProjectId !== HOMOLOG_INTERNA_PROJECT_ID) {
  fail('projeto ativo resolvido é "' + resolvedProjectId + '", não "' + HOMOLOG_INTERNA_PROJECT_ID + '".');
}

console.log('✅ guard_homolog_interna_project — projeto ativo confirmado: ' + HOMOLOG_INTERNA_PROJECT_ID + '. Deploy autorizado.');
process.exit(0);
