#!/usr/bin/env node
'use strict';
/**
 * seed_browser_e2e_local_emulator.js — rodada "validar o painel real no
 * navegador, com Firebase Emulator" (2026-12-04).
 *
 * Uso: precisa de `firebase-admin` resolvível — rode de dentro de
 * functions-valeria/ (ou functions-meta-homolog/ depois de `npm install`):
 *   cd functions-valeria && node ../scripts/seed_browser_e2e_local_emulator.js
 * Exige o Firestore/Auth/Storage Emulator já rodando (ver
 * firebase-emulator-e2e-local.json) — nunca um projeto real.
 *
 * Popula o Firestore Emulator com uma
 * conversa SINTÉTICA (cliente fictício "Gabriel de Teste") reproduzindo o
 * atendimento real do 5º teste (2 chapas, ACM branco não cadastrado,
 * 500x400mm, personalização "VR Marcas", handoff humano já disparado),
 * e cria o usuário vendedor sintético no Auth Emulator com a claim
 * role:"comercial" + doc erp_vr_usuarios. Nenhum dado real/pessoal usado.
 * Roda SOMENTE contra os emuladores locais (demo-erp-homolog) — nunca
 * contra nenhum projeto GCP real.
 */
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
process.env.FIREBASE_STORAGE_EMULATOR_HOST = '127.0.0.1:9199';
process.env.GCLOUD_PROJECT = 'demo-erp-homolog';

const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'demo-erp-homolog' });
const db = admin.firestore();
const auth = admin.auth();

const PHONE_NUMBER_ID = '999888777000';
const FROM = '556200001111'; // número fictício de teste, nunca real
const ORG_ID = 'cmmmk6oqi02hmlcxugbddv62q';
const ATENDIMENTO_ID = `meta_${ORG_ID}__${PHONE_NUMBER_ID}__${FROM}`;
const CONVERSA_ID = `${PHONE_NUMBER_ID}__${FROM}`;
const VENDOR_EMAIL = 'vendedor.sintetico.e2e.local@example.test';
const VENDOR_PASSWORD = 'EmulatorOnly!Teste123';

