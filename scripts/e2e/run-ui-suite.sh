#!/usr/bin/env bash
# scripts/e2e/run-ui-suite.sh — roda a suíte E2E de browser do `/btw` (lane B).
#
#   bash scripts/e2e/run-ui-suite.sh                       # fases de phases.txt
#   PHASES="basic cancel" bash scripts/e2e/run-ui-suite.sh # subconjunto (depuração)
#
# Para CADA fase (uma instância `dsh web` NOVA por fase):
#   E2E_ROOT=$RUN/<fase> scripts/e2e/setup-isolated-home.sh      (home descartável)
#   E2E_ROOT=$RUN/<fase> PHASE=<fase> scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs
# e, no fim, junta os `$RUN/<fase>/out/<fase>.report.json` em `$RUN/summary.json`
# (ARRAY `{ phase, ok, checks, durationMs, pageErrors, bootWarnings }`), imprime a
# tabela, a linha `summary: <ok>/<total>` e, por último, `total: <n> s`.
#
# Estado em `/Volumes/Ext2TB/State/dsh-plugin-btw/runs/<AAAAMMDD-HHMMSS>-ui`
# (G2: nada novo no disco interno do Mac). Exit 1 se alguma fase falhou.
#
# Env: PHASES (subconjunto/ordem), DSH_CHECKOUT (default do contrato da F0-06),
# E2E_* do contrato do `with-server.sh` (repassados como vieram), TMPDIR.
#
# Bash 3.2 (macOS): sem declare -A, mapfile, ${v,,} nem &>>.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
state=${E2E_STATE_DIR:-/Volumes/Ext2TB/State/dsh-plugin-btw}

die() { printf 'Erro: %s — Solução: %s\n' "$1" "${2:?}" >&2; exit "${3:-3}"; }

[ -d "$here" ] || die "diretório do script ausente: $here" "rode o script pelo caminho do repositório"
[ -d "$state" ] || die "estado do projeto ausente: $state" "verifique o HD externo /Volumes/Ext2TB (G2)"

# Fases: PHASES do ambiente ou as linhas de phases.txt (ordem preservada).
if [ -n "${PHASES:-}" ]; then
  phases=$PHASES
else
  [ -f "$here/phases.txt" ] || die "phases.txt ausente: $here/phases.txt" "crie a lista ordenada de fases"
  phases=$(sed -e 's/#.*$//' -e '/^[[:space:]]*$/d' "$here/phases.txt" | tr '\n' ' ')
fi
[ -n "$phases" ] || die "nenhuma fase para rodar" "preencha scripts/e2e/phases.txt ou use PHASES=\"…\""

run="$state/runs/$(date +%Y%m%d-%H%M%S)-ui"
mkdir -p "$run" || die "não foi possível criar $run" "verifique o HD externo e as permissões"
printf 'run: %s\n' "$run"

started_at=$(date +%s)
failed=0
entries=""
for phase in $phases; do
  case "$phase" in
    *[!a-z0-9-]* | '') die "fase inválida: '$phase'" "use nomes em kebab-case (ex.: basic, parent-running)" 2 ;;
  esac
  printf '\n=== fase %s ===\n' "$phase"
  phase_start=$(date +%s)
  if E2E_ROOT="$run/$phase" "$here/setup-isolated-home.sh"; then
    if E2E_ROOT="$run/$phase" PHASE="$phase" "$here/with-server.sh" node "$repo/scripts/e2e/ui-e2e.mjs"; then
      printf 'fase %s: PASS\n' "$phase"
    else
      rc=$?
      printf 'fase %s: FAIL (with-server rc=%s)\n' "$phase" "$rc"
      failed=$((failed + 1))
    fi
  else
    printf 'fase %s: FAIL (setup-isolated-home)\n' "$phase"
    failed=$((failed + 1))
  fi
  phase_end=$(date +%s)
  phase_ms=$(((phase_end - phase_start) * 1000))
  entries="$entries $phase:$phase_ms"
done

printf '\n=== resumo ===\n'
# `entries` é uma lista de `fase:ms` separada por espaço (word splitting de propósito).
if ! node "$here/summary.mjs" "$run" $entries; then
  failed=1
fi
finished_at=$(date +%s)
printf 'total: %s s\n' "$((finished_at - started_at))"
exit "$failed"
