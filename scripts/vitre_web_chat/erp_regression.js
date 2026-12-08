/**
 * erp_regression.js — regressão do ERP (Atendimentos + Rules) no mesmo Emulator.
 * Reseta o ambiente determinístico ANTES de cada arquivo (alguns testes apagam usuários fixture).
 */
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const FILES = process.argv.slice(2);
let fail = 0;
for (const f of FILES) {
  const reset = spawnSync('node', ['scripts/e2e_clean_env.js', 'reset'], { cwd: ROOT, encoding: 'utf8' });
  if (reset.status !== 0) { console.log('RESET FALHOU antes de ' + f + '\n' + reset.stdout + reset.stderr); fail++; continue; }
  const r = spawnSync('node', [f], { cwd: ROOT, encoding: 'utf8', timeout: 240000 });
  const out = (r.stdout || '') + (r.stderr || '');
  const tail = out.trim().split('\n').filter((l) => /passaram|falharam|RESULTADO|❌/.test(l)).slice(-6).join(' | ');
  console.log((r.status === 0 ? 'PASS ' : 'FAIL ') + f + ' :: ' + tail.slice(0, 600));
  if (r.status !== 0) fail++;
}
process.exit(fail ? 1 : 0);
