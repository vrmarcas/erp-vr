#!/usr/bin/env node
/**
 * guard_no_stale_functions_yaml.js — Fase 3.7L (2026-10-23).
 *
 * ACHADO REAL: `functions-valeria/functions.yaml` era um manifesto de
 * triggers mantido à MÃO (último commit real de conteúdo 2026-09-20,
 * listando só 17 das ~26 Cloud Functions hoje exportadas por
 * `functions-valeria/src/index.ts`). `firebase-tools`
 * (`lib/deploy/functions/runtimes/node/index.js::discoverBuild`) trata
 * esse arquivo, quando presente no diretório fonte, como um atalho:
 * SE ele existir e tiver parse válido, a descoberta dinâmica real
 * (spawnar `lib/index.js` compilado e introspeccionar de verdade) é
 * pulada por completo — tanto no Functions Emulator quanto em
 * `firebase deploy`. Um deploy real rodado com esse arquivo presente
 * publicaria silenciosamente só o subconjunto antigo de funções, sem
 * erro nenhum.
 *
 * Correção adotada (Fase 3.7L): o arquivo foi removido do git e
 * adicionado ao `.gitignore` — a descoberta dinâmica já roda sozinha
 * sempre que ele está ausente, então a solução é NUNCA regerá-lo, nunca
 * reintroduzi-lo. Este guard é a rede de segurança: roda como
 * `predeploy` (`firebase-valeria.json`) e falha o deploy se o arquivo
 * reaparecer por qualquer motivo (script antigo, merge, cópia manual).
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ALVO = path.join(__dirname, '..', 'functions-valeria', 'functions.yaml');

if (fs.existsSync(ALVO)) {
  console.error('\n⛔ DEPLOY BLOQUEADO — functions-valeria/functions.yaml existe.');
  console.error('   Esse arquivo é um manifesto de triggers desatualizado (achado real, Fase 3.7L):');
  console.error('   quando presente, firebase-tools PULA a descoberta real de Cloud Functions e usa');
  console.error('   só o que estiver escrito nele — um deploy silenciosamente incompleto.');
  console.error('   Apague o arquivo (git rm functions-valeria/functions.yaml, se reaparecer versionado)');
  console.error('   e rode de novo. Nunca regere esse arquivo manualmente — a descoberta dinâmica já');
  console.error('   roda sozinha quando ele está ausente. Ver scripts/guard_no_stale_functions_yaml.js.\n');
  process.exit(1);
}

console.log('✅ guard_no_stale_functions_yaml — functions-valeria/functions.yaml ausente, como esperado.');
process.exit(0);
