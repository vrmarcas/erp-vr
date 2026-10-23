#!/usr/bin/env node
/**
 * check_cia_valeria_mensagens_index.js — Implantação Controlada, Etapa
 * 5Z (2026-10-23).
 *
 * ACHADO REAL: `ciaSimularMensagemValeria` falhou em produção
 * (`erp-vrmarcas-cia-interna`) com `FAILED_PRECONDITION: The query
 * requires an index` — a consulta em
 * `functions-valeria/src/cia_local_simulation.ts:191`
 * (`.collection("mensagens").where("actorType","==","valeria").orderBy("createdAt","desc").limit(1)`)
 * exige um índice composto que nunca foi declarado em
 * `firestore.indexes.json` (que só tem índices de marketing_connections/
 * marketing_daily_metrics, nada de `mensagens`).
 *
 * NUNCA reproduzível no Firestore Emulator — por desenho, o Emulator
 * NUNCA impõe exigência de índice composto (é uma limitação/
 * conveniência conhecida e documentada do próprio Firebase). Por isso
 * as 34 suítes locais (Etapas 5V/5W) nunca pegaram isso — só o
 * Firestore real aplica essa exigência. Este script roda a MESMA
 * consulta direto contra o projeto real (somente leitura, nunca cria/
 * edita/exclui nada) para confirmar o estado — antes e depois de um
 * índice ser publicado no futuro.
 *
 * Uso: node scripts/check_cia_valeria_mensagens_index.js
 */
'use strict';
const PROJECT_ID = 'erp-vrmarcas-cia-interna';
const admin = require('firebase-admin');
admin.initializeApp({ projectId: PROJECT_ID });

async function main() {
  // Usa o atendimento sintético real criado pelo teste da Etapa 5Z —
  // qualquer atendimento com pelo menos 1 mensagem actorType:"valeria"
  // serve; este já existe e nunca é alterado por este script.
  const atdId = 'meta_cmmmk6oqi02hmlcxugbddv62q__cia_simulacao_local_3_7k__cia_sim_sess_diag_5y_1792782137084_90jvro';
  try {
    const snap = await admin
      .firestore()
      .collection('atendimentos')
      .doc(atdId)
      .collection('mensagens')
      .where('actorType', '==', 'valeria')
      .orderBy('createdAt', 'desc')
      .limit(1)
      .get();
    console.log('✅ Índice presente — consulta funcionou, ' + snap.size + ' documento(s).');
    process.exit(0);
  } catch (e) {
    console.log('⛔ Índice AUSENTE — consulta falhou (reproduz o erro real da Etapa 5Z):');
    console.log('   ' + e.code + ' — ' + e.message);
    process.exit(1);
  }
}
main();
