#!/usr/bin/env node
/**
 * send_meta_test_message_homolog.js — Fase 2D (2026-10-21).
 *
 * Envio manual ÚNICO e protegido do canal Meta WhatsApp Cloud API —
 * EXCLUSIVO do projeto `erp-vrmarcas-homolog` e do `phone_number_id` de
 * teste. Reaproveita (nunca duplica) `sendMetaMessage()` (com sua própria
 * idempotência atômica interna) e `persistOutboundHomolog()`, ambos já
 * existentes em `functions-valeria/src/meta_*.ts` — este script só é a
 * "mão humana" que decide QUANDO chamar essas funções, fora do webhook e
 * fora de qualquer `autoSendEnabled`.
 *
 * Modo padrão: SIMULAÇÃO — nunca chama a Graph API de verdade, nunca lê o
 * token do Secret Manager. Envio real só com a flag `--confirmar-envio-real`,
 * passada explicitamente por quem roda o comando no terminal.
 *
 * Nunca imprime token nem telefone completo (só os 2 últimos dígitos).
 *
 * Uso:
 *   node scripts/send_meta_test_message_homolog.js                    # simulação (padrão)
 *   node scripts/send_meta_test_message_homolog.js --confirmar-envio-real  # envio real
 */
'use strict';
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const PROJECT_ID = 'erp-vrmarcas-homolog';
const PHONE_NUMBER_ID = '1422716937597859';
// Formato do destinatário a usar — Fase 2D, 2ª tentativa (2026-10-21):
// a 1ª tentativa (12 dígitos, sem o 9º dígito — formato em que a Meta
// ENTREGA o `from` no webhook de entrada) foi rejeitada pela Graph API
// com 131030 "Recipient phone number not in allowed list". Confirmado
// visualmente no painel da Meta: o destinatário de teste está cadastrado
// lá com 13 dígitos (COM o 9º dígito) — formato diferente do que o
// webhook de entrada normaliza. Os dois formatos já estavam preservados
// em authorizedTestNumbers (Fase 2C); só o filtro abaixo muda.
const RECIPIENT_DIGIT_LENGTH = 13;
// Fixa e exclusiva desta tentativa — NUNCA reusar para outro envio (reusar a
// mesma chave é exatamente o que garante, via meta_idempotency.ts, que
// rodar este script duas vezes nunca manda a mensagem duas vezes). A
// chave da 1ª tentativa (fase2d_manual_test_send_v1) fica definitivamente
// aposentada — registrada como FAILED, nunca reutilizada.
const IDEMPOTENCY_KEY = 'fase2d_manual_test_send_v2';
const MESSAGE_TEXT =
  'Olá! Aqui é a Valéria da VR Marcas. Este é um teste da nossa nova integração oficial com o WhatsApp. Recebemos sua mensagem com sucesso!';

const LIB_DIR = path.join(__dirname, '..', 'functions-meta-homolog', 'lib');

function mask(s) {
  const str = String(s || '');
  return str.length <= 2 ? '••' : '•'.repeat(str.length - 2) + str.slice(-2);
}

/** Decisão pura, testável sem Firestore/rede — nunca deixa prosseguir fora destas condições. */
function checkEligibility(cfg, phoneNumberId) {
  if (cfg.autoSendEnabled !== false) return { ok: false, reason: 'AUTO_SEND_NAO_ESTA_FALSE' };
  if (cfg.provider !== 'homolog') return { ok: false, reason: 'PROVIDER_NAO_E_HOMOLOG' };
  if (!Array.isArray(cfg.authorizedPhoneNumberIds) || !cfg.authorizedPhoneNumberIds.includes(phoneNumberId)) {
    return { ok: false, reason: 'PHONE_NUMBER_ID_NAO_AUTORIZADO' };
  }
  const candidates = (cfg.authorizedTestNumbers || []).filter((n) => String(n).length === RECIPIENT_DIGIT_LENGTH);
  if (candidates.length !== 1) {
    return { ok: false, reason: `ESPERAVA_1_NUMERO_DE_${RECIPIENT_DIGIT_LENGTH}_DIGITOS_ENCONTROU_${candidates.length}` };
  }
  return { ok: true, to: candidates[0] };
}

