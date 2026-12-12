/**
 * fase5_demo_contato.js — Fase 5 (5.1/5.4): mesmo ambiente local do dev_stack, com a captura voluntária LIGADA só no Emulator,
 * para validar o formulário do widget no navegador. NUNCA toca o projeto real.
 *   com política:  node scripts/vitre_web_chat/run_e2e.js "node scripts/vitre_web_chat/fase5_demo_contato.js"
 *   sem política:  FASE5_SEM_POLITICA=1 node scripts/vitre_web_chat/run_e2e.js "node scripts/vitre_web_chat/fase5_demo_contato.js"
 * Abre em http://localhost:5055/demo.html (encerra sozinho após DEV_STACK_MINUTES).
 */
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('Recusado: só roda sob o Firestore Emulator (use run_e2e.js).'); process.exit(2); }
const admin = require(path.join(ROOT, 'functions', 'node_modules', 'firebase-admin'));
if (!admin.apps.length) admin.initializeApp({ projectId: 'demo-erp-homolog' });
require('./dev_stack.js');
setTimeout(async () => {
  const upd = { 'features.contactCapture': true };
  if (!process.env.FASE5_SEM_POLITICA) upd.contactPolicyVersion = 'demo-politica-1';
  await admin.firestore().collection('erp_vr').doc('valeria_web_config').set({ features: { contactCapture: true }, contactPolicyVersion: process.env.FASE5_SEM_POLITICA ? null : 'demo-politica-1' }, { merge: true });
  console.log('FASE5_CONTATO_LIGADO (somente Emulator)', process.env.FASE5_SEM_POLITICA ? 'SEM versão de política' : 'com política demo-politica-1');
}, 12000);
