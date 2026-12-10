#!/usr/bin/env node
/**
 * run_real_luna.js — VALIDAÇÃO REAL do GPT-6 Luna com o código DESTE branch rodando no Functions Emulator
 * (demo-erp-homolog, portas alternativas 8182/5102/9199), contra a OpenAI REAL e o catálogo PÚBLICO real da Vitre.
 * Nada em produção é escrito. A chave OpenAI de produção é lida do Secret Manager para um arquivo 600 temporário
 * (.secret.local, ignorado pelo git) e APAGADA ao sair. Orçamento travado pelo próprio guard (dailyBudgetBrl=2).
 * Watchdog: mata tudo após o tempo limite.
 */
'use strict';
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const SECRET = path.join(ROOT, 'functions-valeria', '.secret.local');
const ENV = path.join(ROOT, 'functions-valeria', '.env.local');
const TIMEOUT_MS = Number(process.env.REAL_TIMEOUT_MS || 1200000);
let key = execFileSync('gcloud', ['secrets', 'versions', 'access', 'latest', '--secret', 'VALERIA_VITRE_OPENAI_API_KEY', '--project', 'erp-vrmarcas'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
fs.writeFileSync(SECRET, 'VALERIA_VITRE_OPENAI_API_KEY=' + key + '\nYEVER_WEBHOOK_TOKEN=' + 'F'.repeat(64) + '\nYEVER_API_TOKEN=nao-configurado\n', { mode: 0o600 });
key = null;
fs.writeFileSync(ENV, 'VALERIA_WEB_CONFIG_CACHE_MS=0\nVALERIA_BUDGET_SWEEP_MS=0\n'); // SEM base URL falsa: OpenAI e loja reais
const cleanup = () => { for (const f of [SECRET, ENV]) { try { fs.unlinkSync(f); } catch (e) {} } };
process.on('exit', cleanup);
const inner = process.argv[2] || 'node scripts/vitre_web_chat/luna_real_tests.js';
const child = spawn('firebase', ['emulators:exec', '--config', 'firebase-e2e-web-vitre-alt.json', '--project', 'demo-erp-homolog', '--only', 'firestore,auth,functions', inner], {
  cwd: ROOT, detached: true, stdio: 'inherit', env: { ...process.env, PATH: '/opt/homebrew/opt/openjdk/bin:' + process.env.PATH, E2E_FUNCTIONS_PORT: '5102' },
});
const t = setTimeout(() => { console.error('[real] TIMEOUT'); try { process.kill(-child.pid, 'SIGKILL'); } catch (e) {} cleanup(); process.exit(124); }, TIMEOUT_MS);
child.on('exit', (code) => { clearTimeout(t); cleanup(); process.exit(code === null ? 1 : code); });
