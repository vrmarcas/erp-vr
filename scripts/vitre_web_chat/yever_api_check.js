#!/usr/bin/env node
/**
 * yever_api_check.js — valida a credencial da API Yever SEM REVELAR o valor (Fase 3.1).
 *
 * Lê o secret YEVER_API_TOKEN do Secret Manager do projeto (pelo gcloud, para a memória do processo — nunca imprime,
 * nunca grava), faz UMA consulta de leitura permitida pelo adaptador endurecido (GET /order/list?reference=0000000000,
 * referência inexistente → nenhum dado de cliente volta) e mostra só o resultado: credencial aceita / recusada.
 *
 * Uso: node scripts/vitre_web_chat/yever_api_check.js --project erp-vrmarcas-homolog|erp-vrmarcas
 * Requer build: cd functions-valeria && npx tsc -p .
 */
'use strict';
const { execFileSync } = require('child_process');
const a = process.argv.slice(2);
const P = a[a.indexOf('--project') + 1];
if (!P || !/^erp-vrmarcas(-homolog)?$/.test(P)) { console.error('Informe --project erp-vrmarcas ou erp-vrmarcas-homolog'); process.exit(2); }
const { fetchOrderByReference } = require('../../functions-valeria/lib/commerce_yever/yever_api.js');
let token = '';
try { token = execFileSync('gcloud', ['secrets', 'versions', 'access', 'latest', '--secret', 'YEVER_API_TOKEN', '--project', P], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
catch (e) { console.log('Secret YEVER_API_TOKEN: não encontrado ou sem permissão de leitura neste projeto.'); process.exit(1); }
(async () => {
  try {
    const r = await fetchOrderByReference('0000000000', { token });
    token = '';
    if (r.available) console.log('✔ Credencial ACEITA pela API oficial (consulta de leitura; nenhum pedido com a referência de teste — esperado).');
    else console.log('✖ Credencial não utilizável: ' + r.reason + ' (formato inválido, recusada pela Yever ou placeholder de homologação).');
  } catch (e) { console.log('API indisponível no momento (' + e.message + ') — tente de novo.'); process.exit(1); }
})();
