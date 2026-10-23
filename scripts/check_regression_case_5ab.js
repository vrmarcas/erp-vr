#!/usr/bin/env node
'use strict';
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'erp-vrmarcas-cia-interna' });
async function main() {
  const snap = await admin.firestore().collection('valeria_regression_case').doc('acSWVZIuJ5JvwEDkyDgY').get();
  console.log('exists:', snap.exists);
  if (snap.exists) console.log(JSON.stringify(snap.data(), null, 2));
  process.exit(0);
}
main().catch((e) => { console.error('ERRO:', e.code || '', e.message); process.exit(1); });
