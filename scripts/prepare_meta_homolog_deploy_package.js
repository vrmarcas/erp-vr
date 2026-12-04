#!/usr/bin/env node
/**
 * prepare_meta_homolog_deploy_package.js — Fase 2B (2026-10-21), estendido
 * na Fase 3.1B (2026-10-21) para incluir os módulos comerciais nativos do
 * cérebro (meta_brain_tools.ts) e suas dependências transitivas.
 *
 * Gera functions-meta-homolog/src/ a partir de functions-valeria/src/ (a
 * única fonte de verdade — nunca editar os arquivos gerados diretamente).
 * Isso existe porque um deploy filtrado por nome de função a partir do
 * codebase functions-valeria completo ainda carrega TODO o index.ts para
 * análise, o que faz o Firebase CLI exigir os secrets de TODAS as outras
 * funções exportadas (ex.: VALERIA_BEARER_SECRET, usado pelo Chatvolt)
 * mesmo quando elas não serão publicadas — violando "nenhuma dependência
 * da Chatvolt necessária para executar o endpoint". Prova real (Fase 2B):
 *
 *   Error: Failed to validate secret versions:
 *   - Secret [.../VALERIA_BEARER_SECRET/versions/latest] not found...
 *
 * Este pacote separado (functions-meta-homolog/) só exporta
 * valeriaMetaWebhook — nenhuma outra função, nenhum outro secret.
 *
 * FASE 3.1B — em vez de manter uma lista de arquivos à mão (frágil,
 * esquece dependência nova facilmente), a lista de módulos é computada
 * por FECHO TRANSITIVO a partir de um conjunto de entradas (os meta_*.ts
 * originais + os módulos de segurança/ferramentas da Fase 3.1A/3.1B),
 * seguindo os `import ... from "./arquivo"` de cada arquivo. Qualquer
 * módulo do CHATVOLT (lista BLOCKLIST abaixo) encontrado no fecho faz o
 * script FALHAR alto e claro — nunca inclui silenciosamente.
 *
 * Uso: node scripts/prepare_meta_homolog_deploy_package.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const SOURCE_DIR = path.join(REPO_ROOT, 'functions-valeria', 'src');
const DEST_DIR = path.join(REPO_ROOT, 'functions-meta-homolog', 'src');

// Pontos de entrada — tudo que o pacote isolado precisa, direta ou
// indiretamente. A ORDEM aqui não importa; o fecho abaixo resolve tudo.
const ENTRY_MODULES = [
  // Fase 2 — canal Meta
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
  // Rodada "finalizar storage e revisão humana em homologação"
  // (2026-10-28) — endpoints de revisão humana autenticada da foto,
  // nunca alcançados pelo fecho a partir de meta_webhook.ts (são
  // callables independentes, chamados pelo ERP, nunca pelo webhook).
  // Precisam ser uma entrada própria, senão o fecho nunca os inclui.
  'meta_image_review_access.ts',
  // Rodada "concluir a integração do painel Meta com o ERP" (2026-12-04)
  // — callables Assumir/Resolver/Enviar do vendedor para o canal Meta,
  // pelo mesmo motivo: independentes, chamados pelo ERP, nunca alcançados
  // pelo fecho a partir de meta_webhook.ts.
  'meta_vendedor_callables.ts',
  // Fase 3.1A — isolamento homologação/produção
  'environment_guard.ts',
  'commercial_effects_gateway.ts',
  'commercial_tools_classification.ts',
  'human_handoff_types.ts',
  'human_handoff.ts',
  // Fase 3.1B — ferramentas nativas do cérebro
  'meta_brain_tools.ts',
  // Fase 3.2 — estrutura do cérebro de IA (desacoplado de provedor)
  'llm_tool_calling_client.ts',
  'llm_provider_openai.ts',
  'llm_provider_anthropic.ts',
  'meta_brain_prompt.ts',
  'meta_brain_config.ts',
  'meta_brain_llm.ts',
];

// Módulos do Chatvolt — NUNCA podem aparecer no fecho transitivo. Se
// aparecerem, é sinal de que algum arquivo novo introduziu uma dependência
// inesperada — o script para e avisa, em vez de incluir silenciosamente.
const CHATVOLT_BLOCKLIST = new Set([
  'webhook.ts', // webhook do Chatvolt (NUNCA confundir com meta_webhook.ts)
  'chatvolt_provider.ts',
  'chatvolt_send_adapter.ts',
  'chatvolt_attachment_send.ts',
  'valeria.ts', // Tools HTTP do Chatvolt V1, Bearer auth próprio
  'pipeline.ts', // middleware CORS/Bearer do Chatvolt
  'auth.ts', // validação Bearer do Chatvolt
]);

// Resolve um especificador de import relativo ("./x", "./x/y") para o
// nome de arquivo real em SOURCE_DIR (só suporta imports locais de um só
// nível, como todo o resto deste codebase já usa — nunca barrels/subpastas).
function resolveRelativeImport(specifier) {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return null; // pacote externo (firebase-admin, etc.) — nunca copiado
  const base = specifier.replace(/^\.\//, '').replace(/^\.\.\//, '');
  const candidate = `${base}.ts`;
  return fs.existsSync(path.join(SOURCE_DIR, candidate)) ? candidate : null;
}

const IMPORT_RE = /from\s+["']([^"']+)["']/g;

function extractLocalImports(fileContent) {
  const found = [];
  let m;
  while ((m = IMPORT_RE.exec(fileContent)) !== null) {
    const resolved = resolveRelativeImport(m[1]);
    if (resolved) found.push(resolved);
  }
  return found;
}

function computeTransitiveClosure(entries) {
  const visited = new Set();
  const queue = [...entries];
  const blocked = [];

  while (queue.length > 0) {
    const file = queue.shift();
    if (visited.has(file)) continue;

    if (CHATVOLT_BLOCKLIST.has(file)) {
      blocked.push(file);
      continue; // nunca visita (nunca copia), mas registra para o relatório de erro
    }

    visited.add(file);
    const fullPath = path.join(SOURCE_DIR, file);
    if (!fs.existsSync(fullPath)) {
      console.error(`ERRO: módulo de origem não encontrado: ${fullPath}`);
      process.exit(1);
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    for (const dep of extractLocalImports(content)) {
      if (!visited.has(dep)) queue.push(dep);
    }
  }

  return { included: visited, blocked: new Set(blocked) };
}

const INDEX_TS = `/**
 * index.ts — GERADO por scripts/prepare_meta_homolog_deploy_package.js.
 * NÃO EDITAR À MÃO — editar os módulos de origem em functions-valeria/src/
 * e rodar o script de novo.
 *
 * Exporta SOMENTE valeriaMetaWebhook + os callables de revisão humana
 * autenticada da foto (rodada "finalizar storage e revisão humana em
 * homologação", 2026-10-28) + os callables Assumir/Resolver/Enviar do
 * vendedor para o canal Meta (rodada "concluir a integração do painel
 * Meta com o ERP", 2026-12-04) — nenhuma outra função, nenhuma
 * dependência de secret do Chatvolt (VALERIA_BEARER_SECRET/CHATVOLT_API_KEY).
 * meta_brain_tools.ts e os módulos comerciais são incluídos só como
 * BIBLIOTECA (usados internamente por um futuro cérebro, Fase 3.2+) —
 * nenhum deles vira endpoint próprio nesta fase.
 */