function getAccessTokenFromSecretManager(projectId) {
  // Processo filho síncrono — a saída só existe na memória deste processo
  // Node; nunca é logada pelo shell (sem -x), nunca escrita em arquivo.
  return execFileSync(
    'gcloud',
    ['secrets', 'versions', 'access', 'latest', `--secret=META_ACCESS_TOKEN`, `--project=${projectId}`],
    { encoding: 'utf8' }
  ).trim();
}

async function run(opts) {
  const { realSend, admin, sendMetaMessage, persistOutboundHomolog, getAccessToken, log = console.log, err = console.error } = opts;

  log('=== Fase 2D — envio manual de teste (Meta WhatsApp Cloud API) ===');
  log('Projeto:', PROJECT_ID, '| phone_number_id:', PHONE_NUMBER_ID);
  log('Modo:', realSend ? '**ENVIO REAL**' : 'SIMULAÇÃO (dry-run, nenhuma chamada de rede real)');

  const db = admin.firestore();
  const cfg = (await db.collection('erp_vr').doc('valeria_meta_config').get()).data();

  const elig = checkEligibility(cfg, PHONE_NUMBER_ID);
  if (!elig.ok) {
    err('ABORTADO:', elig.reason);
    return { ok: false, reason: elig.reason };
  }

  const to = elig.to;
  log('Destinatário (mascarado):', mask(to), `(${to.length} dígitos)`);
  log('idempotencyKey (fixa deste teste):', IDEMPOTENCY_KEY);
  log('Mensagem a enviar:', JSON.stringify(MESSAGE_TEXT));

  if (!realSend) {
    log('\n[SIMULAÇÃO] Nenhuma chamada à Graph API foi feita. Para enviar de verdade, rode de novo com --confirmar-envio-real.');
    return { ok: true, simulated: true };
  }

  log('\nBuscando META_ACCESS_TOKEN (versão mais recente) do Secret Manager...');
  const accessToken = await getAccessToken(PROJECT_ID);
  log('Token obtido (nunca exibido).');

  const result = await sendMetaMessage(
    { kind: 'text', phoneNumberId: PHONE_NUMBER_ID, to, idempotencyKey: IDEMPOTENCY_KEY, text: MESSAGE_TEXT },
    accessToken
  );

  log('\n=== Resultado ===');
  log('ok:', result.ok, '| status:', result.status);
  log('externalMessageId (mascarado):', result.externalMessageId ? mask(result.externalMessageId) : null);
  log('erro:', result.erro);

  if (result.ok && result.externalMessageId) {
    await persistOutboundHomolog({
      phoneNumberId: PHONE_NUMBER_ID,
      to,
      externalMessageId: result.externalMessageId,
      idempotencyKey: IDEMPOTENCY_KEY,
      text: MESSAGE_TEXT,
      origem: 'humano',
    });
    log('Registrado em valeria_meta_homolog_conversas (origem: humano).');
  }

  return result;
}

module.exports = { checkEligibility, run, mask, IDEMPOTENCY_KEY, PHONE_NUMBER_ID, MESSAGE_TEXT, RECIPIENT_DIGIT_LENGTH };

if (require.main === module) {
  const args = process.argv.slice(2);
  const realSend = args.includes('--confirmar-envio-real');

  process.env.GOOGLE_APPLICATION_CREDENTIALS =
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
    path.join(os.homedir(), '.config', 'gcloud', 'legacy_credentials', 'vrmarcasgithub@gmail.com', 'adc.json');

  const admin = require(path.join(__dirname, '..', 'functions-meta-homolog', 'node_modules', 'firebase-admin'));
  if (admin.apps.length === 0) {
    admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
  }

  const { sendMetaMessage } = require(path.join(LIB_DIR, 'meta_message_sender.js'));
  const { persistOutboundHomolog } = require(path.join(LIB_DIR, 'meta_conversation_adapter.js'));

  run({
    realSend,
    admin,
    sendMetaMessage,
    persistOutboundHomolog,
    getAccessToken: async (projectId) => getAccessTokenFromSecretManager(projectId),
  })
    .then((r) => process.exit(r.ok ? 0 : 1))
    .catch((e) => {
      console.error('ERRO (sem dado sensível):', e.message);
      process.exit(1);
    });
}
