/**
 * test_atd_abas_canal.js — abas WhatsApp / E-commerce de Atendimentos (index.html real, funções
 * extraídas pelo nome). Dados sintéticos; nenhuma rede, nenhuma IA.
 */
'use strict';
const fs = require('fs'); const path = require('path'); const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
function ext(n) { const i = html.indexOf('function ' + n + '('); let d = 0; const j = html.indexOf('{', i); for (let k = j; k < html.length; k++) { if (html[k] === '{') d++; else if (html[k] === '}') { d--; if (!d) return html.slice(i, k + 1); } } throw new Error(n); }
let pass = 0, fail = 0;
const t = (desc, fn) => { try { fn(); console.log('  ✅ ' + desc); pass++; } catch (e) { console.log('  ❌ ' + desc + '\n     ' + e.message); fail++; } };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ' esperado ' + JSON.stringify(b) + ' obtido ' + JSON.stringify(a)); };

function ambiente(cache, aba, extras) {
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, value: '', innerHTML: '', textContent: '', style: {}, classList: { toggle() {}, add() {}, remove() {} }, setAttribute() {}, getAttribute() { return null; } });
  const abaBtns = ['whatsapp', 'site', 'outros'].map((k) => ({ k, on: false, style: {}, getAttribute: () => k, setAttribute() {}, classList: { toggle(c, v) { if (c === 'on') this._o.on = v; }, _o: null } }));
  abaBtns.forEach((b) => { b.classList._o = b; });
  const store = {};
  const ctx = {
    ATD_CACHE: cache, ATD_FILTRO: 'todos', ATD_SELECTED_ID: null, _ATD_FORBIDDEN: false, _ATD_LOAD_ERROR: false, _ATD_LOADED: true,
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
    document: { getElementById: (id) => el(id), querySelectorAll: () => abaBtns },
    cfgEsc: (s) => String(s), atdModoLabel: () => ({ cls: '', txt: '' }), atdIniciais: () => 'V', atdFmtHora: () => '', atdHumanReasonLabel: (r) => r,
    ...extras,
  };
  vm.createContext(ctx);
  vm.runInContext(['atdCanalAba', 'atdSetAba', 'atdRenderAbas', 'atdRenderLista'].map(ext).join('\n') + '\nvar ATD_ABA = ' + JSON.stringify(aba) + ';', ctx);
  return { ctx, els, abaBtns, store };
}
const cards = (h) => (h.match(/atd-card-nome">([^<]+)/g) || []).map((x) => x.replace('atd-card-nome">', ''));

const CACHE = [
  { id: 'w1', channel: 'whatsapp', nome: 'Ana ChatVolt', marca: 'vr', naoLidas: 2, status: 'aberto', modoAtendimento: 'valeria' },
  { id: 'w2', channel: 'whatsapp_meta', nome: 'Bruno Meta', marca: 'vitre', naoLidas: 0, status: 'aberto', modoAtendimento: 'humano' },
  { id: 'w3', channel: 'whatsapp_meta', nome: 'Carla Meta', marca: 'indefinido', naoLidas: 1, status: 'resolvido', modoAtendimento: 'valeria' },
  { id: 's1', channel: 'site', nome: 'Visitante #1001', visitanteNumero: 1001, marca: 'vitre', naoLidas: 3, status: 'aguardando_humano', modoAtendimento: 'valeria' },
  { id: 's2', channel: 'site', nome: 'Marina Teste', visitanteNumero: 1002, marca: 'vitre', naoLidas: 0, status: 'aberto', modoAtendimento: 'valeria' },
  { id: 'o1', channel: 'erp_web', nome: 'Teste ERP', marca: 'indefinido', naoLidas: 1, status: 'aberto', modoAtendimento: 'valeria' },
  { id: 'o2', nome: 'Legado sem canal', naoLidas: 0, status: 'aberto' },
];
console.log('\n=== Abas de Atendimentos por canal (index.html real) ===\n');
t('WhatsApp mostra só whatsapp + whatsapp_meta (ChatVolt e Meta)', () => { const a = ambiente(CACHE, 'whatsapp'); a.ctx.atdRenderLista(); eq(cards(a.els.atdListaBody.innerHTML), ['Ana ChatVolt', 'Bruno Meta', 'Carla Meta']); });
t('E-commerce mostra só channel=site', () => { const a = ambiente(CACHE, 'site'); a.ctx.atdRenderLista(); eq(cards(a.els.atdListaBody.innerHTML).map((n) => n.trim()), ['Visitante #1001', 'Marina Teste']); });
t('Outros guarda erp_web e legado sem channel (nada some)', () => { const a = ambiente(CACHE, 'outros'); a.ctx.atdRenderLista(); eq(cards(a.els.atdListaBody.innerHTML), ['Teste ERP', 'Legado sem canal']); });
t('Toda conversa aparece em exatamente uma aba', () => { const tot = ['whatsapp', 'site', 'outros'].map((k) => { const a = ambiente(CACHE, k); a.ctx.atdRenderLista(); return cards(a.els.atdListaBody.innerHTML).length; }); eq(tot.reduce((x, y) => x + y, 0), CACHE.length); });
t('Contadores = conversas com não lidas por canal (WhatsApp 2, E-commerce 1, Outros 1)', () => { const a = ambiente(CACHE, 'whatsapp'); a.ctx.atdRenderLista(); eq([a.els.atdAbaN_whatsapp.textContent, a.els.atdAbaN_site.textContent, a.els.atdAbaN_outros.textContent], ['2', '1', '1']); });
t('Busca respeita a aba selecionada', () => { const a = ambiente(CACHE, 'site', {}); a.els.atdSearch = { value: 'meta' }; a.ctx.atdRenderLista(); eq(cards(a.els.atdListaBody.innerHTML), []); const b = ambiente(CACHE, 'whatsapp'); b.els.atdSearch = { value: 'meta' }; b.ctx.atdRenderLista(); eq(cards(b.els.atdListaBody.innerHTML), ['Bruno Meta', 'Carla Meta']); });
t('Filtro Resolvidos dentro da aba WhatsApp', () => { const a = ambiente(CACHE, 'whatsapp', { ATD_FILTRO: 'resolvidos' }); a.ctx.atdRenderLista(); eq(cards(a.els.atdListaBody.innerHTML), ['Carla Meta']); });
t('Filtro de marca (VR × Vitre × não definida) dentro do WhatsApp', () => { for (const [m, exp] of [['vr', ['Ana ChatVolt']], ['vitre', ['Bruno Meta']], ['indefinido', ['Carla Meta']]]) { const a = ambiente(CACHE, 'whatsapp'); a.els.atdFiltroMarca = { value: m }; a.ctx.atdRenderLista(); eq(cards(a.els.atdListaBody.innerHTML), exp, m); } });
t('Última aba é salva no navegador e trocar de aba não altera nenhum atendimento', () => { const snap = JSON.stringify(CACHE); const a = ambiente(CACHE, 'whatsapp'); a.ctx.atdSetAba('site'); eq(a.store.erp_atd_aba, 'site'); eq(JSON.stringify(CACHE), snap); });
t('Conta restrita (cache com 1 atendimento): contadores não revelam outros', () => { const a = ambiente([{ id: 'demo_meta_app_review', channel: 'whatsapp_meta', nome: 'Demo', naoLidas: 1, status: 'aberto' }], 'site'); a.ctx.atdRenderLista(); eq([a.els.atdAbaN_whatsapp.textContent, a.els.atdAbaN_site.textContent], ['1', '']); });
t('Aba "Outros" fica oculta quando não há conversa fora de WhatsApp/E-commerce', () => { const a = ambiente(CACHE.slice(0, 5), 'outros'); a.ctx.atdRenderLista(); eq(a.abaBtns.find((b) => b.k === 'outros').style.display, 'none'); eq(a.ctx.ATD_ABA, 'whatsapp'); });
t('Visitante com nome informado mantém o número (#1002) no card', () => { const a = ambiente(CACHE, 'site'); a.ctx.atdRenderLista(); if (!/Marina Teste <span[^>]*>· #1002/.test(a.els.atdListaBody.innerHTML)) throw new Error('sem #1002'); });
console.log(`\n${pass} passaram, ${fail} falharam.`);
process.exit(fail ? 1 : 0);
