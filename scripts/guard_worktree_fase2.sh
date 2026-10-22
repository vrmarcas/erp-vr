#!/bin/bash
# guard_worktree_fase2.sh — Fase 3.6T (2026-10-22).
#
# Proteção técnica contra o erro real já cometido DUAS vezes nesta
# engenharia (Fases 3.6O e 3.6S): editar `index.html` no worktree
# `go-live` (produção) quando a intenção era editar o worktree
# `meta-cloud-api-fase2` (branch isolada). As duas vezes foram
# detectadas e revertidas a tempo, mas só por checagem manual
# posterior — nunca por um bloqueio automático ANTES da escrita.
#
# Este script NUNCA modifica o worktree go-live (sem chflags, sem reset,
# sem permissão de arquivo) — só LÊ o estado de dois caminhos fixos e
# recusa (exit 1) se o diretório de trabalho atual não for exatamente o
# worktree autorizado nem a branch esperada.
#
# Uso: `source scripts/guard_worktree_fase2.sh` ou
# `bash scripts/guard_worktree_fase2.sh` a partir de QUALQUER diretório,
# antes de qualquer escrita em arquivo desta fase. Saída não-zero =
# NÃO prosseguir com a edição.
set -euo pipefail

WORKTREE_AUTORIZADO="/Users/gbsgabriel/Desktop/ERP VR - meta-cloud-api-fase2"
BRANCH_AUTORIZADA="feat/meta-whatsapp-cloud-api-fase2"
WORKTREE_PROIBIDO="/Users/gbsgabriel/Desktop/ERP VR - go-live"

cd "$WORKTREE_AUTORIZADO"

TOPLEVEL_REAL="$(git rev-parse --show-toplevel)"
BRANCH_REAL="$(git branch --show-current)"

if [ "$TOPLEVEL_REAL" != "$WORKTREE_AUTORIZADO" ]; then
  echo "⛔ GUARD: toplevel do git ('$TOPLEVEL_REAL') não é o worktree autorizado ('$WORKTREE_AUTORIZADO')." >&2
  exit 1
fi

if [ "$BRANCH_REAL" != "$BRANCH_AUTORIZADA" ]; then
  echo "⛔ GUARD: branch ativa ('$BRANCH_REAL') não é '$BRANCH_AUTORIZADA'." >&2
  exit 1
fi

# Confere (só leitura) que o worktree proibido não tem NENHUMA mudança
# rastreada — se tiver, algo escreveu nele por engano em algum momento
# anterior a esta chamada, e isso deve ser investigado ANTES de prosseguir
# (nunca revertido automaticamente por este script).
if [ -d "$WORKTREE_PROIBIDO" ]; then
  SUJEIRA="$(cd "$WORKTREE_PROIBIDO" && git status --short -- . | grep -v '^??' || true)"
  if [ -n "$SUJEIRA" ]; then
    echo "⛔ GUARD: o worktree go-live tem mudanças RASTREADAS não esperadas:" >&2
    echo "$SUJEIRA" >&2
    exit 1
  fi
fi

echo "✔ GUARD ok — worktree='$TOPLEVEL_REAL' branch='$BRANCH_REAL' go-live limpo."
