#!/usr/bin/env node
/**
 * guard_deploy_forbidden_local_test.js — Implantação Controlada, Etapa 4A-ter
 * (2026-10-22).
 *
 * BRECHA ENCONTRADA EM TESTE (achado real, não teórico): nenhum bloco de
 * `firebase.homolog-interna.local-test.json` (hosting, firestore,
 * functions[default], functions[valeria]) tinha `predeploy` — esse
 * arquivo foi desenhado SÓ para `firebase emulators:start`/
 * `emulators:exec` (ver seu próprio `_comentario`), nunca para
 * `firebase deploy`. Testei `firebase deploy --only firestore:rules
 * --project erp-vrmarcas-cia-interna --config
 * firebase.homolog-interna.local-test.json --dry-run` e o CLI aceitou
 * sem rodar NENHUM guard — nada impedia (em teoria, com `--project` real
 * e sem `--dry-run`) publicar as Rules de homologação (ou pior, Hosting/
 * Functions) direto num projeto real através deste arquivo, pulando
 * toda a cadeia de proteção criada para `firebase.homolog-interna.json`.
 *
 * Correção: predeploy hooks do Firebase CLI SÓ disparam no ciclo de vida
 * de `deploy` — nunca em `emulators:start`/`emulators:exec` (verificado
 * empiricamente nesta mesma rodada, não assumido). Por isso, adicionar
 * este script como `predeploy` em TODOS os 4 blocos deployáveis deste
 * arquivo fecha a brecha sem nenhum efeito sobre o uso real do arquivo
 * (testes locais via Emulator) — ele SEMPRE falha, incondicionalmente,
 * porque este arquivo nunca deveria aparecer num `firebase deploy` de
 * verdade, em NENHUMA circunstância, com NENHUM projeto.
 *
 * Não depende de GCLOUD_PROJECT nem de qualquer variável de ambiente
 * isolada (instrução explícita do usuário) — a garantia aqui vem de
 * QUAL ARQUIVO invocou este script como predeploy, não de alguma
 * condição runtime que poderia ser forjada ou coincidir num emulador.
 */
'use strict';
console.error('\n⛔ DEPLOY BLOQUEADO — firebase.homolog-interna.local-test.json é EXCLUSIVO do');
console.error('   Firestore/Auth Emulator (firebase emulators:start / emulators:exec).');
console.error('   NUNCA deve ser usado com `firebase deploy`, para nenhum recurso, em nenhum');
console.error('   projeto (real ou não) — este guard falha incondicionalmente nos 4 blocos');
console.error('   deployáveis deste arquivo (hosting, firestore, functions×2).');
console.error('   Para publicar a Central de Inteligência de verdade, use');
console.error('   firebase.homolog-interna.json (que tem seus próprios guards específicos).');
console.error('   Ver scripts/guard_deploy_forbidden_local_test.js.\n');
process.exit(1);
