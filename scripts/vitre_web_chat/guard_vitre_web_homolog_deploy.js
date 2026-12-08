#!/usr/bin/env node
/**
 * guard_vitre_web_homolog_deploy.js — trava do codebase "vitrewebhomolog".
 *  1. Só publica em erp-vrmarcas-homolog (nunca produção, nunca sem --project).
 *  2. Nenhuma das Functions deste codebase pode já existir em OUTRO codebase
 *     (nunca sobrescreve Meta/App Review/ponte/ChatVolt).
 */
'use strict';
const { execSync } = require('child_process');
const HOMOLOG = 'erp-vrmarcas-homolog';
const MINE = ['valeriaWebChat', 'valeriaWebCatalogSync', 'atdAssumirAtendimento', 'atdEnviarMensagemHumano', 'atdResolverAtendimento', 'atdDevolverParaValeria'];
function fail(m) { console.error('\n⛔ DEPLOY BLOQUEADO (vitrewebhomolog) — ' + m + '\n'); process.exit(1); }

const project = process.env.GCLOUD_PROJECT || '';
if (!project) fail('GCLOUD_PROJECT ausente — passe --project ' + HOMOLOG + ' explicitamente.');
if (project !== HOMOLOG) fail('destino "' + project + '" não é ' + HOMOLOG + '.');

const list = JSON.parse(execSync(`gcloud functions list --project ${HOMOLOG} --format=json`, { encoding: 'utf8', maxBuffer: 20e6 }));
for (const f of list) {
  const name = f.name.split('/').pop();
  const cb = (f.labels || {})['firebase-functions-codebase'] || 'default';
  if (MINE.includes(name) && cb !== 'vitrewebhomolog') fail(`"${name}" já existe no codebase "${cb}" — publicar aqui o sobrescreveria.`);
}
console.log('✔ guard vitrewebhomolog: destino ' + project + '; nenhuma colisão com outros codebases (' + list.length + ' functions existentes verificadas).');
