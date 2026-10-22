/**
 * test_fase_3_6t_revisao_financeira_2026-10-22.js — Fase 3.6T, seção 7.
 *
 * Documenta e testa `orcAvaliarRevisaoFinanceira(orcExistente,
 * valorFinalNovoCents, recebidoCents)` (index.html) — a guarda financeira
 * que `_orcEditarOrcamento` (Cloud Function, Fase 3.6R) AINDA NÃO
 * reproduz, e por isso `orcEditarOrcamento` continua NÃO ligada à
 * interface (Etapa B bloqueada, ver relatório da Fase 3.6S/T).
 *
 * REGRA EXATA (lida direto do código, index.html:30085-30111):
 *   1. Se não há orçamento existente (`orcExistente` nulo), nunca precisa
 *      de revisão (é uma criação, não uma edição).
 *   2. Só entra em jogo se o orçamento tiver EXPOSIÇÃO FINANCEIRA REAL:
 *      `status === 'aprovado'` OU `crId` presente (uma Conta a Receber já
 *      foi criada a partir dele). Editar um orçamento "aguardando"
 *      (nunca aprovado, nunca virou dinheiro) NUNCA exige revisão —
 *      sobrescreve livremente, como sempre.
 *   3. Se o valor novo é IGUAL ao valor anterior (mesmo centavo), também
 *      não precisa de revisão — não é uma mudança de valor de fato.
 *   4. Caso contrário, SEMPRE retorna `precisaRevisao:true`. Dentro
 *      disso:
 *      a. Se o saldo novo (valorFinalNovo - recebido) ficaria NEGATIVO
 *         (reduzir o valor para menos do que já foi recebido de verdade),
 *         `bloqueado:true` — a UI (`_orcSalvarOrcamentoImpl`) RECUSA a
 *         operação (`showToast` + `return null`), nunca permite salvar.
 *         Esta é a proteção central: nunca dá pra "encolher" um
 *         orçamento para um valor menor que o dinheiro já recebido, por
 *         nenhum caminho.
 *      b. Caso contrário, `bloqueado:false` — a UI exige um `confirm()`
 *         explícito mostrando valor anterior/novo/saldo, E um
 *         `prompt()` de MOTIVO OBRIGATÓRIO (nunca aceita string vazia)
 *         antes de prosseguir. A revisão grava uma entrada em
 *         `orc.versoes[]` com `acao:'revisao_financeira'`,
 *         `valorFinalAnterior`, `recebidoNoMomento`, `saldoAnterior`,
 *         `saldoNovo` e `motivo` — o valor anterior NUNCA é apagado, só
 *         arquivado no histórico.
 *
 * O QUE `orcEditarOrcamento` (functions/src/orcamentos_operations.ts)
 * FAZ HOJE, EM COMPARAÇÃO: bloqueia só por `status` em
 * `['cancelado','recusado']` — edita livremente um orçamento "aprovado"
 * ou com `crId`, sem checar saldo, sem exigir motivo, sem o bloqueio da
 * alínea 4a acima. Conectá-la à interface SEM portar esta regra
 * regrediria uma proteção financeira real — por isso Etapa B continua
 * bloqueada.
 *
 * Uso: node scripts/test_fase_3_6t_revisao_financeira_2026-10-22.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

let passed = 0, failed = 0;
function test(desc, got, expected) {
  const g = JSON.stringify(got), e = JSON.stringify(expected);
  if (g === e) { console.log('  OK   ' + desc); passed++; }
  else { console.log('  FAIL ' + desc + '\n       esperado : ' + e + '\n       obtido   : ' + g); failed++; }
}

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function extractFn(name) {
  const marker = 'function ' + name + '(';
  const start = html.indexOf(marker);
  if (start < 0) throw new Error('Função ' + name + ' não encontrada — teste desatualizado?');
  const braceOpen = html.indexOf('{', start);
  let depth = 0, i = braceOpen;
  for (; i < html.length; i++) { if (html[i] === '{') depth++; else if (html[i] === '}') { depth--; if (depth === 0) break; } }
  return html.slice(start, i + 1);
}

const ctx = {};
// orcEnvNormalizar é dependência real de orcAvaliarRevisaoFinanceira
// (linha 30093) — extraída junto, nunca reimplementada à parte.
new Function('ctx', extractFn('orcEnvNormalizar') + '\nctx.orcEnvNormalizar = orcEnvNormalizar;')(ctx);
new Function('ctx', 'orcEnvNormalizar',
  extractFn('orcAvaliarRevisaoFinanceira') + '\nctx.orcAvaliarRevisaoFinanceira = orcAvaliarRevisaoFinanceira;'
)(ctx, ctx.orcEnvNormalizar);
const orcAvaliarRevisaoFinanceira = ctx.orcAvaliarRevisaoFinanceira;

console.log('\n[Fase 3.6T] orcAvaliarRevisaoFinanceira — regra real extraída de index.html\n');

test('1. Sem orçamento existente (criação) — nunca precisa revisão',
  orcAvaliarRevisaoFinanceira(null, 10000, 0),
  { precisaRevisao: false });

test('2. Orçamento "aguardando" (nunca aprovado, sem CR) — edição livre, sem revisão',
  orcAvaliarRevisaoFinanceira({ status: 'aguardando', valorFinal: 100 }, 20000, 0),
  { precisaRevisao: false });

test('3. Orçamento aprovado, valor igual ao atual — sem revisão (não é mudança de valor)',
  orcAvaliarRevisaoFinanceira({ status: 'aprovado', valorFinal: 100 }, 10000, 0),
  { precisaRevisao: false });

test('4. Orçamento aprovado, valor reduzido para MENOS do que já foi recebido — BLOQUEADO',
  orcAvaliarRevisaoFinanceira({ status: 'aprovado', valorFinal: 200 }, 10000, 15000),
  { precisaRevisao: true, bloqueado: true,
    motivoBloqueio: 'O valor já recebido (R$ 150,00) é maior que o novo total (R$ 100,00). Ajuste o valor ou trate o excedente manualmente antes de revisar este orçamento.',
    recebidoCents: 15000, saldoAnteriorCents: 5000, valorFinalAnteriorCents: 20000 });

test('5. Orçamento com crId (mesmo sem status=aprovado) tem a MESMA exposição financeira — bloqueado igual',
  orcAvaliarRevisaoFinanceira({ status: 'aguardando', crId: 'cr_x', valorFinal: 200 }, 10000, 15000),
  { precisaRevisao: true, bloqueado: true,
    motivoBloqueio: 'O valor já recebido (R$ 150,00) é maior que o novo total (R$ 100,00). Ajuste o valor ou trate o excedente manualmente antes de revisar este orçamento.',
    recebidoCents: 15000, saldoAnteriorCents: 5000, valorFinalAnteriorCents: 20000 });

test('6. Orçamento aprovado, valor alterado mas saldo novo ainda >= 0 — precisa revisão, NÃO bloqueado (exige motivo na UI)',
  orcAvaliarRevisaoFinanceira({ status: 'aprovado', valorFinal: 200 }, 25000, 10000),
  { precisaRevisao: true, bloqueado: false,
    recebidoCents: 10000, saldoAnteriorCents: 10000, saldoNovoCents: 15000, valorFinalAnteriorCents: 20000 });

test('7. Aumentar o valor de um orçamento aprovado sem nada recebido ainda — precisa revisão, nunca bloqueado',
  orcAvaliarRevisaoFinanceira({ status: 'aprovado', valorFinal: 100 }, 15000, 0),
  { precisaRevisao: true, bloqueado: false,
    recebidoCents: 0, saldoAnteriorCents: 10000, saldoNovoCents: 15000, valorFinalAnteriorCents: 10000 });

console.log('\n' + (failed === 0
  ? ('✅ ' + passed + '/' + passed + ' passaram — regra de revisão financeira documentada e travada por teste real.')
  : ('❌ ' + failed + ' falha(s) de ' + (passed + failed) + ' — regra mudou sem este teste ser atualizado junto.')));
process.exitCode = failed === 0 ? 0 : 1;
