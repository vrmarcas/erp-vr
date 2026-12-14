#!/usr/bin/env node
/**
 * conferir_cotacao_caixas.js — SÓ LEITURA/LOCAL. Confere a cotação das 29 caixas de embalagem da Vitre quando chegar preenchida
 * e gera o mapa `embalagemPorCaixaCents` pronto para o campo "Custo de embalagem por caixa" da Central (formato `caixa=centavos; ...`).
 *
 * Entrada: CSV no formato do modelo `Vitre_embalagens_para_preenchimento_2026-12-11.csv` (separador `;`, decimal com vírgula):
 *   Caixa (CxLxA cm);Variantes da loja;Produtos no ERP;Custo unitario (R$);Fornecedor;Desconto por volume
 *
 * Confere: as 29 caixas presentes (e só elas), sem duplicatas, custo numérico e plausível (> 0; avisos para valores suspeitos),
 * chaves normalizadas como `normCaixa` de vitre_financeiro_core.ts (maiúsculas, sem espaços, vírgula -> ponto).
 * Não acessa rede, Firestore nem grava nada (só imprime; `--json-out arquivo` grava o JSON localmente se pedido).
 *
 *   node scripts/vitre_web_chat/conferir_cotacao_caixas.js cotacao.csv [--json-out saida.json]
 * Saída: código 0 = pronto (29/29, sem erros); 1 = pendências; 2 = uso incorreto.
 */
'use strict';
const fs = require('fs');

const CAIXAS_ESPERADAS = [
  '14X40X30', '16X11X4', '19.5X19.5X20', '20X20X20', '24X18X13', '27X18X9', '30X15X25', '30X20X20', '32X32X26', '33X22X12',
  '33X24X40', '35X30X12', '38.5X32.5X10', '40X30X14', '46X32X25', '46X32X32', '48X37X12', '53X35X8', '53X35X15', '53X35X25',
  '53X35X35', '65X35X25', '65X35X35', '70X40X40', '70X50X15', '70X50X40', '70X50X50', '70X50X80', '90X55X15',
];
const CABECALHO_MODELO = 'Caixa (CxLxA cm);Variantes da loja;Produtos no ERP;Custo unitario (R$);Fornecedor;Desconto por volume';
const CUSTO_MIN_SUSPEITO_CENTS = 50;      // abaixo de R$ 0,50 pede conferência
const CUSTO_MAX_SUSPEITO_CENTS = 20000;   // acima de R$ 200,00 pede conferência

/** Mesma normalização de `normCaixa` (vitre_financeiro_core.ts); o "×" tipográfico vira "X" antes. */
const normCaixa = (c) => (c ? String(c).replace(/×/g, 'X').toUpperCase().replace(/\s+/g, '').replace(/,/g, '.') : null);

const semAcento = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** CSV simples com `;`, aspas duplas e `""` escapado. Ignora BOM e linhas em branco. */
function parseCsv(texto) {
  const t = String(texto).replace(/^﻿/, '');
  const linhas = []; let campo = ''; let linha = []; let aspas = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (aspas) {
      if (ch === '"') { if (t[i + 1] === '"') { campo += '"'; i++; } else aspas = false; } else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === ';') { linha.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; linha.push(campo); campo = ''; if (linha.some((c) => c.trim() !== '')) linhas.push(linha); linha = []; }
    else campo += ch;
  }
  linha.push(campo); if (linha.some((c) => c.trim() !== '')) linhas.push(linha);
  return linhas;
}

/** "R$ 12,50", "12,50", "1.234,56", "12.50" -> centavos inteiros; null se não for número claro. */
function parseCustoCents(bruto) {
  let s = String(bruto ?? '').replace(/R\$/gi, '').replace(/\s+/g, '');
  if (!s) return { cents: null, motivo: 'vazio' };
  if (/[^0-9.,\-]/.test(s)) return { cents: null, motivo: 'não numérico' };
  if (s.includes(',')) {
    if (!/^-?\d{1,3}(\.\d{3})*,\d{1,4}$|^-?\d+,\d{1,4}$/.test(s)) return { cents: null, motivo: 'formato de número inválido' };
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes('.')) {
    if (!/^-?\d+\.\d{1,2}$/.test(s)) return { cents: null, motivo: 'ponto ambíguo (use vírgula decimal)' };
  } else if (!/^-?\d+$/.test(s)) return { cents: null, motivo: 'formato de número inválido' };
  const v = Number(s);
  if (!Number.isFinite(v)) return { cents: null, motivo: 'não numérico' };
  return { cents: Math.round(v * 100), motivo: null };
}