async function main() {
  const now = Date.now();

  // ── Vendedor sintético (Auth Emulator + erp_vr_usuarios) ──────────────
  let user;
  try {
    user = await auth.getUserByEmail(VENDOR_EMAIL);
  } catch (e) {
    user = await auth.createUser({ email: VENDOR_EMAIL, password: VENDOR_PASSWORD, emailVerified: true });
  }
  await auth.setCustomUserClaims(user.uid, { role: 'comercial' });
  await db.collection('erp_vr_usuarios').doc(user.uid).set({
    email: VENDOR_EMAIL,
    nome: 'Vendedor Sintético E2E',
    funcao: 'comercial',
    ativo: 1,
  }, { merge: true });

  // ── Fonte de verdade real (valeria_meta_homolog_conversas) ─────────────
  await db.collection('valeria_meta_homolog_conversas').doc(CONVERSA_ID).set({
    conversaId: CONVERSA_ID,
    phoneNumberId: PHONE_NUMBER_ID,
    from: FROM,
    modoAtendimento: 'humano',
    resolvido: false,
    createdAt: now - 10 * 60 * 1000,
    updatedAt: now - 2 * 60 * 1000,
    lastInboundAt: now - 2 * 60 * 1000,
    travaHumanaPermanente: false,
  });

  // ── Projeção do painel (atendimentos/{id}) ──────────────────────────────
  await db.collection('atendimentos').doc(ATENDIMENTO_ID).set({
    id: ATENDIMENTO_ID,
    channel: 'whatsapp_meta',
    externalConversationId: null,
    providerConversationId: CONVERSA_ID,
    contactId: null,
    leadId: null,
    clienteId: null,
    telefoneE164: `+${FROM}`,
    nome: 'Gabriel de Teste',
    nomeOrigem: 'CONVERSATION_STATED',
    nomeNivelConfianca: 'ALTA',
    nomeJaPerguntado: true,
    nomeInformadoEspontaneamente: true,
    nomeConflitante: null,
    empresa: null,
    modoAtendimento: 'humano',
    responsavelUid: null,
    responsavelNome: null,
    status: 'aberto',
    classificacao: 'orcamento',
    marca: 'VR Marcas',
    resumo: '2 chapas ACM branco 500x400mm, personalização "VR Marcas" — material não cadastrado, handoff humano.',
    briefingRef: null,
    oportunidadeId: null,
    orcamentoId: null,
    naoLidas: 1,
    ultimaMensagem: 'Pode me ajudar com esse material? Preciso saber o preço.',
    ultimaInteracaoEm: now - 2 * 60 * 1000,
    createdAt: now - 10 * 60 * 1000,
    updatedAt: now - 2 * 60 * 1000,
    isTeste: true,
    requiresHuman: true,
    humanReason: 'MATERIAL_NAO_CADASTRADO',
    priority: 'NORMAL',
    travaHumanaPermanente: false,
    metaIdentityMatchStatus: 'no_match',
    metaIdentityCandidateClienteIds: null,
    organizationId: ORG_ID,
  }, { merge: true });

  // ── Histórico de mensagens (atendimentos/{id}/mensagens) ───────────────
  const mensagens = [
    { id: 'wamid.SEED_IN_1', actorType: 'customer', text: 'Oi! Preciso de um orçamento para 2 chapas personalizadas.', createdAt: now - 10 * 60 * 1000 },
    { id: 'wamid.SEED_IN_2', actorType: 'customer', text: 'São 2 chapas de ACM branco, 500x400mm, com a frase "VR Marcas" gravada.', createdAt: now - 8 * 60 * 1000 },
    { id: 'wamid.SEED_IN_3_FOTO', actorType: 'customer', text: 'Segue uma foto de referência do acabamento que eu quero.', attachments: [{ tipo: 'imagem', externalMessageId: 'wamid.SEED_FOTO_1' }], createdAt: now - 7 * 60 * 1000 },
    { id: 'pending_SEED_OUT_1', actorType: 'valeria', text: 'Vou verificar esse material para você, um instante.', createdAt: now - 6 * 60 * 1000, deliveryStatus: 'sent' },
    { id: 'wamid.SEED_IN_4', actorType: 'customer', text: 'Pode me ajudar com esse material? Preciso saber o preço.', createdAt: now - 2 * 60 * 1000 },
  ];
  for (const m of mensagens) {
    await db.collection('atendimentos').doc(ATENDIMENTO_ID).collection('mensagens').doc(m.id).set({
      id: m.id,
      atendimentoId: ATENDIMENTO_ID,
      providerMessageId: m.id,
      idempotencyKey: m.id,
      actorType: m.actorType,
      actorId: null,
      actorName: m.actorType === 'valeria' ? 'Valéria' : null,
      text: m.text,
      attachments: m.attachments || [],
      deliveryStatus: m.deliveryStatus || 'sent',
      provider: 'meta',
      createdAt: m.createdAt,
    }, { merge: false });
  }

  // ── Registro de intake de foto sintética (valeria_meta_image_intake) ───
  // Gera um PNG mínimo (1x1) local — nunca uma foto real de cliente.
  const fs = require('fs');
  const pngPath = '/private/tmp/claude-501/-Users-gbsgabriel-Desktop-ERP-VR---go-live/001a094e-1594-451c-83b8-d814c92053bb/scratchpad/synthetic_1x1.png';
  const PNG_1x1_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  fs.writeFileSync(pngPath, Buffer.from(PNG_1x1_BASE64, 'base64'));

  const bucket = admin.storage().bucket('erp-vrmarcas-homolog-valeria-images');
  const storagePath = `valeria_meta_images_private/${PHONE_NUMBER_ID}/wamid.SEED_FOTO_1.png`;
  await bucket.upload(pngPath, { destination: storagePath, metadata: { contentType: 'image/png' } });

  await db.collection('valeria_meta_image_intake').doc('wamid.SEED_FOTO_1').set({
    externalMessageId: 'wamid.SEED_FOTO_1',
    conversationId: CONVERSA_ID,
    phoneNumberId: PHONE_NUMBER_ID,
    from: FROM,
    mediaId: 'media_sintetico_teste',
    caption: 'Referência de acabamento desejado (sintética, não é uma foto real de cliente).',
    status: 'stored',
    storagePath,
    mimeType: 'image/png',
    errorCode: null,
    receivedAt: now - 7 * 60 * 1000,
    visualObservations: ['Acabamento fosco, superfície lisa, cor branca uniforme.'],
    visualObservationsAt: now - 7 * 60 * 1000,
  });

  console.log('SEED_OK', JSON.stringify({ ATENDIMENTO_ID, CONVERSA_ID, VENDOR_EMAIL, VENDOR_PASSWORD, vendorUid: user.uid }));
}

main().then(() => process.exit(0)).catch((e) => { console.error('SEED_FAIL', e); process.exit(1); });
