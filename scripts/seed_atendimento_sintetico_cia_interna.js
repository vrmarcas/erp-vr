#!/usr/bin/env node
/**
 * seed_atendimento_sintetico_cia_interna.js — Implantação Controlada,
 * Etapa 5P (2026-10-23).
 *
 * `ciaRegistrarFeedback` AVALIA uma mensagem já existente — nunca cria
 * atendimento/mensagem do zero. Este script cria UM atendimento e UMA
 * mensagem (actorType:"valeria") sintéticos, marcados isTeste:true,
 * exclusivamente para servir de alvo da interface de diagnóstico local
 * (Etapa 5P). Nunca toca dado de cliente real. Roda contra o projeto
 * REAL erp-vrmarcas-cia-interna via Admin SDK (ADC) — exige --project
 * exato, rejeita produção incondicionalmente.
 *
 * Uso: node scripts/seed_atendimento_sintetico_cia_interna.js --project erp-vrmarcas-cia-interna
 */
'use strict';
const PROJECT_ID_HOMOLOG_INTERNA = 'erp-vrmarcas-cia-interna';
const PROJECT_ID_PRODUCAO = 'erp-vrmarcas';

const args = process.argv.slice(2);
const projectIdx = args.indexOf('--project');
const project = projectIdx !== -1 ? args[projectIdx + 1] : null;

if (project === PROJECT_ID_PRODUCAO) { console.error('⛔ RECUSADO — --project aponta para produção.'); process.exit(1); }
if (project !== PROJECT_ID_HOMOLOG_INTERNA) { console.error('⛔ RECUSADO — --project deve ser exatamente "' + PROJECT_ID_HOMOLOG_INTERNA + '".'); process.exit(1); }

const admin = require('firebase-admin');
admin.initializeApp({ projectId: project });

function uniq(p) { return p + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8); }

async function main() {
  const atendimentoId = uniq('atd_diag_5p');
  const now = Date.now();
  await admin.firestore().collection('atendimentos').doc(atendimentoId).set({
    id: atendimentoId,
    organizationId: 'org_diagnostico_5p',
    isTeste: true,
    nome: '[TESTE] Diagnóstico Etapa 5P',
    modoAtendimento: 'valeria',
    status: 'aberto',
    createdAt: now,
    updatedAt: now,
  });
  const msgRef = admin.firestore().collection('atendimentos').doc(atendimentoId).collection('mensagens').doc();
  await msgRef.set({
    id: msgRef.id,
    atendimentoId,
    actorType: 'valeria',
    text: '[TESTE] Anotado: espessura 5mm, cor acrílico transparente.',
    createdAt: now,
  });
  const customerMsgRef = admin.firestore().collection('atendimentos').doc(atendimentoId).collection('mensagens').doc();
  await customerMsgRef.set({
    id: customerMsgRef.id,
    atendimentoId,
    actorType: 'customer',
    text: '[TESTE] Pode ser 5mm, acrílico transparente, obrigado.',
    createdAt: now - 1000,
  });
  console.log('atendimentoId=' + atendimentoId);
  console.log('mensagemId=' + msgRef.id);
  process.exit(0);
}
main().catch((e) => { console.error('FALHA:', e.message); process.exit(1); });
