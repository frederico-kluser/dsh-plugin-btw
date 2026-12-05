#!/usr/bin/env bash
# scripts/e2e/suite/run-group.sh — roda as fases de UM grupo DENTRO do
# `with-server.sh` (o servidor e o ambiente do contrato já estão exportados).
#
#   bash scripts/e2e/suite/run-group.sh followup keys insert narrow
#
# Para cada fase: `PHASE=<fase> PHASES_DIR=scripts/e2e/suite/phases node
# scripts/e2e/ui-e2e.mjs`; NÃO para na 1ª falha (o grupo termina e o agregador
# lê os relatórios de todas as fases), grava a duração de cada fase em
# `$OUT_DIR/durations.txt` (uma linha `<fase> <ms>`) e sai 1 se alguma falhou.
#
# Bash 3.2 (macOS): sem declare -A, mapfile, ${v,,} nem &>>.
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
phases_dir=scripts/e2e/suite/phases

if [ "$#" -eq 0 ]; then
  printf 'Erro: nenhuma fase para rodar — Solução: bash scripts/e2e/suite/run-group.sh <fase>...\n' >&2
  exit 2
fi
if [ -z "${OUT_DIR:-}" ]; then
  printf 'Erro: OUT_DIR ausente — Solução: rode o grupo via scripts/e2e/with-server.sh\n' >&2
  exit 2
fi
mkdir -p "$OUT_DIR" || exit 3
durations="$OUT_DIR/durations.txt"
# APPEND (nunca truncar): em `--boot-per-phase` o grupo chama este script uma vez
# por fase e o agregador lê as durações de TODAS; o runner apaga o arquivo antes
# de começar o grupo.

failed=0
for phase in "$@"; do
  case "$phase" in
    *[!a-z0-9-]* | '') printf 'Erro: fase inválida: %s — Solução: kebab-case\n' "$phase" >&2; exit 2 ;;
  esac
  printf '\n=== suite fase %s ===\n' "$phase"
  started=$(date +%s)
  PHASE="$phase" PHASES_DIR="$phases_dir" node "$repo/scripts/e2e/ui-e2e.mjs"
  rc=$?
  ended=$(date +%s)
  printf '%s %s\n' "$phase" "$(((ended - started) * 1000))" >> "$durations"
  if [ "$rc" -eq 0 ]; then
    printf 'suite fase %s: PASS\n' "$phase"
  else
    printf 'suite fase %s: FAIL (rc=%s)\n' "$phase" "$rc"
    failed=$((failed + 1))
  fi
done

printf '\n=== grupo: %s fase(s) com falha ===\n' "$failed"
exit "$failed"
