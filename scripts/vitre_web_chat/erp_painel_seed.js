#!/usr/bin/env node
/** erp_painel_seed.js — dados SINTÉTICOS para o painel no emulador isolado (nunca produção: recusa projeto não-demo). */
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8183';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9199';
const PROJECT = 'demo-erp-homolog';
const admin = require(path.join(ROOT, 'functions-valeria', 'node_modules', 'firebase-admin'));
admin.initializeApp({ projectId: PROJECT });
const db = admin.firestore();
const ms = (iso) => Date.parse(iso);
const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const t = (h) => ms(hoje + 'T' + String(h).padStart(2, '0') + ':00:00-03:00');
(async () => {
  const users = [
    { uid: 'master_e2e', email: 'master.e2e@example.invalid', role: 'master', nome: 'Master Sintético' },
    { uid: 'comercial_e2e', email: 'comercial.e2e@example.invalid', role: 'comercial', nome: 'Vendedor Sintético' },
  ];
  for (const u of users) {
    try { await admin.auth().deleteUser(u.uid); } catch (e) {}
    await admin.auth().createUser({ uid: u.uid, email: u.email, password: 'senha-sintetica-123', displayName: u.nome });
    await admin.auth().setCustomUserClaims(u.uid, { role: u.role });
    await db.collection('erp_vr_usuarios').doc(u.uid).set({ nome: u.nome, email: u.email, funcao: u.role, ativo: 1 });
  }
  await db.collection('erp_vr').doc('valeria_web_config').set({ enabled: true, aiEnabled: true, dailyBudgetBrl: 5, usdBrlRate: 6.5, features: { cartAdd: true, cartView: true, complements: true, upsell: true, combos: true, metrics: true, knowledge: true, attribution: false } });
  await db.collection('vitre_shopify_catalog_cache').doc('meta').set({ fetchedAt: Date.now() - 600e3, source: 'sintetico', storeBaseUrl: 'https://vitredecor.com', chunks: 1 });
  await db.collection('vitre_shopify_catalog_cache').doc('chunk_0').set({ fetchedAt: Date.now() - 600e3, products: [{ productId: '101', title: 'Organizador Sintético Asti | Vitre Decor' }, { productId: '102', title: 'Bandeja Sintética Forli | Vitre Decor' }, { productId: '103', title: 'Porta Vinho Sintético | Vitre Decor' }] });
  const atds = [['web_vitre_s1', false, 9, true], ['web_vitre_s2', false, 10, false], ['web_vitre_s3', false, 11, false], ['web_vitre_teste', true, 12, false]];
  for (const [id, isTeste, h, wa] of atds) await db.collection('atendimentos').doc(id).set({ channel: 'site', isTeste, createdAt: t(h), updatedAt: t(h), nome: 'Visitante sintético', ...(wa ? { encaminhadoWhatsapp: { em: t(h), motivo: 'personalizacao' } } : {}) });
  const ev = [
    ['e1', 'web_vitre_s1', 'product_recommended', 9, { productIds: ['101', '102'] }], ['e2', 'web_vitre_s2', 'product_recommended', 10, { productIds: ['101'] }],
    ['e3', 'web_vitre_s1', 'card_click', 9, { productId: '101' }], ['e4', 'web_vitre_s1', 'cart_add', 9, { productId: '101', variantId: '1', quantity: 2, valueCents: 33000, origin: 'card' }],
    ['e5', 'web_vitre_s1', 'complement_shown', 9, {}], ['e6', 'web_vitre_s1', 'cart_add', 9, { productId: '103', variantId: '3', quantity: 1, valueCents: 16800, origin: 'complement' }],
    ['e7', 'web_vitre_s1', 'checkout_click', 9, {}], ['e8', 'web_vitre_s2', 'cart_view', 10, {}], ['e9', 'web_vitre_s1', 'whatsapp_intent', 9, {}],
    ['t1', 'web_vitre_teste', 'cart_add', 12, { productId: '102', quantity: 9, valueCents: 99999, origin: 'card', isTeste: true }],
  ];
  for (const [id, atd, type, h, data] of ev) await db.collection('valeria_web_events').doc(id).set({ channelId: 'web_vitre', atendimentoId: atd, type, createdAt: t(h) + 60e3, dayKey: hoje, ...data });
  const tr = [['web_vitre_s1', 9, 0.0021, 4200, 'DONE'], ['web_vitre_s1', 9, 0, 280, 'FAST_CART_VIEW'], ['web_vitre_s2', 10, 0.0018, 3600, 'DONE'], ['web_vitre_s3', 11, 0.0015, 5100, 'DONE'], ['web_vitre_teste', 12, 0.9, 9000, 'DONE']];
  for (const [atd, h, cost, dur, sr] of tr) await db.collection('valeria_web_turn_traces').add({ channelId: 'web_vitre', atendimentoId: atd, createdAt: t(h) + 30e3, costUsd: cost, durationMs: dur, stopReason: sr, ...(sr === 'DONE' ? { model: 'gpt-6-luna', modelUsed: 'gpt-6-luna', inputTokens: 7000, cachedInputTokens: 3200, outputTokens: 120 } : {}) });
  await db.collection('valeria_channel_budget').doc('web_vitre__' + hoje).set({ costUsdActual: 0.9054, calls: 5, blockedCalls: 0 });
  console.log('seed ok — dia ' + hoje);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
