#!/usr/bin/env node
/**
 * Etapa 5AB — leitura somente-leitura, read-only, do rascunho de catálogo
 * (`valeria_catalog_drafts`) da sessão de teste real da Fernanda, para
 * confirmar se largura/altura/espessura/quantidade/categoria foram
 * persistidas pelas chamadas de `atualizar_qualificacao` que dispararam
 * nos turnos 1, 3 e 4. Nunca escreve nada.
 */
'use strict';
const PROJECT_ID = 'erp-vrmarcas-cia-interna';
const admin = require('firebase-admin');
admin.initializeApp({ projectId: PROJECT_ID });

const conversationId = 'cia_simulacao_local_3_7k__cia_sim_sess_diag_5y_1792783695222_tvfugt';
const atendimentoId = 'meta_cmmmk6oqi02hmlcxugbddv62q__cia_simulacao_local_3_7k__cia_sim_sess_diag_5y_1792783695222_tvfugt';

async function main() {
  const db = admin.firestore();

  console.log('--- valeria_catalog_drafts/' + conversationId + ' ---');
  const draftSnap = await db.collection('valeria_catalog_drafts').doc(conversationId).get();
  console.log('exists:', draftSnap.exists);
  if (draftSnap.exists) console.log(JSON.stringify(draftSnap.data(), null, 2));

  console.log('\n--- valeria_briefings/' + atendimentoId + ' ---');
  const briefSnap = await db.collection('valeria_briefings').doc(atendimentoId).get();
  console.log('exists:', briefSnap.exists);
  if (briefSnap.exists) console.log(JSON.stringify(briefSnap.data(), null, 2));

  console.log('\n--- atendimentos/' + atendimentoId + ' (campo modoAtendimento + raiz) ---');
  const atdSnap = await db.collection('atendimentos').doc(atendimentoId).get();
  console.log('exists:', atdSnap.exists);
  if (atdSnap.exists) console.log(JSON.stringify(atdSnap.data(), null, 2));

  process.exit(0);
}
main().catch((e) => { console.error('ERRO:', e.code || '', e.message); process.exit(1); });
