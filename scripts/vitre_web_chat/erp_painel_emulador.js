#!/usr/bin/env node
/**
 * erp_painel_emulador.js — sobe Auth+Firestore+Functions em emulador ISOLADO (demo-erp-homolog, portas 9199/8183/5103)
 * e serve o ERP em http://localhost:8798/?emulator=1&fsPort=8183&authPort=9199&fnPort=5103 para validar o painel
 * "ValerIA — E-commerce Vitre" autenticado. Secrets FALSOS só no emulador; apagados ao sair. Watchdog: encerra sozinho.
 * Uso: node scripts/vitre_web_chat/erp_painel_emulador.js [minutos=25]
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const SECRET = path.join(ROOT, 'functions-valeria', '.secret.local');
const ENV = path.join(ROOT, 'functions-valeria', '.env.local');
const MIN = Number(process.argv[2] || 25);
fs.writeFileSync(SECRET, 'VALERIA_VITRE_OPENAI_API_KEY=fake-nao-usada\nYEVER_WEBHOOK_TOKEN=' + 'F'.repeat(64) + '\nYEVER_API_TOKEN=nao-configurado\n');
fs.writeFileSync(ENV, 'VALERIA_WEB_CONFIG_CACHE_MS=0\nVALERIA_BUDGET_SWEEP_MS=0\n');
const cleanup = () => { for (const f of [SECRET, ENV]) { try { fs.unlinkSync(f); } catch (e) {} } };
const emu = spawn('firebase', ['emulators:start', '--config', 'firebase-e2e-erp-painel.json', '--project', 'demo-erp-homolog', '--only', 'auth,firestore,functions'], { cwd: ROOT, detached: true, stdio: 'inherit', env: { ...process.env, PATH: '/opt/homebrew/opt/openjdk/bin:' + process.env.PATH } });
const web = spawn('python3', ['-m', 'http.server', '8798', '--bind', '127.0.0.1', '--directory', ROOT], { detached: true, stdio: 'ignore' });
const stop = (why) => { console.log('[painel-emulador] encerrando: ' + why); for (const c of [emu, web]) { try { process.kill(-c.pid, 'SIGTERM'); } catch (e) {} } setTimeout(() => { for (const c of [emu, web]) { try { process.kill(-c.pid, 'SIGKILL'); } catch (e) {} } cleanup(); process.exit(0); }, 8000); };
setTimeout(() => stop('watchdog ' + MIN + ' min'), MIN * 60e3);
process.on('SIGINT', () => stop('SIGINT')); process.on('SIGTERM', () => stop('SIGTERM'));
emu.on('exit', () => stop('emulador saiu'));
