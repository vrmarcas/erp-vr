#!/usr/bin/env node
/**
 * bootstrap_master_homolog_interna.js — Implantação Controlada, Etapa 4B
 * (2026-10-23).
 *
 * PREPARADO NESTA RODADA, NUNCA EXECUTADO CONTRA erp-vrmarcas-cia-interna
 * — autorização desta etapa cobre só verificação/preparação/emulador.
 *
 * O QUE ESTE SCRIPT NUNCA FAZ (por desenho, não por configuração):
 *  - Nunca cria o usuário no Firebase Auth nem manuseia senha. A conta
 *    (e-mail/senha) é criada ANTES, manualmente, no Console Firebase
 *    (Authentication → Users → Add user) — isso mantém a senha fora de
 *    qualquer script, log, variável de ambiente ou saída deste
 *    processo, e satisfaz "não solicite que eu envie senhas pelo chat".
 *  - Nunca aceita um UID vindo de argumento/payload. O uid usado é
 *    SEMPRE o retornado por `admin.auth().getUserByEmail(email)` — uma
 *    busca real no Auth do projeto resolvido, nunca um valor arbitrário
 *    ("não aceite UID arbitrário sem validação no Auth de destino").
 *  - Nunca concede o claim `role: master` sem a flag explícita
 *    `--confirm-master` nesta MESMA invocação — sem ela, roda em modo
 *    "o que eu faria" (dry-run) e não grava nada.
 *  - Nunca imprime senha/token/secret — não há nenhum no fluxo.
 *
 * Validação de destino (fail-closed, múltiplas fontes, nunca uma só):
 *  1. --project (obrigatório) deve ser exatamente "erp-vrmarcas-cia-interna".
 *  2. Nunca "erp-vrmarcas" (produção) — checado explicitamente, mesmo
 *     que alguém passe esse valor por engano em --project.
 *  3. Se GOOGLE_APPLICATION_CREDENTIALS estiver definida, o campo
 *     "project_id" dentro do arquivo de credencial PRECISA bater com
 *     --project — rejeita se a credencial for de outro projeto (ex.:
 *     uma chave de serviço de produção usada por engano).
 *  4. Depois de admin.initializeApp(), confere de novo que o projectId
 *     resolvido pelo Admin SDK é exatamente o esperado.
 *
 * Uso (NUNCA executado nesta rodada):
 *   node scripts/bootstrap_master_homolog_interna.js \
 *     --project erp-vrmarcas-cia-interna \
 *     --email master@algumdominio.com \
 *     [--confirm-master]   (omitido = dry-run, não grava nada)
 */
'use strict';
const fs = require('fs');

const PROJECT_ID_HOMOLOG_INTERNA = 'erp-vrmarcas-cia-interna';
const PROJECT_ID_PRODUCAO = 'erp-vrmarcas';

function parseArgs(argv) {
  const out = { confirmMaster: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') out.project = argv[++i];
    else if (a === '--email') out.email = argv[++i];
    else if (a === '--confirm-master') out.confirmMaster = true;
    else { console.error('⛔ Argumento desconhecido: ' + a); process.exit(1); }
  }
  return out;
}

