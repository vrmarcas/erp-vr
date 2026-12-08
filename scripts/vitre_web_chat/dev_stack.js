/**
 * dev_stack.js — ambiente LOCAL para ver e testar o widget no navegador:
 * Emulator (via run_e2e.js) + modelo roteirizado local + loja local com o
 * snapshot real + servidor estático em http://localhost:5055/demo.html.
 * Uso: node scripts/vitre_web_chat/run_e2e.js "node scripts/vitre_web_chat/dev_stack.js"
 * Encerra sozinho após DEV_STACK_MINUTES (padrão 25).
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const admin = require(path.join(ROOT, 'functions', 'node_modules', 'firebase-admin'));
if (!admin.apps.length) admin.initializeApp({ projectId: 'demo-erp-homolog' });
const { startFakeOpenAI, startFakeShopify } = require('./fake_servers');

(async () => {
  await startFakeOpenAI(18089);
  await startFakeShopify(18090);
  const db = admin.firestore();
  await db.collection('erp_vr').doc('valeria_web_config').set({ enabled: true, aiEnabled: true, allowedOrigins: ['http://localhost:5055'], minIntervalMsPerSession: 800, markConversationsAsTest: true });
  await db.collection('erp_vr_usuarios').doc('e2e_web_vitre_comercial').set({ nome: 'Bruna Vendas', funcao: 'comercial', ativo: 1 });
  const files = { '/demo.html': [path.join(__dirname, 'demo.html'), 'text/html'], '/vitre-chat/vitre-chat.js': [path.join(ROOT, 'vitre-chat', 'vitre-chat.js'), 'application/javascript'] };
  http.createServer((req, res) => {
    const f = files[req.url.split('?')[0]] || files['/demo.html'];
    res.writeHead(200, { 'Content-Type': f[1] + '; charset=utf-8' });
    res.end(fs.readFileSync(f[0]));
  }).listen(5055);
  console.log('DEV_STACK_READY http://localhost:5055/demo.html');
  setTimeout(() => process.exit(0), Number(process.env.DEV_STACK_MINUTES || 25) * 60000);
})();
