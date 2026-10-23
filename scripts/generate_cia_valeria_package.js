#!/usr/bin/env node
/**
 * generate_cia_valeria_package.js — Implantação Controlada, Etapa 5V
 * (2026-10-23).
 *
 * Gera, de forma determinística e reproduzível, um pacote de deploy
 * ISOLADO para as 2 Functions de simulação/regressão da Valéria
 * (ciaSimularMensagemValeria/ciaExecutarCasoRegressaoLocal) — nunca uma
 * cópia manual mantida à mão: este script CALCULA o grafo real de
 * imports relativos a partir de `functions-valeria/src/cia_local_simulation.ts`
 * (a única fonte de verdade, nunca duplicada em texto), copia só os
 * arquivos alcançados para `functions-cia-valeria-gerado/` (diretório
 * de BUILD, nunca versionado — regenerado a cada execução deste
 * script, mesmo princípio de `functions/lib/`), e gera um entrypoint
 * próprio com `admin.initializeApp()` (lição da Etapa 5Q/5S).
 *
 * Uso: node scripts/generate_cia_valeria_package.js
 *
 * Nunca executa `firebase deploy`, nunca toca GCP — só lê
 * functions-valeria/src e escreve em functions-cia-valeria-gerado/.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'functions-valeria', 'src');
const OUT_DIR = path.join(ROOT, 'functions-cia-valeria-gerado');
const OUT_SRC = path.join(OUT_DIR, 'src');
const ENTRY_FILES = [
  'cia_local_simulation.ts',
  // meta_human_message_flow.ts não é importado pelas 2 Functions exportadas
  // (ciaSimularMensagemValeria nunca simula "funcionário respondeu via
  // ERP") — incluído aqui só porque a suíte de testes já existente
  // (meta_webhook_local_integration_firestore_emulator.test.ts) a usa
  // para exercitar o cenário de handoff humano. Seus próprios imports
  // (verificado) já estão todos no conjunto alcançável a partir de
  // cia_local_simulation.ts — zero arquivo novo introduzido além dele
  // mesmo. Nunca exportado em index.ts, nunca alcançável externamente.
  'meta_human_message_flow.ts',
];
const EXPORTED_FUNCTIONS = ['ciaSimularMensagemValeria', 'ciaExecutarCasoRegressaoLocal'];

function readFile(relPath) {
  return fs.readFileSync(path.join(SRC_DIR, relPath), 'utf8');
}

/** Remove comentários /* *\/ e // — evita falso positivo de prosa mencionando `require()`/`import()` em texto explicativo (nunca código real). */
function removerComentarios(conteudo) {
  return conteudo
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((linha) => linha.replace(/\/\/.*$/, ''))
    .join('\n');
}