const volume = (chave) => chave.split('X').reduce((a, n) => a * Number(n), 1);

function conferirCotacao(textoCsv, esperadas = CAIXAS_ESPERADAS) {
  const erros = []; const avisos = [];
  const linhas = parseCsv(textoCsv);
  if (!linhas.length) return { pronto: false, erros: [{ tipo: 'arquivo_vazio', detalhe: 'CSV sem linhas' }], avisos, embalagemPorCaixaCents: {}, textoCentral: '', resumo: { esperadas: esperadas.length, validas: 0 }, linhas: [] };
  const cab = linhas[0].map(semAcento);
  const idx = (pred) => cab.findIndex(pred);
  const iCaixa = idx((c) => c.startsWith('caixa'));
  const iCusto = idx((c) => c.startsWith('custo'));
  const iForn = idx((c) => c.startsWith('fornecedor'));
  const iDesc = idx((c) => c.startsWith('desconto'));
  if (iCaixa < 0 || iCusto < 0) return { pronto: false, erros: [{ tipo: 'cabecalho', detalhe: `cabeçalho sem coluna "Caixa" ou "Custo unitario (R$)"; esperado: ${CABECALHO_MODELO}` }], avisos, embalagemPorCaixaCents: {}, textoCentral: '', resumo: { esperadas: esperadas.length, validas: 0 }, linhas: [] };

  const porChave = new Map(); // chave -> [{linha, cents, bruto}]
  const detalhes = [];
  linhas.slice(1).forEach((cols, n) => {
    const nLinha = n + 2;
    const chave = normCaixa(cols[iCaixa] ?? '');
    if (!chave) { avisos.push({ tipo: 'linha_sem_caixa', linha: nLinha, detalhe: 'linha sem tamanho de caixa (ignorada)' }); return; }
    if (!/^[0-9]+(\.[0-9]+)?(X[0-9]+(\.[0-9]+)?){2}$/.test(chave)) { erros.push({ tipo: 'chave_invalida', linha: nLinha, caixa: chave, detalhe: `tamanho "${cols[iCaixa]}" não segue CxLxA` }); return; }
    const { cents, motivo } = parseCustoCents(cols[iCusto]);
    const reg = { linha: nLinha, chave, bruto: String(cols[iCusto] ?? '').trim(), cents, motivo, fornecedor: iForn >= 0 ? String(cols[iForn] ?? '').trim() : '', descontoVolume: iDesc >= 0 ? String(cols[iDesc] ?? '').trim() : '' };
    detalhes.push(reg);
    if (!porChave.has(chave)) porChave.set(chave, []);
    porChave.get(chave).push(reg);
  });

  const validas = {};
  for (const [chave, regs] of porChave) {
    if (regs.length > 1) {
      const cs = new Set(regs.map((r) => r.cents));
      if (cs.size === 1 && regs[0].cents != null) avisos.push({ tipo: 'duplicada_igual', caixa: chave, linhas: regs.map((r) => r.linha), detalhe: 'caixa repetida com o mesmo custo (usada uma vez)' });
      else { erros.push({ tipo: 'duplicada_conflito', caixa: chave, linhas: regs.map((r) => r.linha), detalhe: `caixa repetida com custos diferentes (${regs.map((r) => r.bruto || 'vazio').join(' | ')})` }); continue; }
    }
    const r = regs[0];
    if (r.cents == null) { erros.push({ tipo: r.motivo === 'vazio' ? 'custo_ausente' : 'custo_invalido', caixa: chave, linha: r.linha, detalhe: `custo ${r.motivo}${r.bruto ? ` ("${r.bruto}")` : ''}` }); continue; }
    if (!(r.cents > 0)) { erros.push({ tipo: 'custo_nao_positivo', caixa: chave, linha: r.linha, detalhe: `custo deve ser maior que zero ("${r.bruto}")` }); continue; }
    if (r.cents < CUSTO_MIN_SUSPEITO_CENTS) avisos.push({ tipo: 'custo_suspeito_baixo', caixa: chave, linha: r.linha, detalhe: `R$ ${(r.cents / 100).toFixed(2).replace('.', ',')} é muito baixo: confirmar` });
    if (r.cents > CUSTO_MAX_SUSPEITO_CENTS) avisos.push({ tipo: 'custo_suspeito_alto', caixa: chave, linha: r.linha, detalhe: `R$ ${(r.cents / 100).toFixed(2).replace('.', ',')} é muito alto: confirmar` });
    if (r.descontoVolume) avisos.push({ tipo: 'desconto_por_volume', caixa: chave, linha: r.linha, detalhe: `desconto por volume informado ("${r.descontoVolume}"): o custo unitário deve ser o praticado na quantidade esperada` });
    validas[chave] = r.cents;
  }

  const set = new Set(esperadas);
  const faltando = esperadas.filter((c) => !porChave.has(c));
  for (const c of faltando) erros.push({ tipo: 'caixa_faltando', caixa: c, detalhe: 'caixa não aparece no arquivo' });
  for (const chave of porChave.keys()) if (!set.has(chave)) avisos.push({ tipo: 'caixa_fora_das_esperadas', caixa: chave, detalhe: 'não é uma das 29 caixas esperadas (não entra no mapa)' });

  // Coerência: caixa com volume >= 2x maior custando MENOS que a menor costuma ser erro de digitação.
  const ordenadas = esperadas.filter((c) => validas[c] != null).sort((a, b) => volume(a) - volume(b));
  for (let i = 0; i < ordenadas.length; i++) for (let j = i + 1; j < ordenadas.length; j++) {
    if (volume(ordenadas[j]) >= 2 * volume(ordenadas[i]) && validas[ordenadas[j]] < validas[ordenadas[i]]) {
      avisos.push({ tipo: 'custo_incoerente_com_tamanho', caixa: ordenadas[j], detalhe: `${ordenadas[j]} (volume ≥ 2x) custa menos que ${ordenadas[i]}: conferir` }); break;
    }
  }

  const embalagemPorCaixaCents = {};
  for (const c of esperadas) if (validas[c] != null) embalagemPorCaixaCents[c] = validas[c];
  const textoCentral = Object.entries(embalagemPorCaixaCents).map(([k, v]) => `${k}=${v}`).join('; ');
  const pronto = erros.length === 0 && Object.keys(embalagemPorCaixaCents).length === esperadas.length;
  return {
    pronto, erros, avisos, embalagemPorCaixaCents, textoCentral,
    resumo: { esperadas: esperadas.length, validas: Object.keys(embalagemPorCaixaCents).length, faltando: faltando.length, erros: erros.length, avisos: avisos.length },
    linhas: detalhes.map(({ linha, chave, cents, fornecedor, descontoVolume }) => ({ linha, caixa: chave, cents, fornecedor, descontoVolume })),
  };
}

