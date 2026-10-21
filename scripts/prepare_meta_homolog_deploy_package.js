#!/usr/bin/env node
/**
 * prepare_meta_homolog_deploy_package.js — Fase 2B (2026-10-21).
 *
 * Gera functions-meta-homolog/src/ a partir dos módulos meta_*.ts de
 * functions-valeria/src/ (a única fonte de verdade — nunca editar os
 * arquivos gerados diretamente). Isso existe porque um deploy filtrado por
 * nome de função (`--only functions:valeria:valeriaMetaWebhook`) a partir
 * do codebase `functions-valeria` completo ainda carrega TODO o
 * `index.ts` para análise, o que faz o Firebase CLI exigir os secrets de
 * TODAS as outras funções exportadas (ex.: VALERIA_BEARER_SECRET, usado
 * pelo Chatvolt) mesmo quando elas não serão publicadas — violando o
 * requisito de "nenhuma dependência da Chatvolt necessária para executar
 * o endpoint" ao nível de deploy. Prova real, obtida com
 * `firebase deploy --dry-run` nesta mesma rodada:
 *
 *   Error: Failed to validate secret versions:
 *   - Secret [.../VALERIA_BEARER_SECRET/versions/latest] not found...
 *
 * Este pacote separado (`functions-meta-homolog/`) só exporta
 * `valeriaMetaWebhook` — nenhuma outra função, nenhum outro secret.
 *
 * Uso: node scripts/prepare_meta_homolog_deploy_package.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const SOURCE_DIR = path.join(REPO_ROOT, 'functions-valeria', 'src');
const DEST_DIR = path.join(REPO_ROOT, 'functions-meta-homolog', 'src');

const META_MODULES = [
  'meta_types.ts',
  'meta_config.ts',
  'meta_signature.ts',
  'meta_event_parser.ts',
  'meta_idempotency.ts',
  'meta_conversation_adapter.ts',
  'meta_brain_interface.ts',
  'meta_media_client.ts',
  'meta_message_sender.ts',
  'meta_webhook.ts',
];

const INDEX_TS = `/**
 * index.ts — GERADO por scripts/prepare_meta_homolog_deploy_package.js.
 * NÃO EDITAR À MÃO — editar os módulos de origem em functions-valeria/src/
 * e rodar o script de novo.
 *
 * Exporta SOMENTE valeriaMetaWebhook — nenhuma outra função, nenhuma
 * dependência de secret do Chatvolt (VALERIA_BEARER_SECRET/CHATVOLT_API_KEY).
 */
export { valeriaMetaWebhook } from "./meta_webhook";
`;

function main() {
  fs.rmSync(DEST_DIR, { recursive: true, force: true });
  fs.mkdirSync(DEST_DIR, { recursive: true });

  for (const file of META_MODULES) {
    const from = path.join(SOURCE_DIR, file);
    const to = path.join(DEST_DIR, file);
    if (!fs.existsSync(from)) {
      console.error(`ERRO: módulo de origem não encontrado: ${from}`);
      process.exit(1);
    }
    fs.copyFileSync(from, to);
  }

  fs.writeFileSync(path.join(DEST_DIR, 'index.ts'), INDEX_TS, 'utf8');

  console.log(`✔ functions-meta-homolog/src/ gerado com ${META_MODULES.length} módulos + index.ts (fonte: functions-valeria/src/).`);
}

main();
