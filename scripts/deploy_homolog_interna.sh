#!/usr/bin/env bash
# deploy_homolog_interna.sh — Fase 3.7M (2026-10-23).
#
# NUNCA EXECUTADO NESTA FASE. Preparado para uma FUTURA autorização
# explícita, depois que o projeto Firebase "erp-vrmarcas-cia-interna"
# existir de verdade (console Firebase, Blaze habilitado, ver checklist
# final do relatório da Fase 3.7M).
#
# Sempre usa --project EXPLÍCITO — nunca o alias "default" do Firebase
# CLI (que aponta para produção, erp-vrmarcas, ver .firebaserc). Cada
# `firebase deploy` abaixo roda contra firebase.homolog-interna.json,
# cujos predeploy hooks (guard_deploy_branch.js, guard_no_stale_functions_yaml.js,
# guard_homolog_interna_project.js) já recusam rodar fora do projeto
# certo — este script é só a composição explícita dos comandos, nunca
# uma segunda fonte de verdade sobre segurança.
set -euo pipefail

PROJECT_ID="erp-vrmarcas-cia-interna"
CONFIG="firebase.homolog-interna.json"

echo "⛔ Este script nunca deve rodar sem autorização explícita e recente do usuário."
echo "   Confirme antes de prosseguir: o projeto '$PROJECT_ID' existe de verdade,"
echo "   Blaze está habilitado, e você revisou o checklist final da Fase 3.7M."
read -p "Digite 'CONFIRMO' para continuar: " CONFIRMACAO
if [ "$CONFIRMACAO" != "CONFIRMO" ]; then
  echo "Abortado — confirmação não recebida."
  exit 1
fi

echo "── 1. Build dos dois codebases ─────────────────────────────────────"
npm --prefix functions run build
npm --prefix functions-valeria run build

echo "── 2. Validação de configuração ────────────────────────────────────"
node scripts/validate_homolog_interna_config.js

echo "── 3. Guardas de deploy (branch, functions.yaml, projeto) ─────────"
node scripts/guard_deploy_branch.js
node scripts/guard_no_stale_functions_yaml.js

echo "── 4. Publicar Firestore Rules + índices ───────────────────────────"
firebase deploy --only firestore:rules,firestore:indexes --project "$PROJECT_ID" --config "$CONFIG"

echo "── 5. Publicar as Cloud Functions da Central (codebase valeria) ────"
echo "   Recomendado: só as duas funções da Central, nunca o codebase inteiro"
echo "   (evita publicar valeriaMetaWebhook/Chatvolt tools sem necessidade"
echo "   num projeto cujo único propósito é a Central de Inteligência)."
firebase deploy --only functions:valeria:ciaSimularMensagemValeria,functions:valeria:ciaExecutarCasoRegressaoLocal \
  --project "$PROJECT_ID" --config "$CONFIG"

echo "── 6. Publicar as Cloud Functions de avaliação/classificação/caso (codebase default) ─"
echo "   Prefixo de codebase (functions:default:X) obrigatório aqui — o config declara"
echo "   DOIS codebases (default + valeria); sem o prefixo o CLI não sabe qual deploy"
echo "   procurar a função (achado real do pré-deploy, ver firebase.homolog-interna.json)."
firebase deploy --only functions:default:ciaRegistrarFeedback,functions:default:ciaClassificarFeedback,functions:default:ciaGerarCasoRegressao \
  --project "$PROJECT_ID" --config "$CONFIG"

echo "── 7. Publicar Hosting ──────────────────────────────────────────────"
firebase deploy --only hosting --project "$PROJECT_ID" --config "$CONFIG"

echo "✅ Deploy de homologação interna concluído — projeto $PROJECT_ID."
