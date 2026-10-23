#!/usr/bin/env node
/**
 * test_cia_valeria_gerado_sem_dependencia_emulador.js —
 * Implantação Controlada, Etapa 5V (2026-10-23). Cópia adaptada de
 * scripts/test_homolog_interna_simulacao_sem_dependencia_emulador.js
 * (Etapa 5B), agora testando o PACOTE GERADO
 * (functions-cia-valeria-gerado/lib/cia_local_simulation.js) em vez do
 * functions-valeria/ original — prova que o pacote isolado se comporta
 * EXATAMENTE igual ao original quanto à autorização de ambiente.
 *
 * Prova que `ciaSimularMensagemValeria` (que chama internamente
 * `handleMetaWebhookLocalIntegrationPost`) funciona quando o
 * `projectId` resolvido é EXATAMENTE "erp-vrmarcas-cia-interna" (o
 * projeto real, SEM prefixo "demo-" e SEM depender de
 * FIRESTORE_EMULATOR_HOST para a checagem de ambiente) — e continua
 * bloqueando qualquer OUTRO projectId não autorizado.
 *
 * Roda inteiramente contra o Firestore/Auth Emulator (nunca o projeto
 * real) — o `projectId` passado aqui é só o rótulo que o Admin SDK/
 * `environment_guard.ts` usam para decidir SE AUTORIZA; a conexão de
 * rede em si é sempre local porque FIRESTORE_EMULATOR_HOST/
 * FIREBASE_AUTH_EMULATOR_HOST estão setados (mesmo truque já usado por
 * scripts/test_homolog_interna_rules_emulator.js na Etapa 3).
 *
 * Um único `admin.initializeApp()` por processo (environment_guard.ts lê
 * o app DEFAULT) — por isso cada cenário de projectId roda em um
 * subprocesso Node separado (ver `main()` no fim do arquivo).
 *
 * Uso interno: `node test_homolog_interna_simulacao_sem_dependencia_emulador.js --cenario <nome>`
 * (`--cenario` só usado nas re-invocações internas; a chamada externa não leva flag).
 */
'use strict';
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error('⛔ RECUSADO — só roda contra os Emulators.');
  process.exit(1);
}
const { spawnSync } = require('child_process');
const path = require('path');

function uniq(p) { return p + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8); }

async function rodarCenario(projectId) {
  const admin = require('firebase-admin');
  admin.initializeApp({ projectId });
  const masterUid = uniq('uid_master');
  await admin.firestore().collection('erp_vr_usuarios').doc(masterUid).set({ uid: masterUid, funcao: 'master', ativo: 1 });
  const { ciaSimularMensagemValeria } = require('../functions-cia-valeria-gerado/lib/cia_local_simulation');
  const context = { auth: { uid: masterUid, token: { role: 'master' } } };
  const requestId = uniq('req');
  try {
    const r = await ciaSimularMensagemValeria.run({ requestId, texto: 'Olá, quero um orçamento.' }, context);
    console.log('RESULTADO: AUTORIZADO ok=' + r.ok + ' outcome=' + r.outcome);
    process.exit(0);
  } catch (e) {
    console.log('RESULTADO: BLOQUEADO code=' + (e.code || '?') + ' message=' + e.message);
    process.exit(2);
  }
}

const cenarioArg = process.argv.indexOf('--cenario');
if (cenarioArg !== -1) {
  // Re-invocação interna — já recebeu o projectId pela env var abaixo.
  rodarCenario(process.env.CENARIO_PROJECT_ID).catch((e) => { console.error('FALHA:', e); process.exit(1); });
} else {
  // Invocação externa — orquestra os 3 subprocessos e resume o resultado.
  let passed = 0, failed = 0;
  function check(desc, ok) {
    if (ok) { console.log('  ✅ ' + desc); passed++; }
    else { console.log('  ❌ ' + desc); failed++; }
  }

  function rodarSubprocesso(projectId) {
    const r = spawnSync(
      process.execPath,
      [__filename, '--cenario', 'x'],
      {
        env: { ...process.env, CENARIO_PROJECT_ID: projectId },
        encoding: 'utf8',
        cwd: __dirname,
      }
    );
    const saida = '[stdout] ' + (r.stdout || '').trim() + '\n     [stderr] ' + (r.stderr || '').trim();
    return { autorizado: r.status === 0, saida };
  }

  console.log('\n' + '='.repeat(72));
  console.log(' Simulação da Central: autorização por projectId, sem depender de emulador (Etapa 5B)');
  console.log('='.repeat(72) + '\n');

  const r1 = rodarSubprocesso('erp-vrmarcas-cia-interna');
  check('projectId="erp-vrmarcas-cia-interna" (projeto REAL, sem prefixo demo-) → AUTORIZADO\n     ' + r1.saida, r1.autorizado);

  const r2 = rodarSubprocesso('demo-erp-vrmarcas-cia-interna');
  check('projectId="demo-erp-vrmarcas-cia-interna" (gêmeo de teste local) → AUTORIZADO\n     ' + r2.saida, r2.autorizado);

  const r3 = rodarSubprocesso('erp-vrmarcas-homolog');
  check('projectId="erp-vrmarcas-homolog" (homolog do ERP, projeto DIFERENTE) → BLOQUEADO\n     ' + r3.saida, !r3.autorizado);

  const r4 = rodarSubprocesso('erp-vrmarcas');
  check('projectId="erp-vrmarcas" (PRODUÇÃO) → BLOQUEADO\n     ' + r4.saida, !r4.autorizado);

  const r5 = rodarSubprocesso('algum-outro-projeto-qualquer');
  check('projectId="algum-outro-projeto-qualquer" (desconhecido) → BLOQUEADO\n     ' + r5.saida, !r5.autorizado);

  console.log('\n' + '='.repeat(72));
  console.log(' RESULTADO: ' + passed + ' passed, ' + failed + ' failed');
  console.log('='.repeat(72) + '\n');
  process.exit(failed > 0 ? 1 : 0);
}