/** Extrai imports relativos ESTÁTICOS ("./x", "../x") — nunca os pacotes npm (sem ".") — de um arquivo-fonte. */
function extrairImportsRelativos(conteudo) {
  const semComentarios = removerComentarios(conteudo);
  const relativos = new Set();
  // import ... from "./x"; export ... from "./x"; import("./x") dinâmico.
  const re = /(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g;
  let m;
  while ((m = re.exec(semComentarios))) relativos.add(m[1]);
  return [...relativos];
}

/** Detecta require()/import() dinâmico com caminho NÃO-literal (variável) — precisa de revisão manual se existir. Ignora comentários (prosa mencionando `require()` não é código real). */
function detectarImportsDinamicosSuspeitos(conteudo) {
  const semComentarios = removerComentarios(conteudo);
  const suspeitos = [];
  const re = /\brequire\s*\(\s*([^"'][^)]*)\)/g;
  let m;
  while ((m = re.exec(semComentarios))) {
    const arg = m[1].trim();
    if (arg && !arg.startsWith('"') && !arg.startsWith("'")) suspeitos.push(m[0]);
  }
  return suspeitos;
}

function resolverCaminho(deArquivo, importado) {
  const baseDir = path.dirname(deArquivo);
  let resolved = path.normalize(path.join(baseDir, importado));
  if (!resolved.endsWith('.ts')) resolved += '.ts';
  return resolved;
}

function main() {
  const visitados = new Set();
  const fila = [...ENTRY_FILES];
  const importsDinamicosSuspeitos = {};

  while (fila.length > 0) {
    const atual = fila.shift();
    if (visitados.has(atual)) continue;
    if (!fs.existsSync(path.join(SRC_DIR, atual))) {
      console.error('⛔ Arquivo referenciado não existe: ' + atual);
      process.exit(1);
    }
    visitados.add(atual);
    const conteudo = readFile(atual);

    const suspeitos = detectarImportsDinamicosSuspeitos(conteudo);
    if (suspeitos.length > 0) importsDinamicosSuspeitos[atual] = suspeitos;

    for (const imp of extrairImportsRelativos(conteudo)) {
      const resolved = resolverCaminho(atual, imp);
      if (!visitados.has(resolved)) fila.push(resolved);
    }
  }

  const arquivos = [...visitados].sort();
  console.log('Grafo de dependências calculado: ' + arquivos.length + ' arquivo(s).');
  arquivos.forEach((f) => console.log('  - ' + f));

  if (Object.keys(importsDinamicosSuspeitos).length > 0) {
    console.error('\n⛔ IMPORTS DINÂMICOS COM CAMINHO NÃO-LITERAL ENCONTRADOS — revisão manual obrigatória antes de prosseguir:');
    for (const [arq, lista] of Object.entries(importsDinamicosSuspeitos)) {
      console.error('  ' + arq + ':');
      lista.forEach((l) => console.error('    ' + l));
    }
    process.exit(1);
  }
  console.log('\n✅ Nenhum import dinâmico com caminho não-literal encontrado (require()/import() sempre com string literal).');

  // ── Limpa e recria o diretório de build ──────────────────────────────────
  // Limpa só src/ (o conteúdo GERADO) — nunca node_modules/ nem
  // package-lock.json, que são caros de recriar e não fazem parte do
  // que este script calcula; `npm install` continua rodando depois,
  // de qualquer forma, no predeploy real.
  if (fs.existsSync(OUT_SRC)) fs.rmSync(OUT_SRC, { recursive: true, force: true });
  fs.mkdirSync(OUT_SRC, { recursive: true });

  for (const f of arquivos) {
    const destino = path.join(OUT_SRC, f);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.copyFileSync(path.join(SRC_DIR, f), destino);
  }

  // ── Artefatos de TESTE (separados dos de publicação) ─────────────────────
  // Copiados automaticamente — Etapa 5W: nunca mais exigir cópia manual
  // depois de rodar o gerador. Vivem em src/__tests__/, que
  // tsconfig.json EXCLUI do build (`exclude: ["src/__tests__"]`) — nunca
  // fazem parte do pacote publicado, só existem para rodar a suíte
  // localmente.
  const TEST_FILES = ['cia_local_simulation_firestore_emulator.test.ts', 'meta_webhook_local_integration_firestore_emulator.test.ts'];
  const outTests = path.join(OUT_SRC, '__tests__');
  fs.mkdirSync(outTests, { recursive: true });
  for (const tf of TEST_FILES) {
    const origem = path.join(SRC_DIR, '__tests__', tf);
    if (!fs.existsSync(origem)) {
      console.error('⛔ Arquivo de teste esperado não existe: ' + tf);
      process.exit(1);
    }
    fs.copyFileSync(origem, path.join(outTests, tf));
  }
  console.log('\n✅ ' + TEST_FILES.length + ' arquivo(s) de teste copiado(s) automaticamente para src/__tests__/ (excluídos do build).');

  // ── Dependências npm reais usadas pelo conjunto copiado ──────────────────
  const todoConteudo = arquivos.map((f) => readFile(f)).join('\n');
  const pacotesNpm = new Set();
  const reNpm = /from\s+["']([^."'][^"']*)["']/g;
  let m;
  while ((m = reNpm.exec(todoConteudo))) pacotesNpm.add(m[1].split('/')[0]);
  console.log('\nPacotes npm referenciados pelo conjunto copiado: ' + [...pacotesNpm].join(', '));

  // ── Entrypoint gerado — admin.initializeApp() SEMPRE (lição da Etapa 5Q/5S) ─
  const indexContent = `/**
 * index.ts — GERADO AUTOMATICAMENTE por scripts/generate_cia_valeria_package.js
 * (Implantação Controlada, Etapa 5V, 2026-10-23). NUNCA edite este
 * arquivo à mão — ele é sobrescrito a cada execução do gerador. A
 * fonte de verdade é functions-valeria/src/cia_local_simulation.ts (e
 * sua árvore de imports relativos, calculada automaticamente).
 *
 * Exporta SOMENTE as 2 Functions de simulação/regressão da Valéria
 * autorizadas — nunca o webhook Meta real, nunca Chatvolt, nunca
 * nenhum endpoint comercial/financeiro/de produção.
 */
import * as admin from "firebase-admin";
admin.initializeApp();

export { ciaSimularMensagemValeria, ciaExecutarCasoRegressaoLocal } from "./cia_local_simulation";
`;
  fs.writeFileSync(path.join(OUT_SRC, 'index.ts'), indexContent);

  const packageJson = {
    name: 'erp-vr-cia-valeria-functions',
    version: '1.0.0',
    description:
      'Pacote GERADO (nunca editado à mão — ver scripts/generate_cia_valeria_package.js) com as 2 Functions de simulação/regressão da Valéria para a Central de Inteligência, codebase cia_valeria. Implantação Controlada, Etapa 5V (2026-10-23).',
    engines: { node: '22' },
    main: 'lib/index.js',
    scripts: { build: 'tsc', watch: 'tsc --watch', test: 'jest', lint: 'true' },
    // Versões EXATAS (sem ^) — Etapa 5W: reprodutibilidade real exige que
    // duas gerações, em momentos diferentes, resolvam para o MESMO
    // conjunto de dependências. Valores travados nas versões já
    // verificadas/testadas (mesmas do pacote cia_interna, Etapa 5F/5K).
    dependencies: { 'firebase-admin': '12.7.0', 'firebase-functions': '5.1.1' },
    devDependencies: {
      '@types/jest': '29.5.14',
      jest: '29.7.0',
      'ts-jest': '29.4.15',
      typescript: '5.9.3',
    },
    private: true,
  };
  fs.writeFileSync(path.join(OUT_DIR, 'package.json'), JSON.stringify(packageJson, null, 2) + '\n');

  const tsconfig = {
    compilerOptions: {
      module: 'commonjs',
      noImplicitReturns: true,
      noUnusedLocals: false, // o conjunto gerado inclui arquivos inteiros; algumas exportações não são usadas FORA do conjunto, mas são usadas DENTRO dele.
      outDir: 'lib',
      sourceMap: true,
      strict: true,
      target: 'es2020',
      esModuleInterop: true,
      resolveJsonModule: true,
      skipLibCheck: true,
    },
    compileOnSave: true,
    include: ['src'],
    exclude: ['src/__tests__'],
  };
  fs.writeFileSync(path.join(OUT_DIR, 'tsconfig.json'), JSON.stringify(tsconfig, null, 2) + '\n');

  const tsconfigTest = {
    extends: './tsconfig.json',
    compilerOptions: { types: ['jest', 'node'], outDir: 'lib-test', noUnusedLocals: false },
    include: ['src'],
    exclude: [],
  };
  fs.writeFileSync(path.join(OUT_DIR, 'tsconfig.test.json'), JSON.stringify(tsconfigTest, null, 2) + '\n');

  const jestConfig = `/** @type {import('jest').Config} */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  testMatch: ["**/__tests__/**/*.test.ts"],
  moduleFileExtensions: ["ts", "js", "json"],
  globals: { "ts-jest": { tsconfig: "./tsconfig.test.json", diagnostics: { ignoreCodes: [2345, 2339, 7017] } } },
  clearMocks: true,
  restoreMocks: true,
};
`;
  fs.writeFileSync(path.join(OUT_DIR, 'jest.config.js'), jestConfig);

  console.log('\n✅ Pacote gerado em: ' + OUT_DIR);
  console.log('   ' + arquivos.length + ' arquivos-fonte copiados (nunca editados à mão).');
}

main();
