#!/usr/bin/env node
/** refino_real.js — cenários do teste final (presente, cross-sell, produto da página, WhatsApp, conhecimento) em HOMOLOGAÇÃO com GPT-5-mini real. Timeout em cada chamada. */
'use strict';
const fs = require('fs');
const FN = 'https://us-central1-erp-vrmarcas-homolog.cloudfunctions.net/valeriaWebChat';
const H0 = { 'Content-Type': 'application/json', Origin: 'https://vitredecor.com' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f = (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(45000) });
(async () => {
  const out = process.argv[2]; const only = process.argv[3] ? process.argv[3].split(',') : null;
  const cat = (await (await f('https://vitredecor.com/products.json?limit=250')).json()).products;
  const h = (re) => '/products/' + cat.find((p) => re.test(p.title)).handle;
  const S = {
    G1: { page: '/', turns: ['Quero dar um presente', 'Quero gastar até R$ 500'] },
    G2: { page: '/', turns: ['Quero dar um presente', 'Não tenho orçamento definido'] },
    X1: { page: h(/Bon[eé]s.*Asti/i), turns: ['O que combina com esse produto?'] },
    X2: { page: h(/Maquiagem em Acr[ií]lico Cesena/i), turns: ['O que combina com essa peça?'] },
    W1: { page: h(/Bon[eé]s.*Asti/i), turns: ['Quero aumentar as medidas desse organizador para comportar mais bonés'] },
    P1: { page: h(/Forli/i), turns: ['Qual o tamanho dessa?', 'Quanto fica no Pix?', 'Tem como fazer em outra medida?'] },
    K2: { page: '/', each: true, turns: ['Tem desconto no Pix?', 'Como guardar as peças?', 'Vocês fazem em outra medida?', 'Pode ir no micro-ondas?'] },
    K3: { page: '/', each: true, turns: ['Como guardar as peças?', 'Posso limpar com álcool?', 'Tem garantia contra defeito de fabricação?', 'Posso devolver se eu não gostar?'] },
    K: { page: '/', each: true, turns: ['Posso parcelar em quantas vezes?', 'Tem desconto no Pix?', 'Qual o prazo de produção?', 'E o prazo de transporte, quanto é?', 'Posso devolver se eu não gostar?', 'Tem garantia contra defeito de fabricação?', 'Posso limpar o acrílico com álcool?', 'Posso limpar com detergente neutro?', 'Pode ficar no sol?', 'Pode ir no micro-ondas?', 'Como guardar as peças?', 'Vocês fazem em outra medida?', 'Qual o e-mail de atendimento?'] },
  };
  const res = [];
  for (const [k, sc] of Object.entries(S)) {
    if (only && !only.includes(k)) continue;
    let tok = null; let after = 0;
    for (const text of sc.turns) {
      if (!tok || sc.each) { const s = await (await f(FN + '/session', { method: 'POST', headers: H0, body: JSON.stringify({ pagePath: sc.page }) })).json(); tok = s.token; after = 0; }
      await sleep(2800); const t0 = Date.now();
      const r = await f(FN + '/message', { method: 'POST', headers: { ...H0, 'X-Valeria-Session': tok }, body: JSON.stringify({ text, clientMessageId: 'rf' + Date.now() + Math.random().toString(36).slice(2, 6), pagePath: sc.page, after }) });
      const j = await r.json(); const ms = Date.now() - t0; const msgs = j.messages || []; after = Math.max(after, ...msgs.map((m) => m.createdAt || 0)); const v = msgs.filter((m) => m.from === 'valeria').pop() || {};
      res.push({ k, user: text, ms, reason: j.reason, text: v.text, cards: (v.cards || []).map((c) => c.title), action: v.action ? { label: v.action.label, url: v.action.url } : null });
      console.log(k, ms + 'ms', text.slice(0, 40), '→', (v.text || '').slice(0, 60).replace(/\n/g, ' '));
      fs.writeFileSync(out, JSON.stringify(res, null, 1));
    }
  }
  console.log('FIM');
})().catch((e) => { console.error('ERRO', e.message); process.exit(1); });
