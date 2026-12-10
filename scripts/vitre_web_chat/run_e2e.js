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

fs.writeFileSync(SECRET, 'VALERIA_VITRE_OPENAI_API_KEY=e2e-fake-openai-key-not-real\n');
const ALT_PORTS = process.env.E2E_CONFIG === 'web-alt';
const P_OAI = ALT_PORTS ? 18189 : 18089, P_SHOP = ALT_PORTS ? 18190 : 18090;
if (ALT_PORTS) { process.env.E2E_FAKE_OPENAI_PORT = String(P_OAI); process.env.E2E_FAKE_SHOP_PORT = String(P_SHOP); process.env.E2E_FUNCTIONS_PORT = '5102'; }
fs.writeFileSync(ENV, 'VALERIA_WEB_OPENAI_BASE_URL=http://127.0.0.1:' + P_OAI + '/v1\nVALERIA_WEB_SHOPIFY_BASE_URL=http://127.0.0.1:' + P_SHOP + '\nVALERIA_WEB_CONFIG_CACHE_MS=0\nVALERIA_BUDGET_SWEEP_MS=0\n');
const cleanup = () => { for (const f of [SECRET, ENV]) { try { fs.unlinkSync(f); } catch (e) {} } };
process.on('exit', cleanup);

const inner = process.argv[2] || 'node scripts/vitre_web_chat/e2e_web_chat.test.js';
const child = spawn('firebase', ['emulators:exec', '--config', ALT_PORTS ? 'firebase-e2e-web-vitre-alt.json' : 'firebase-e2e-web-vitre.json', '--project', 'demo-erp-homolog', '--only', 'firestore,auth,functions', inner], {
  cwd: ROOT, detached: true, stdio: 'inherit',
  env: { ...process.env, PATH: '/opt/homebrew/opt/openjdk/bin:' + process.env.PATH },
});
const t = setTimeout(() => { console.error('[run_e2e] TIMEOUT — matando o grupo de processos'); try { process.kill(-child.pid, 'SIGKILL'); } catch (e) {} cleanup(); process.exit(124); }, TIMEOUT_MS);
child.on('exit', (code) => { clearTimeout(t); cleanup(); process.exit(code === null ? 1 : code); });
