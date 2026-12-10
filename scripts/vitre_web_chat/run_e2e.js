/**
 * run_e2e.js — sobe Firestore+Auth+Functions Emulator (projeto demo-erp-homolog,
 * nunca produção), cria secrets/env FALSOS só para o emulador, roda o E2E do chat
 * web Vitre e a regressão do ERP (Atendimentos), e apaga os arquivos locais ao final.
 * Watchdog em Node (o `timeout` do shell não existe nesta máquina).
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const SECRET = path.join(ROOT, 'functions-valeria', '.secret.local');
const ENV = path.join(ROOT, 'functions-valeria', '.env.local');
const TIMEOUT_MS = Number(process.env.E2E_TIMEOUT_MS || 900000);

// Secrets FALSOS só para o emulador (Fase 3.1: webhook/API da Yever simulados; nunca credenciais reais).
fs.writeFileSync(SECRET, 'VALERIA_VITRE_OPENAI_API_KEY=e2e-fake-openai-key-not-real\nYEVER_WEBHOOK_TOKEN=' + 'E2eFakeYeverWebhookToken'.padEnd(64, '0') + '\nYEVER_API_TOKEN=999|e2eFakeYeverApiToken\n');
const ALT_PORTS = process.env.E2E_CONFIG === 'web-alt';
const P_OAI = ALT_PORTS ? 18189 : 18089, P_SHOP = ALT_PORTS ? 18190 : 18090;
if (ALT_PORTS) { process.env.E2E_FAKE_OPENAI_PORT = String(P_OAI); process.env.E2E_FAKE_SHOP_PORT = String(P_SHOP); }
fs.writeFileSync(ENV, 'VALERIA_WEB_OPENAI_BASE_URL=http://127.0.0.1:' + P_OAI + '/v1\nVALERIA_WEB_SHOPIFY_BASE_URL=http://127.0.0.1:' + P_SHOP + '\nVALERIA_WEB_CONFIG_CACHE_MS=0\nVALERIA_BUDGET_SWEEP_MS=0\nVALERIA_YEVER_API_BASE_URL=http://127.0.0.1:18091/api/v1\n');
const cleanup = () => { for (const f of [SECRET, ENV]) { try { fs.unlinkSync(f); } catch (e) {} } };
process.on('exit', cleanup);

const inner = process.argv[2] || 'node scripts/vitre_web_chat/e2e_web_chat.test.js';
// E2E_CONFIG=yever → emulador próprio do webhook Yever (portas 8181/5101; sem Auth), sem colidir com outros emuladores.
// E2E_CONFIG=web-alt → mesmo E2E web em portas alternativas (8182/5102/9199).
const YEVER = process.env.E2E_CONFIG === 'yever';
const ALT = process.env.E2E_CONFIG === 'web-alt';
const CONFIG = YEVER ? 'firebase-e2e-yever.json' : ALT ? 'firebase-e2e-web-vitre-alt.json' : 'firebase-e2e-web-vitre.json';
if (ALT) process.env.E2E_FUNCTIONS_PORT = '5102';
const child = spawn('firebase', ['emulators:exec', '--config', CONFIG, '--project', 'demo-erp-homolog', '--only', YEVER ? 'firestore,functions' : 'firestore,auth,functions', inner], {
  cwd: ROOT, detached: true, stdio: 'inherit',
  env: { ...process.env, PATH: '/opt/homebrew/opt/openjdk/bin:' + process.env.PATH },
});
const t = setTimeout(() => { console.error('[run_e2e] TIMEOUT — matando o grupo de processos'); try { process.kill(-child.pid, 'SIGKILL'); } catch (e) {} cleanup(); process.exit(124); }, TIMEOUT_MS);
child.on('exit', (code) => { clearTimeout(t); cleanup(); process.exit(code === null ? 1 : code); });