export { valeriaMetaWebhook } from "./meta_webhook";
export { vendedorListarFotosAtendimento, vendedorVisualizarFotoAtendimento } from "./meta_image_review_access";
export { vendedorAssumirAtendimentoMeta, vendedorResolverAtendimentoMeta, vendedorEnviarMensagemHumanaMeta } from "./meta_vendedor_callables";
`;

function main() {
  const { included, blocked } = computeTransitiveClosure(ENTRY_MODULES);

  if (blocked.size > 0) {
    console.error('ERRO: dependência(s) do Chatvolt encontrada(s) no fecho transitivo — NUNCA incluídas automaticamente:');
    for (const f of blocked) console.error(`  - ${f}`);
    console.error('Investigue qual módulo novo passou a importar isso antes de prosseguir.');
    process.exit(1);
  }

  fs.rmSync(DEST_DIR, { recursive: true, force: true });
  fs.mkdirSync(DEST_DIR, { recursive: true });

  for (const file of included) {
    fs.copyFileSync(path.join(SOURCE_DIR, file), path.join(DEST_DIR, file));
  }

  fs.writeFileSync(path.join(DEST_DIR, 'index.ts'), INDEX_TS, 'utf8');

  console.log(`✔ functions-meta-homolog/src/ gerado com ${included.size} módulos (fecho transitivo de ${ENTRY_MODULES.length} entradas) + index.ts.`);
  console.log(`✔ Nenhuma dependência do Chatvolt encontrada (blocklist: ${CHATVOLT_BLOCKLIST.size} módulos verificados).`);
}

main();
