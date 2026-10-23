#!/bin/bash
# run_cia_valeria_full_check.sh — Implantação Controlada, Etapa 5W
# (2026-10-23).
#
# Comando ÚNICO e reproduzível: a partir de um clone limpo deste
# repositório, gera o pacote isolado (functions-cia-valeria-gerado/),
# instala dependências com versões travadas, compila sob Node.js 22
# real (se disponível via Homebrew; cai no Node ativo do PATH caso
# contrário — avisa quando isso acontece) e roda a suíte completa
# contra o Firestore/Auth Emulator. Nunca toca GCP real, nunca executa
# `firebase deploy`.
#
# Uso: bash scripts/run_cia_valeria_full_check.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

bash scripts/guard_worktree_fase2.sh

NODE22_BIN="/opt/homebrew/opt/node@22/bin"
if [ -x "$NODE22_BIN/node" ]; then
  export PATH="$NODE22_BIN:$PATH"
  echo "✔ Usando Node.js 22 real (Homebrew): $(node --version)"
else
  echo "⚠ Node.js 22 (Homebrew node@22) não encontrado — usando o Node ativo do PATH: $(node --version). Instale com 'brew install node@22' para reproduzir fielmente o runtime de deploy."
fi

echo ""
echo "── 1/5 — Gerando o pacote isolado (grafo de dependências calculado do zero) ──"
node scripts/generate_cia_valeria_package.js

echo ""
echo "── 2/5 — Instalando dependências (versões travadas) ──"
npm --prefix functions-cia-valeria-gerado install

echo ""
echo "── 3/5 — Compilando (tsc) ──"
rm -rf functions-cia-valeria-gerado/lib
npm --prefix functions-cia-valeria-gerado run build

echo ""
echo "── 4/5 — Confirmando os 2 exports autorizados ──"
node -e "
const m = require('./functions-cia-valeria-gerado/lib/index.js');
const esperado = ['ciaSimularMensagemValeria', 'ciaExecutarCasoRegressaoLocal'];
const reais = Object.keys(m);
if (JSON.stringify(reais.sort()) !== JSON.stringify([...esperado].sort())) {
  console.error('⛔ Exports divergentes — esperado: ' + esperado.join(', ') + ' — encontrado: ' + reais.join(', '));
  process.exit(1);
}
console.log('✅ Exports confirmados: ' + reais.join(', '));
"

echo ""
echo "── 5/5 — Rodando a suíte completa contra o Firestore/Auth Emulator ──"
# Nunca `emulators:exec --project X`: isso define GCLOUD_PROJECT=X no
# processo filho, que colide com o `admin.initializeApp({projectId:"demo-erp-vrmarcas-meta"})`
# hardcoded nos arquivos de teste copiados (convenção já estabelecida em
# functions-valeria) — sinais DIVERGENTES fazem environment_guard.ts
# resolver "indeterminado" e bloquear tudo (achado real desta rodada,
# Etapa 5W). `emulators:start` em background nunca define essa env var.
export PATH="/opt/homebrew/opt/openjdk/bin:$PATH"
pkill -f "cloud-firestore-emulator" 2>/dev/null || true
pkill -f "firebase emulators:start --config firebase.homolog-interna.local-test.json" 2>/dev/null || true
sleep 1

(firebase emulators:start --config firebase.homolog-interna.local-test.json --only firestore,auth --project demo-erp-vrmarcas-cia-interna > /tmp/cia_valeria_emulator.log 2>&1 &)
echo "Aguardando o Emulator subir..."
for i in $(seq 1 20); do
  if curl -s -o /dev/null http://127.0.0.1:8080/ 2>/dev/null; then break; fi
  sleep 1
done

set +e
(cd functions-cia-valeria-gerado && FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 npx jest --runInBand)
TEST_EXIT=$?
set -e

pkill -f "cloud-firestore-emulator" 2>/dev/null || true
pkill -f "firebase emulators:start --config firebase.homolog-interna.local-test.json" 2>/dev/null || true

if [ "$TEST_EXIT" -ne 0 ]; then
  echo ""
  echo "⛔ Testes falharam (exit $TEST_EXIT)."
  exit "$TEST_EXIT"
fi

echo ""
echo "✅ Geração + instalação + build + testes concluídos com sucesso."
