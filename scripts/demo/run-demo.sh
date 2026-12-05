#!/usr/bin/env bash
# scripts/demo/run-demo.sh — prints e GIF do README com o roteiro de demonstração.
#
#   bash scripts/demo/run-demo.sh [fase…]       # padrão: showcase showcase-gif
#
# Para cada fase sobe um `dsh web` ISOLADO com os mesmos scripts do E2E de
# browser (setup-isolated-home.sh + with-server.sh): home descartável, provedor
# falso `e2e-mock` em modo roteiro (BTW_E2E_DEMO=scripts/demo/scenario.json,
# repassado ao servidor por E2E_PASS_ENV), nenhuma chave de API. As fases vivem
# em scripts/demo/phases/ (PHASES_DIR) e gravam em <run>/<fase>/out/demo/; no
# fim, scripts/demo/make-media.mjs converte tudo para docs/images/ com o ffmpeg.
#
# Estado em $E2E_STATE_DIR/runs/<AAAAMMDD-HHMMSS>-demo (padrão do E2E: o HD
# externo da máquina de execução). Exit 1 se alguma fase falhar.
#
# Bash 3.2 (macOS): sem declare -A, mapfile, ${v,,} nem &>>.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
state=${E2E_STATE_DIR:-/Volumes/Ext2TB/State/dsh-plugin-btw}
die() { printf 'Erro: %s — Solução: %s\n' "$1" "$2" >&2; exit "${3:-1}"; }
[ -d "$state" ] || die "estado do projeto ausente: $state" "monte o disco de estado ou defina E2E_STATE_DIR" 3
command -v ffmpeg >/dev/null 2>&1 || die "ffmpeg ausente no PATH" "instale o ffmpeg na máquina de execução" 3
phases=${*:-showcase showcase-gif}
run="$state/runs/$(date +%Y%m%d-%H%M%S)-demo"
mkdir -p "$run" || die "não foi possível criar $run" "verifique o disco de estado e as permissões"
printf 'run: %s\n' "$run"
failed=0
for phase in $phases; do
  case "$phase" in
    showcase | showcase-gif) ;;
    *) die "fase desconhecida: $phase" "use showcase e/ou showcase-gif" 2 ;;
  esac
  printf '\n=== demo %s ===\n' "$phase"
  if E2E_ROOT="$run/$phase" "$repo/scripts/e2e/setup-isolated-home.sh" &&
    E2E_ROOT="$run/$phase" PHASE="$phase" PHASES_DIR=scripts/demo/phases \
      BTW_E2E_DEMO="$here/scenario.json" E2E_PASS_ENV="BTW_E2E_DEMO" \
      "$repo/scripts/e2e/with-server.sh" node "$repo/scripts/e2e/ui-e2e.mjs"; then
    printf 'demo %s: PASS\n' "$phase"
  else
    printf 'demo %s: FAIL\n' "$phase"
    failed=$((failed + 1))
  fi
done
[ "$failed" -eq 0 ] || die "$failed fase(s) da demo falharam" "veja o relatório em $run/<fase>/out/"
node "$here/make-media.mjs" "$run" "$repo/docs/images"
