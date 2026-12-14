#!/usr/bin/env node
/**
 * piloto_retomada_sessao_teste.js — apoio ao PILOTO RESTRITO da retomada no site (somente sessão interna de teste).
 * Nunca imprime credenciais. Só LÊ o Firestore (REST + gcloud) e usa os endpoints PÚBLICOS do próprio chat.
 *
 *   criar-sessao --key-file <arquivo> [--out <arquivo>]   cria uma sessão de TESTE no site real (credencial de teste via header;
 *                                                         fora do navegador, pois o CORS não aceita esse header); grava o token
 *                                                         em --out (permissão 600) e imprime só a hora e o id do atendimento
 *   estado --token-file <arquivo>                         mostra (somente leitura): isTeste, horas (UTC e Brasília) da última
 *                                                         interação, nº de tentativas de retomada do atendimento, flag e restrição
 *   apagar --token-file <arquivo>                         apaga a conversa de teste pelo endpoint /forget do próprio chat
 * Padrões: projeto erp-vrmarcas; API https://us-central1-erp-vrmarcas.cloudfunctions.net/valeriaWebChat.
 * Injeção no navegador (loja real): localStorage['vitre_valeria_session_v1'] = <token> e recarregar a página.
 */
'use strict';
const fs = require('fs'); const crypto = require('crypto'); const { execSync } = require('child_process');
const A = process.argv.slice(2); const cmd = A[0];
const arg = (n, d) => { const i = A.indexOf(n); return i >= 0 ? A[i + 1] : d; };
const PROJECT = arg('--project', 'erp-vrmarcas');
const API = arg('--api', `https://us-central1-${PROJECT}.cloudfunctions.net/valeriaWebChat`);
const ORIGIN = 'https://vitredecor.com';
const brt = (ms) => new Date(ms - 3 * 3600e3).toISOString().replace('Z', '-03:00');
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const fsTok = () => execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const H = () => ({ Authorization: 'Bearer ' + fsTok(), 'x-goog-user-project': PROJECT });
const dec = (f) => { if (!f) return null; const [t, v] = Object.entries(f)[0]; if (t === 'mapValue') return Object.fromEntries(Object.entries(v.fields || {}).map(([k, x]) => [k, dec(x)])); if (t === 'arrayValue') return (v.values || []).map(dec); if (t === 'integerValue' || t === 'doubleValue') return Number(v); return v; };
const doc = async (p) => { const r = await fetch(`${BASE}/${p}`, { headers: H() }); const j = await r.json(); return j.error ? null : Object.fromEntries(Object.entries(j.fields || {}).map(([k, v]) => [k, dec(v)])); };

(async () => {
  if (cmd === 'criar-sessao') {
    const kf = arg('--key-file'); if (!kf) throw new Error('--key-file obrigatório');
    const key = fs.readFileSync(kf, 'utf8').trim(); const out = arg('--out', 'sessao_teste_piloto.token');
    const r = await fetch(API + '/session', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'X-Valeria-Test-Key': key }, body: JSON.stringify({ pagePath: '/' }) });
    const j = await r.json(); if (r.status !== 201 || !j.token) throw new Error('sessão não criada: HTTP ' + r.status);
    fs.writeFileSync(out, j.token, { mode: 0o600 });
    const s = await doc(`valeria_web_sessions/${hash(j.token)}`);
    console.log(JSON.stringify({ criadaEm: brt(Date.now()), arquivoToken: out, atendimentoId: s && s.atendimentoId, sessaoDeTeste: !!(s && s.isTeste) }));
    if (!(s && s.isTeste)) { console.error('ATENÇÃO: a sessão NÃO é de teste — não use; rode "apagar".'); process.exit(3); }
  } else if (cmd === 'estado') {
    const token = fs.readFileSync(arg('--token-file'), 'utf8').trim();
    const s = await doc(`valeria_web_sessions/${hash(token)}`); if (!s) { console.log(JSON.stringify({ sessao: 'inexistente (expirada ou apagada)' })); return; }
    const a = await doc(`atendimentos/${s.atendimentoId}`) || {};
    const t = await fetch(`${BASE}:runQuery`, { method: 'POST', headers: { ...H(), 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'valeria_recuperacao_tentativas' }], where: { fieldFilter: { field: { fieldPath: 'atendimentoId' }, op: 'EQUAL', value: { stringValue: s.atendimentoId } } }, limit: 10 } }) }).then((r) => r.json());
    const tent = (Array.isArray(t) ? t : []).filter((x) => x.document).map((x) => { const f = Object.fromEntries(Object.entries(x.document.fields).map(([k, v]) => [k, dec(v)])); return { canal: f.canal, etapa: f.etapa, desfecho: f.desfecho, emUTC: new Date(f.em).toISOString(), emBRT: brt(f.em) }; });
    const cfg = (await doc('erp_vr/valeria_yever_config')) || {}; const rc = cfg.recuperacao || {};
    console.log(JSON.stringify({ agoraBRT: brt(Date.now()), atendimentoId: s.atendimentoId, isTeste: a.isTeste === true, ultimaInteracaoUTC: a.ultimaInteracaoEm ? new Date(a.ultimaInteracaoEm).toISOString() : null, ultimaInteracaoBRT: a.ultimaInteracaoEm ? brt(a.ultimaInteracaoEm) : null, recomendados: ((a.resumoComercial || {}).produtosRecomendados || []).map((p) => p.titulo), retomadaSite: a.retomadaSite || null, tentativas: tent, flag: { siteResume: rc.siteResume === true, externalChannels: rc.externalChannels === true, somenteSessoesDeTeste: rc.somenteSessoesDeTeste !== false } }, null, 2));
  } else if (cmd === 'apagar') {
    const token = fs.readFileSync(arg('--token-file'), 'utf8').trim();
    const r = await fetch(API + '/forget', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'X-Valeria-Session': token }, body: '{}' });
    console.log(JSON.stringify({ apagada: r.status === 200, http: r.status }));
  } else { console.error('Uso: criar-sessao|estado|apagar (ver cabeçalho)'); process.exit(2); }
})().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
