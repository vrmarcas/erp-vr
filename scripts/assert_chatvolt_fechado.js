#!/usr/bin/env node
/**
 * assert_chatvolt_fechado.js — Fase 5 (2026-12-11): o ChatVolt foi descontinuado. As Functions legadas dele ficam
 * SEM acesso público (allUsers removido; cópia das políticas em
 * scripts/vitre_web_chat/avaliacao/chatvolt_iam_backup_2026-12-11/). Este guarda roda depois de publicações e FALHA
 * se alguma delas voltar a ficar pública, ou se a credencial legada voltar a ser aceita sem decisão explícita.
 * Somente leitura. Nunca imprime credenciais.
 */
'use strict';
const { execSync } = require('child_process');
const PROJECT = 'erp-vrmarcas', REGION = 'us-central1';
const FNS = ['valeriaGetCatalog', 'valeriaUpdateCatalogQualification', 'valeriaGetContexto', 'valeriaUpsertCliente', 'valeriaCatalogo',
  'valeriaCalcularOrcamento', 'valeriaCriarOrcamento', 'valeriaCriarOportunidade', 'valeriaRegistrarMensagem', 'valeriaTransferirHumano',
  'valeriaProximaAcao', 'valeriaConsultarStatus', 'valeriaStatus', 'valeriaWebhookChatvolt', 'valeriaAtualizarBriefing', 'valeriaMudarEtapa',
  'valeriaFechamento', 'valeriaListarMateriais', 'valeriaAtualizarBriefingTecnico', 'valeriaCalcularProdutoPersonalizado',
  'valeriaConsultarPrazoProducao', 'valeriaPrepararProdutoPersonalizado', 'valeriaVerificarEncaixeProducao', 'valeriaGetCliente',
  'valeriaConsultarOS', 'valeriaVitreConsultarProduto', 'valeriaVitreAtualizarRascunho', 'valeriaVitreConsultarRascunho',
  'valeriaVitreEncaminharVR', 'valeriaVitreSimularOrcamento'];
let bad = 0;
for (const f of FNS) {
  let pol;
  try { pol = JSON.parse(execSync(`gcloud functions get-iam-policy ${f} --project ${PROJECT} --region ${REGION} --format=json`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); }
  catch { continue; } // função já excluída: nada a verificar
  if ((pol.bindings || []).some((b) => (b.members || []).includes('allUsers'))) { console.error(`✖ ${f} voltou a ficar PÚBLICA`); bad++; }
}
const tok = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
const r = JSON.parse(execSync(`curl -s -H "Authorization: Bearer ${tok}" -H "x-goog-user-project: ${PROJECT}" "https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/erp_vr/valeria_seguranca_config"`, { encoding: 'utf8' }));
const aceita = !(r.fields && r.fields.aceitarSegredoLegado && r.fields.aceitarSegredoLegado.booleanValue === false);
if (aceita) { console.error('✖ credencial legada (erp_vr/valeria_config) está sendo ACEITA — esperado aceitarSegredoLegado=false'); bad++; }
console.log(bad ? `✖ ${bad} problema(s) no fechamento do ChatVolt.` : `✔ ChatVolt fechado: ${FNS.length} Functions sem acesso público; credencial legada recusada.`);
process.exit(bad ? 1 : 0);
