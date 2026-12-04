#!/usr/bin/env bash
# scripts/remote/preflight.sh — confere o ambiente de execução no Mac mini.
#
# UMA chamada SSH (script por STDIN) que imprime uma tabela PASS/WARN/FAIL e
# devolve exit 1 se houver FAIL. Confere: SSH, HD externo, disco interno >= 50 GiB,
# node/pnpm contra .node-version/package.json do projeto, DSH (HEAD/describe/build
# fresco/--version), :3080, PLAYWRIGHT_BROWSERS_PATH, presença da chave de API
# (SÓ presença — nunca imprime valores) e o clone/worktrees do projeto.
#
# Uso: scripts/remote/preflight.sh
set -euo pipefail

REMOTE="${MACMINI_HOST:-macmini}"
SCRIPT=$(cat <<'PREFLIGHT_EOF'
set -u
FAIL=0
WARN=0
P() { printf 'PASS  %s\n' "$1"; }
W() { printf 'WARN  %s\n' "$1"; WARN=$((WARN + 1)); }
F() { printf 'FAIL  %s\n' "$1"; FAIL=$((FAIL + 1)); }
I() { printf 'INFO  %s\n' "$1"; }

ver_ge() { # $1 >= $2 em versões x.y.z
  local a=${1#v} b=${2#v} i ai bi
  local -a A B
  A=("${(@s:.:)a}")
  B=("${(@s:.:)b}")
  for i in 1 2 3; do
    ai=${A[$i]:-0}
    bi=${B[$i]:-0}
    ai=${ai%%[^0-9]*}
    bi=${bi%%[^0-9]*}
    ai=${ai:-0}
    bi=${bi:-0}
    if [ "$ai" -gt "$bi" ]; then return 0; fi
    if [ "$ai" -lt "$bi" ]; then return 1; fi
  done
  return 0
}

P "SSH: sessão zsh -l aberta em $(hostname -s 2>/dev/null || echo macmini)"

if [ -d /Volumes/Ext2TB ] && ls /Volumes/Ext2TB >/dev/null 2>&1; then
  P "HD externo: /Volumes/Ext2TB legível"
else
  F "HD externo: /Volumes/Ext2TB inacessível (TCC/FDA do SSH; correção manual no Mac)"
fi

A=$(df -k /System/Volumes/Data 2>/dev/null | awk 'NR==2{printf "%d", $4/1048576}')
if [ "${A:-0}" -ge 50 ]; then
  P "disco interno: ${A} GiB livres (>= 50 GiB, portão G9)"
else
  F "disco interno: ${A:-0} GiB livres (< 50 GiB, portão G9)"
fi
E=$(df -k /Volumes/Ext2TB 2>/dev/null | awk 'NR==2{printf "%d", $4/1048576}')
I "disco externo: ${E:-?} GiB livres"

PROJ=/Volumes/Ext2TB/Projects/dsh-plugin-btw
NODE=$(node -v 2>/dev/null || true)
PNPM=$(pnpm -v 2>/dev/null || true)
PNPM_G=$(cd "$HOME" 2>/dev/null && pnpm -v 2>/dev/null || true)
if [ -n "$NODE" ]; then
  I "node: $NODE ($(command -v node))"
else
  F "node: não encontrado no PATH do login"
fi
if [ -n "$PNPM" ]; then
  I "pnpm: $PNPM (global $PNPM_G)"
else
  F "pnpm: não encontrado no PATH do login"
fi

if [ -f "$PROJ/.node-version" ]; then
  EXP=$(tr -d '[:space:]' < "$PROJ/.node-version")
  CUR=${NODE#v}
  if [ "$CUR" = "$EXP" ]; then
    P "node x .node-version: $NODE == $EXP"
  else
    W "node x .node-version: $NODE != $EXP (esperado pelo projeto)"
  fi
fi
if [ -f "$PROJ/package.json" ]; then
  read -r ENG PM < <(python3 - "$PROJ/package.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
eng = (d.get('engines') or {}).get('node') or '-'
pm = d.get('packageManager') or '-'
print(eng.replace(' ', '_'), pm)
PY
)
  ENG=${ENG//_/ }
  if [ -n "${NODE:-}" ] && [ "$ENG" != "-" ]; then
    FLOOR=$(printf '%s' "$ENG" | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)
    if [ -n "$FLOOR" ] && ! ver_ge "$NODE" "$FLOOR"; then
      W "engines.node: $NODE abaixo do piso $FLOOR (o DSH tolera, mas registre no relatório)"
    else
      P "engines.node: $NODE satisfaz '$ENG'"
    fi
  fi
  if [ "$PM" != "-" ]; then
    PMV=${PM#pnpm@}
    if [ "$PNPM" = "$PMV" ]; then
      P "packageManager: $PM == pnpm $PNPM no checkout"
    else
      W "packageManager: $PM != pnpm $PNPM (o pnpm 11 baixa a versão declarada sozinho)"
    fi
  fi
else
  I "package.json do projeto ainda não existe (scaffold vem na F0-04); checagens de engines puladas"
fi

D=/Volumes/Ext2TB/Projects/deepseek-harness
if [ -d "$D/.git" ]; then
  HEAD=$(git -C "$D" rev-parse --short HEAD 2>/dev/null || true)
  DESC=$(git -C "$D" describe --tags --always 2>/dev/null || true)
  COMMIT=$(git -C "$D" log -1 --format=%ct 2>/dev/null || echo 0)
  BIN="$D/apps/cli/lib/bin.js"
  REC="$D/.dsh-build/client-build-environment.json"
  if [ -f "$BIN" ] && [ -f "$REC" ]; then
    BM=$(stat -f %m "$BIN" 2>/dev/null || echo 0)
    RM=$(stat -f %m "$REC" 2>/dev/null || echo 0)
    if [ "$BM" -ge "$COMMIT" ] && [ "$RM" -ge "$COMMIT" ]; then
      P "DSH: $DESC build fresco (bin.js/record >= commit)"
    else
      W "DSH: build possivelmente defasado (bin=$BM record=$RM commit=$COMMIT)"
    fi
  else
    W "DSH: build ausente (bin.js e/ou build record)"
  fi
  DV=$(~/.local/bin/dsh --version 2>/dev/null || true)
  if [ -n "$DV" ]; then
    P "dsh --version: $DV (checkout $HEAD $DESC)"
  else
    W "dsh --version não respondeu"
  fi
else
  F "DSH: checkout não encontrado em $D"
fi

CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:3080/ 2>/dev/null || true)
I ":3080 => ${CODE:-000} (401 sem token é o normal; 000 = nada escuta)"

if [ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ] && [ -d "${PLAYWRIGHT_BROWSERS_PATH:-/nonexistent}" ]; then
  P "PLAYWRIGHT_BROWSERS_PATH: presente e legível (testes de browser possíveis)"
else
  W "PLAYWRIGHT_BROWSERS_PATH: ausente ou inválido (E2E de browser pode falhar)"
fi

if [ -n "${DEEPSEEK_API_KEY:-}" ]; then
  P "chave de API: DEEPSEEK_API_KEY=set (testes reais dependem do opt-in DSH_E2E_REAL=1)"
else
  W "chave de API: DEEPSEEK_API_KEY=missing (testes reais opt-in não rodarão)"
fi
NAMES=$(print -l ${(ok)parameters[(R)*export*]} 2>/dev/null | grep -iE 'deepseek|deepclaude' || true)
if [ -n "$NAMES" ]; then
  I "variáveis candidatas exportadas: $(print -l "$NAMES" | tr '\n' ' ')"
fi

if [ -d "$PROJ/.git" ]; then
  PB=$(git -C "$PROJ" branch --show-current 2>/dev/null || true)
  DIRTY=$(git -C "$PROJ" status --porcelain 2>/dev/null | wc -l | tr -d ' ')
  if [ "$PB" = main ] && [ "$DIRTY" = 0 ]; then
    P "projeto: clone principal na main e limpo"
  else
    W "projeto: clone principal branch=$PB dirty=$DIRTY (esperado main e limpo)"
  fi
  I "worktrees do projeto:"
  git -C "$PROJ" worktree list 2>/dev/null | sed 's/^/        /'
else
  W "projeto: clone principal ausente em $PROJ (criado na F0-03)"
fi

printf '\nresumo: FAIL=%d WARN=%d\n' "$FAIL" "$WARN"
if [ "$FAIL" -gt 0 ]; then exit 1; fi
exit 0
PREFLIGHT_EOF
)

set +e
printf '%s\n' "$SCRIPT" | ssh -o BatchMode=yes -o ConnectTimeout=15 "$REMOTE" 'zsh -l -s'
RC=$?
set -e
exit "$RC"