function main(argv) {
  const arq = argv.find((a) => !a.startsWith('--'));
  const iOut = argv.indexOf('--json-out');
  const saida = iOut >= 0 ? argv[iOut + 1] : null;
  if (!arq || (iOut >= 0 && !saida)) { console.error('Uso: node conferir_cotacao_caixas.js <cotacao.csv> [--json-out saida.json]'); return 2; }
  let texto; try { texto = fs.readFileSync(arq, 'utf8'); } catch (e) { console.error(`Não consegui ler ${arq}: ${e.message}`); return 2; }
  const r = conferirCotacao(texto);
  console.log(`Caixas válidas: ${r.resumo.validas}/${r.resumo.esperadas} · erros: ${r.erros.length} · avisos: ${r.avisos.length}`);
  for (const e of r.erros) console.log(`  [ERRO] ${e.caixa ?? ''}${e.linha ? ` (linha ${e.linha})` : ''}: ${e.detalhe}`);
  for (const a of r.avisos) console.log(`  [aviso] ${a.caixa ?? ''}${a.linha ? ` (linha ${a.linha})` : ''}: ${a.detalhe}`);
  if (r.pronto) {
    console.log('\nPRONTO. Cole em Central > "Custo de embalagem por caixa":\n' + r.textoCentral + '\n');
    console.log('JSON embalagemPorCaixaCents:\n' + JSON.stringify(r.embalagemPorCaixaCents, null, 2));
  } else console.log('\nNÃO PRONTO: corrija as pendências acima antes de usar o mapa (um mapa parcial subestima o custo de embalagem).');
  if (saida) { fs.writeFileSync(saida, JSON.stringify({ pronto: r.pronto, embalagemPorCaixaCents: r.embalagemPorCaixaCents, textoCentral: r.textoCentral, erros: r.erros, avisos: r.avisos }, null, 2) + '\n'); console.log(`JSON gravado em ${saida}`); }
  return r.pronto ? 0 : 1;
}

module.exports = { conferirCotacao, parseCsv, parseCustoCents, normCaixa, CAIXAS_ESPERADAS, CABECALHO_MODELO };
if (require.main === module) process.exit(main(process.argv.slice(2)));