function fail(msg) {
  console.error('\n⛔ RECUSADO — ' + msg + '\n');
  process.exit(1);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  // ── 1/2. --project obrigatório, exato, nunca produção ───────────────────
  if (!args.project) fail('--project é obrigatório (ex.: --project ' + PROJECT_ID_HOMOLOG_INTERNA + ').');
  if (args.project === PROJECT_ID_PRODUCAO) fail('--project aponta para PRODUÇÃO ("' + PROJECT_ID_PRODUCAO + '") — bloqueado incondicionalmente, nunca uma exceção.');
  if (args.project !== PROJECT_ID_HOMOLOG_INTERNA) fail('--project = "' + args.project + '", esperado exatamente "' + PROJECT_ID_HOMOLOG_INTERNA + '".');
  if (!args.email) fail('--email é obrigatório (e-mail do usuário JÁ CRIADO manualmente no Console Firebase).');

  // ── 3. Credencial de serviço precisa ser do MESMO projeto ───────────────
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credPath) {
    let credProjectId = null;
    try {
      const cred = JSON.parse(fs.readFileSync(credPath, 'utf8'));
      credProjectId = cred.project_id || null;
    } catch (e) {
      fail('não foi possível ler/parsear GOOGLE_APPLICATION_CREDENTIALS (' + credPath + '): ' + e.message);
    }
    if (credProjectId !== PROJECT_ID_HOMOLOG_INTERNA) {
      fail('a credencial em GOOGLE_APPLICATION_CREDENTIALS pertence ao projeto "' + credProjectId + '", não "' + PROJECT_ID_HOMOLOG_INTERNA + '" — nunca use uma credencial de outro projeto (produção ou qualquer outro) aqui.');
    }
  } else {
    console.warn('⚠️  GOOGLE_APPLICATION_CREDENTIALS não definida — Admin SDK usará Application Default Credentials (gcloud auth). Confirme manualmente que a conta ativa (`gcloud auth list`) tem permissão SÓ no projeto correto.');
  }

  const admin = require('firebase-admin');
  admin.initializeApp({ projectId: args.project });

  // ── 4. Confere de novo o projectId resolvido pelo Admin SDK ─────────────
  const resolvedProjectId = admin.app().options.projectId;
  if (resolvedProjectId !== PROJECT_ID_HOMOLOG_INTERNA) {
    fail('Admin SDK resolveu o projeto como "' + resolvedProjectId + '", não "' + PROJECT_ID_HOMOLOG_INTERNA + '" — abortado antes de qualquer leitura/escrita.');
  }

  console.log('\n' + '='.repeat(72));
  console.log(' bootstrap_master_homolog_interna — projeto confirmado: ' + resolvedProjectId);
  console.log(' modo: ' + (args.confirmMaster ? 'EXECUÇÃO REAL (--confirm-master presente)' : 'DRY-RUN (nada será gravado — use --confirm-master para aplicar)'));
  console.log('='.repeat(72) + '\n');

  // ── Busca real no Auth — NUNCA aceita um uid arbitrário ──────────────────
  let userRecord;
  try {
    userRecord = await admin.auth().getUserByEmail(args.email);
  } catch (e) {
    fail('usuário "' + args.email + '" não existe no Firebase Auth de "' + resolvedProjectId + '". Crie a conta MANUALMENTE primeiro (Console Firebase → Authentication → Users → Add user, e-mail/senha — nunca por este script). Erro original: ' + e.message);
  }
  const uid = userRecord.uid;
  console.log('  usuário encontrado no Auth: uid=' + uid + ' email=' + userRecord.email + ' disabled=' + userRecord.disabled);

  if (userRecord.disabled) fail('a conta "' + args.email + '" está DESABILITADA no Firebase Auth — reative-a no Console antes de prosseguir.');

  const existingClaims = userRecord.customClaims || {};
  console.log('  custom claims atuais: ' + JSON.stringify(existingClaims));

  const db = admin.firestore();
  const docRef = db.collection('erp_vr_usuarios').doc(uid);
  const existingDoc = await docRef.get();
  console.log('  erp_vr_usuarios/' + uid + ' existe? ' + existingDoc.exists + (existingDoc.exists ? ' — funcao atual: ' + JSON.stringify(existingDoc.data().funcao) : ''));

  if (!args.confirmMaster) {
    console.log('\n  (dry-run) EXECUTARIA, se --confirm-master fosse passado:');
    console.log('    1. admin.auth().setCustomUserClaims("' + uid + '", { role: "master" })');
    console.log('    2. erp_vr_usuarios/' + uid + '.set({ uid: "' + uid + '", email: "' + args.email + '", funcao: "master", ativo: 1, nome: <atual ou e-mail> }, { merge: true })');
    console.log('    3. registro de auditoria em atendimentos_audit_log\n');
    await admin.app().delete();
    return;
  }

  console.log('\n  ⚠️  --confirm-master presente — concedendo privilégio MASTER a "' + args.email + '" (uid=' + uid + ') agora.\n');

  await admin.auth().setCustomUserClaims(uid, { role: 'master' });
  await docRef.set(
    {
      uid,
      email: args.email,
      nome: (existingDoc.exists && existingDoc.data().nome) || args.email.split('@')[0],
      funcao: 'master',
      ativo: 1,
      bootstrapEm: Date.now(),
    },
    { merge: true }
  );
  await db.collection('atendimentos_audit_log').add({
    action: 'bootstrap_master_homolog_interna',
    callerUid: 'script:bootstrap_master_homolog_interna.js',
    callerRole: 'master',
    detail: { targetUid: uid, targetEmail: args.email, project: resolvedProjectId },
    createdAt: Date.now(),
  });

  console.log('  ✅ claim role=master concedida.');
  console.log('  ✅ erp_vr_usuarios/' + uid + ' gravado com funcao=master, ativo=1.');
  console.log('  ✅ auditoria registrada em atendimentos_audit_log.');
  console.log('\n  IMPORTANTE: o usuário precisa fazer logout/login (ou aguardar a renovação automática do');
  console.log('  token, até 1h) para que o novo custom claim passe a valer nas Cloud Functions/Rules.\n');

  await admin.app().delete();
}

main().catch((e) => { console.error('\n⛔ FALHA INESPERADA: ' + e.message + '\n'); process.exit(1); });
