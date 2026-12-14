/**
 * ensaio_retomada_tempo_real.js — Fase 5 (5.5): ENSAIO da retomada no site com o INTERVALO REAL (1 h) em ambiente isolado.
 * Emulator (projeto demo-erp-homolog, portas próprias 8282/5202 — nunca produção) + modelo roteirizado + loja simulada.
 *
 * Uso (deixa rodando ~65 min):
 *   PATH=/opt/homebrew/opt/openjdk/bin:$PATH node scripts/vitre_web_chat/ensaio_retomada_tempo_real.js
 * Variáveis: ENSAIO_INTERVALO_MIN (padrão 61 = ESPERA_MIN_MS de 60 min + 1), ENSAIO_SAIDA (arquivo JSON do relatório).
 *
 * O que faz (relógio REAL, nenhum Date.now simulado):
 *   t0   : 3 conversas fictícias (A normal, B com pedido pago atribuído, C em atendimento humano), cada uma com recomendação
 *          real da ValerIA (modelo roteirizado) + evento de carrinho gravado no Firestore (equivale ao cart_add do widget).
 *   +1m  : A volta cedo → sem aviso (jornada recente).
 *   +30m : A volta → sem aviso.
 *   +61m : A, B e C voltam. Esperado: A recebe aviso de carrinho UMA vez; B (pago) e C (humano) não; ledger com 1 tentativa 'site'.
 *   +61m : A volta de novo → sem aviso (mesmo evento). Relatório com horas de saída e volta.
 * A caixa do widget usa exatamente o campo `retomada` desta resposta (validado no navegador em 2026-12-13).
 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const ROOT = path.join(__dirname, '..', '..');
const P = { fs: 8282, fn: 5202, oai: 18289, shop: 18290 };
const SAIDA = process.env.ENSAIO_SAIDA || path.join(ROOT, 'ensaio_retomada_resultado.json');
const INTERVALO_MIN = Number(process.env.ENSAIO_INTERVALO_MIN || 61);

if (!process.argv.includes('--inner')) {
  // ── lançador: arquivos locais FALSOS (só emulador), sobe o Emulator e roda este arquivo por dentro ──
  const SECRET = path.join(ROOT, 'functions-valeria', '.secret.local'); const ENV = path.join(ROOT, 'functions-valeria', '.env.local');
  fs.writeFileSync(SECRET, 'VALERIA_VITRE_OPENAI_API_KEY=e2e-fake-openai-key-not-real\n');
  fs.writeFileSync(ENV, `VALERIA_WEB_OPENAI_BASE_URL=http://127.0.0.1:${P.oai}/v1\nVALERIA_WEB_SHOPIFY_BASE_URL=http://127.0.0.1:${P.shop}\nVALERIA_WEB_CONFIG_CACHE_MS=0\nVALERIA_BUDGET_SWEEP_MS=0\n`);
  const cleanup = () => { for (const f of [SECRET, ENV]) { try { fs.unlinkSync(f); } catch (e) {} } };
  process.on('exit', cleanup);
  const child = spawn('firebase', ['emulators:exec', '--config', 'firebase-e2e-ensaio-retomada.json', '--project', 'demo-erp-homolog', '--only', 'firestore,auth,functions', `node scripts/vitre_web_chat/ensaio_retomada_tempo_real.js --inner`], {
    cwd: ROOT, detached: true, stdio: 'inherit', env: { ...process.env, PATH: '/opt/homebrew/opt/openjdk/bin:' + process.env.PATH },
  });
  const wd = setTimeout(() => { console.error('[ensaio] TIMEOUT'); try { process.kill(-child.pid, 'SIGKILL'); } catch (e) {} cleanup(); process.exit(1); }, (INTERVALO_MIN + 40) * 60000);
  child.on('exit', (code) => { clearTimeout(wd); cleanup(); process.exit(code === null ? 1 : code); });
  return;
}

// ── dentro do Emulator ──
const admin = require(path.join(ROOT, 'functions', 'node_modules', 'firebase-admin'));
if (!admin.apps.length) admin.initializeApp({ projectId: 'demo-erp-homolog' });
const { startFakeOpenAI, startFakeShopify } = require('./fake_servers');
const FN = `http://127.0.0.1:${P.fn}/demo-erp-homolog/us-central1/valeriaWebChat`;
const ORIGIN = 'http://localhost:5055';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hora = (d = new Date()) => ({ iso: d.toISOString(), brt: new Date(d.getTime() - 3 * 3600e3).toISOString().replace('Z', '-03:00') });
const rel = { iniciado: hora(), intervaloMin: INTERVALO_MIN, passos: [], resultado: null };
const salvar = () => fs.writeFileSync(SAIDA, JSON.stringify(rel, null, 2));
const passo = (nome, dados) => { const p = { nome, ...hora(), ...dados }; rel.passos.push(p); salvar(); console.log(`[ensaio ${p.brt}] ${nome}`, JSON.stringify(dados)); };

async function call(route, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN };
  if (token) headers['X-Valeria-Session'] = token;
  const r = await fetch(FN + route, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const raw = await r.text(); let json = null; try { json = JSON.parse(raw); } catch (e) {}
  return { status: r.status, json };
}
const atdIdDe = async (db, token) => (await db.collection('valeria_web_sessions').doc(crypto.createHash('sha256').update(token).digest('hex')).get()).data().atendimentoId;

(async () => {
  await startFakeOpenAI(P.oai); await startFakeShopify(P.shop);
  const db = admin.firestore();
  await db.collection('erp_vr').doc('valeria_web_config').set({ enabled: true, aiEnabled: true, allowedOrigins: [ORIGIN], minIntervalMsPerSession: 800, whatsappNumber: '5562900000000', features: { cartAdd: true, cartView: true, complements: true, upsell: true, combos: true, metrics: true } });
  await db.collection('erp_vr').doc('valeria_yever_config').set({ recuperacao: { siteResume: true, externalChannels: false } });
  passo('ambiente', { firestore: `127.0.0.1:${P.fs}`, functions: `127.0.0.1:${P.fn}`, flag: 'recuperacao.siteResume=true (somente neste emulador)' });

  // ── t0: três conversas fictícias com recomendação real e carrinho ──
  const conversas = {};
  for (const k of ['A_normal', 'B_pedido_pago', 'C_humano']) {
    const s = await call('/session', { method: 'POST', body: { pagePath: '/' } });
    if (s.status !== 201) throw new Error('sessão não criada ' + s.status);
    const token = s.json.token; await sleep(1000);
    const m = await call('/message', { method: 'POST', token, body: { text: 'Quero um porta vinho', clientMessageId: crypto.randomBytes(8).toString('hex'), pagePath: '/' } });
    if (m.status !== 200) throw new Error('mensagem falhou ' + m.status + ' ' + JSON.stringify(m.json));
    const atd = await atdIdDe(db, token);
    await db.collection('valeria_web_events').doc('ensaio_cart_' + atd).set({ channelId: 'web_vitre', atendimentoId: atd, type: 'cart_add', createdAt: Date.now() });
    const d = (await db.collection('atendimentos').doc(atd).get()).data();
    conversas[k] = { token, atd, recomendados: ((d.resumoComercial || {}).produtosRecomendados || []).map((p) => p.titulo), ultimaInteracaoEm: d.ultimaInteracaoEm };
    await sleep(1000);
  }
  await db.collection('valeria_web_orders').doc('yv_ensaio_pago').set({ everPaid: true, attribution: { atendimentoId: conversas.B_pedido_pago.atd, nivel: 'confirmada' } });
  await db.collection('atendimentos').doc(conversas.C_humano.atd).set({ modoAtendimento: 'humano' }, { merge: true });
  const t0 = Date.now();
  rel.saida = { ...hora(new Date(t0)), nota: 'hora da saída dos visitantes (última interação das conversas fictícias)' };
  passo('saida_dos_visitantes', { A_recomendados: conversas.A_normal.recomendados, A_ultimaInteracaoEm: new Date(conversas.A_normal.ultimaInteracaoEm).toISOString() });

  const voltar = async (k) => { const r = await call('/session', { method: 'POST', token: conversas[k].token, body: { pagePath: '/' } }); return { status: r.status, resumed: r.json && r.json.resumed, retomada: r.json ? r.json.retomada : undefined }; };
  const ate = async (min) => { const alvo = t0 + min * 60000; const falta = alvo - Date.now(); if (falta > 0) await sleep(falta); };
  const ledger = async () => (await db.collection('valeria_recuperacao_tentativas').get()).docs.map((d) => ({ atendimentoId: d.get('atendimentoId'), canal: d.get('canal'), etapa: d.get('etapa'), desfecho: d.get('desfecho'), em: new Date(d.get('em')).toISOString() }));

  await ate(1); const r1 = await voltar('A_normal'); passo('volta_A_+1min', { esperado: 'sem aviso', obtido: r1 }); const ok1 = r1.retomada === null;
  await ate(30); const r30 = await voltar('A_normal'); passo('volta_A_+30min', { esperado: 'sem aviso', obtido: r30 }); const ok30 = r30.retomada === null;
  await ate(INTERVALO_MIN);
  const volta = hora(); rel.volta = { ...volta, nota: `hora da volta (${INTERVALO_MIN} min após a saída)` };
  const rA = await voltar('A_normal'); const rB = await voltar('B_pedido_pago'); const rC = await voltar('C_humano');
  passo('volta_A_B_C_apos_intervalo', { A: rA, B: rB, C: rC });
  const rA2 = await voltar('A_normal'); passo('volta_A_repetida', { esperado: 'sem aviso (mesmo evento)', obtido: rA2 });
  const led = await ledger(); passo('ledger', { tentativas: led });

  const okA = !!(rA.retomada && rA.retomada.etapa === 'carrinho' && !/desconto|cupom|%/i.test(rA.retomada.texto)); const okB = rB.retomada === null; const okC = rC.retomada === null; const okRep = rA2.retomada === null;
  const okLed = led.length === 1 && led[0].canal === 'site' && led[0].desfecho === 'executada' && led[0].atendimentoId === conversas.A_normal.atd;
  rel.resultado = { aprovado: ok1 && ok30 && okA && okB && okC && okRep && okLed, criterios: { recente_1min_sem_aviso: ok1, recente_30min_sem_aviso: ok30, apos_intervalo_A_com_aviso: okA, B_pedido_pago_sem_aviso: okB, C_humano_sem_aviso: okC, repeticao_sem_aviso: okRep, ledger_uma_tentativa_site_executada: okLed } };
  rel.finalizado = hora(); salvar();
  console.log('[ensaio] RESULTADO', JSON.stringify(rel.resultado));
  process.exit(rel.resultado.aprovado ? 0 : 3);
})().catch((e) => { rel.erro = String(e && e.stack || e); salvar(); console.error('[ensaio] ERRO', e); process.exit(1); });
