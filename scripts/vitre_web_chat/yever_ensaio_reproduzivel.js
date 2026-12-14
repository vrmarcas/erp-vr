#!/usr/bin/env node
/**
 * yever_ensaio_reproduzivel.js — roda o ENSAIO REPRODUTÍVEL da Yever e imprime um relatório legível dos passos.
 *
 *   node scripts/vitre_web_chat/yever_ensaio_reproduzivel.js
 *
 * O ensaio (functions-valeria/src/__tests__/yever_ensaio_reproduzivel.test.ts) usa o handler REAL do webhook, Firestore EM
 * MEMÓRIA, API da Yever SIMULADA (fetch falso) e fixtures sintéticas. Garantias deste script:
 *  - nenhum Firestore real / emulador / rede / credencial: o ambiente do filho é limpo de GOOGLE_*, FIREBASE_*, FIRESTORE_*, YEVER_*;
 *  - nada é enviado à Yever; nenhuma flag de produção é lida ou gravada;
 *  - watchdog em Node (macOS não tem `timeout`): encerra o filho após 180 s.
 */
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const FN = path.join(__dirname, '..', '..', 'functions-valeria');
const relFile = path.join(os.tmpdir(), `yever_ensaio_${process.pid}.json`);
const env = {};
for (const [k, v] of Object.entries(process.env)) if (!/^(GOOGLE_|GCLOUD_|FIREBASE_|FIRESTORE_|YEVER_|GCP_)/.test(k)) env[k] = v;
env.YEVER_ENSAIO_RELATORIO = relFile; // única variável YEVER_*: caminho do relatório (não é credencial)

const child = spawn('npx', ['jest', '--config', 'jest.config.js', '--forceExit', 'src/__tests__/yever_ensaio_reproduzivel.test.ts'], { cwd: FN, env, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
child.stdout.on('data', (d) => { out += d; });
child.stderr.on('data', (d) => { out += d; });
const watchdog = setTimeout(() => { console.error('Tempo excedido (180 s): encerrando o ensaio.'); child.kill('SIGKILL'); }, 180000);

child.on('close', (code) => {
  clearTimeout(watchdog);
  console.log('ENSAIO YEVER (sintético: webhook real + Firestore em memória + API simulada; nada real)\n');
  try {
    const passos = JSON.parse(fs.readFileSync(relFile, 'utf8'));
    let fase = null;
    for (const p of passos) {
      if (p.fase !== fase) { fase = p.fase; console.log(`\n== ${fase}`); }
      console.log(`  - ${p.passo}\n      => ${p.resultado}`);
    }
    fs.unlinkSync(relFile);
  } catch { console.log('(relatório não gerado — veja a saída do jest abaixo)\n' + out); }
  const resumo = out.split('\n').filter((l) => /^(Tests|Test Suites):/.test(l)).join('\n');
  console.log(`\n${resumo}\nResultado: ${code === 0 ? 'OK' : 'FALHOU (código ' + code + ')'}`);
  process.exit(code === 0 ? 0 : 1);
});
