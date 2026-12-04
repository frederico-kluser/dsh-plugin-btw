#!/usr/bin/env bash
# scripts/remote/mac-bg.sh — execuções longas no Mac mini em segundo plano (worktree da branch).
#
# Uso:
#   scripts/remote/mac-bg.sh start NOME [-b BRANCH] -- COMANDO [ARGS...]
#   scripts/remote/mac-bg.sh poll NOME [--lines N]
#   scripts/remote/mac-bg.sh stop NOME
#   scripts/remote/mac-bg.sh list
#
# `start` sincroniza a branch pela mesma worktree de scripts/remote/mac.sh (mesmo
# contrato de comando: 1 argumento = snippet verbatim; 2+ = argv citado), grava o
# comando em /Volumes/Ext2TB/State/dsh-plugin-btw/bg/<NOME>.sh e o roda destacado
# (nohup + setsid via perl) com log em /Volumes/Ext2TB/tmp/<NOME>-<carimbo>.log e
# `EXIT=<rc>` na última linha. NUNCA use `| tail` no comando (o exit seria do tail).
#
# `poll` devolve: 0 = terminou com EXIT=0 · 1 = terminou com EXIT!=0 ou morreu sem
# EXIT= · 3 = ainda rodando · 4 = nome desconhecido.
set -euo pipefail

REMOTE="${MACMINI_HOST:-macmini}"
M=/Volumes/Ext2TB/Projects/dsh-plugin-btw
MAC_SH="$(cd "$(dirname "$0")" && pwd)/mac.sh"

die() { printf 'Erro: %s — Solução: %s\n' "$1" "$2" >&2; exit 1; }
usage() { sed -n '2,16p' "$0"; }

[[ -n ${1:-} ]] || { usage; exit 2; }
SUB=$1
shift

valid_name() { [[ $1 =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; }
valid_branch() { [[ $1 =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ && $1 != *..* && $1 != */ && $1 != *//* ]]; }

remote_script() { # $1 = script (enviado por STDIN); demais = argumentos posicionais seguros
  local script=$1
  shift
  local quoted="" a
  for a in "$@"; do quoted+=" '$a'"; done
  printf '%s\n' "$script" | ssh -o BatchMode=yes -o ConnectTimeout=15 "$REMOTE" "zsh -l -s --$quoted"
}

compose_cmd_text() { # args: argv; imprime CMD_TEXT
  if (($# == 1)); then
    printf '%s' "$1"
  else
    local parts=() a
    for a in "$@"; do parts+=("$(printf '%q' "$a")"); done
    printf '%s' "${parts[*]}"
  fi
}

case "$SUB" in
  start)
    (($#)) || die "falta NOME" "use start NOME [-b BRANCH] -- <comando>"
    NOME=$1
    shift
    valid_name "$NOME" || die "NOME inválido: '$NOME'" "use letras, números, . _ - (ex.: build-dsh)"
    BRANCH=""
    ARGS=()
    while (($#)); do
      case "$1" in
        -b) (($# >= 2)) || die "-b exige um valor" "use -b <branch>"; BRANCH=$2; shift 2 ;;
        --) shift; ARGS=("$@"); break ;;
        *) die "argumento inesperado em start: $1" "use start NOME [-b BRANCH] -- <comando>" ;;
      esac
    done
    ((${#ARGS[@]})) || die "comando ausente" "use start NOME -- <comando>"
    git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "não é um repositório git" "rode dentro do repositório do projeto"
    if [[ -z $BRANCH ]]; then
      BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null) || die "não foi possível descobrir a branch" "use -b <branch>"
      [[ $BRANCH != HEAD ]] || die "HEAD destacado (detached)" "troque para uma branch antes de executar"
    fi
    valid_branch "$BRANCH" || die "branch inválida: '$BRANCH'" "use apenas letras, números, . _ / -"
    SLUG=${BRANCH//\//__}
    if [[ $BRANCH == main ]]; then WT=$M; else WT="$M.worktrees/$SLUG"; fi

    CMD_TEXT=$(compose_cmd_text "${ARGS[@]}")
    CMD_TEXT=$(printf '%s' "$CMD_TEXT" | sed -E 's/[[:space:]]+$//')
    [[ -n $CMD_TEXT ]] || die "comando vazio" "passe um comando após --"
    BG_CONTENT=$(printf "cd '%s'\n%s" "$WT" "$CMD_TEXT")
    BG_B64=$(printf '%s' "$BG_CONTENT" | base64 | tr -d '\n')
    DISPLAY_CMD=$(printf '%s' "$CMD_TEXT" | tr '\n\t' '  ')
    DISPLAY_CMD=$(printf '%s' "$DISPLAY_CMD" | sed -E 's/(^|[[:space:]])[A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*/\1VAR=…/g')
    if ((${#DISPLAY_CMD} > 160)); then DISPLAY_CMD="${DISPLAY_CMD:0:157}…"; fi
    DISP_B64=$(printf '%s' "$DISPLAY_CMD" | base64 | tr -d '\n')

    SNIPPET=$(cat <<'START_EOF'
set -e
B=/Volumes/Ext2TB/State/dsh-plugin-btw/bg
mkdir -p "$B"
L="/Volumes/Ext2TB/tmp/__NOME__-$(date +%Y%m%d-%H%M%S).log"
: > "$L"
chmod 600 "$L"
printf '%s' '__BG_B64__' | base64 -d > "$B/__NOME__.sh"
chmod 600 "$B/__NOME__.sh"
nohup perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' sh -c 'zsh "$0"; echo EXIT=$?' "$B/__NOME__.sh" > "$L" 2>&1 < /dev/null &
PID=$!
python3 -c 'import json,sys
json.dump({"name":sys.argv[1],"pid":int(sys.argv[2]),"log":sys.argv[3],"started":sys.argv[4],"cmd":sys.argv[5],"branch":sys.argv[6]}, open(sys.argv[7],"w"), ensure_ascii=False)' '__NOME__' "$PID" "$L" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(printf '%s' '__DISP_B64__' | base64 -d)" '__BRANCH__' "$B/__NOME__.json"
printf 'started nome=%s pid=%s log=%s\n' '__NOME__' "$PID" "$L"
START_EOF
)
    SNIPPET=${SNIPPET//__BG_B64__/$BG_B64}
    SNIPPET=${SNIPPET//__DISP_B64__/$DISP_B64}
    SNIPPET=${SNIPPET//__NOME__/$NOME}
    SNIPPET=${SNIPPET//__BRANCH__/$BRANCH}

    set +e
    bash "$MAC_SH" -b "$BRANCH" -- "$SNIPPET"
    RC=$?
    set -e
    exit "$RC"
    ;;

  poll)
    (($#)) || die "falta NOME" "use poll NOME [--lines N]"
    NOME=$1
    shift
    valid_name "$NOME" || die "NOME inválido: '$NOME'" "use letras, números, . _ -"
    LINES=40
    while (($#)); do
      case "$1" in
        --lines) (($# >= 2)) || die "--lines exige um número" "use --lines 40"; LINES=$2; shift 2 ;;
        *) die "argumento inesperado em poll: $1" "use poll NOME [--lines N]" ;;
      esac
    done
    [[ $LINES =~ ^[0-9]+$ ]] && ((LINES >= 1 && LINES <= 10000)) || die "--lines inválido: $LINES" "use um inteiro entre 1 e 10000"
    POLL_SCRIPT=$(cat <<'POLL_EOF'
set -u
B=/Volumes/Ext2TB/State/dsh-plugin-btw/bg
N="$1"; LINES="$2"
J="$B/$N.json"
[ -f "$J" ] || { printf 'desconhecido: %s\n' "$N"; exit 4; }
LOG=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["log"])' "$J" 2>/dev/null)
PID=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["pid"])' "$J" 2>/dev/null)
[ -n "${LOG:-}" ] || { printf 'desconhecido: %s (json inválido)\n' "$N"; exit 4; }
if kill -0 "$PID" 2>/dev/null; then
  printf 'running nome=%s pid=%s log=%s\n' "$N" "$PID" "$LOG"
  tail -n "$LINES" "$LOG" 2>/dev/null || true
  exit 3
fi
printf 'finished nome=%s pid=%s log=%s\n' "$N" "$PID" "$LOG"
tail -n "$LINES" "$LOG" 2>/dev/null || true
EX=$(grep -a '^EXIT=' "$LOG" 2>/dev/null | tail -1 | cut -d= -f2)
if [ "${EX:-}" = "0" ]; then exit 0; fi
exit 1
POLL_EOF
)
    set +e
    remote_script "$POLL_SCRIPT" "$NOME" "$LINES"
    RC=$?
    set -e
    exit "$RC"
    ;;

  stop)
    (($#)) || die "falta NOME" "use stop NOME"
    NOME=$1
    shift
    (($# == 0)) || die "argumento inesperado em stop: $1" "use stop NOME"
    valid_name "$NOME" || die "NOME inválido: '$NOME'" "use letras, números, . _ -"
    STOP_SCRIPT=$(cat <<'STOP_EOF'
set -u
B=/Volumes/Ext2TB/State/dsh-plugin-btw/bg
N="$1"
J="$B/$N.json"
[ -f "$J" ] || { printf 'desconhecido: %s\n' "$N"; exit 4; }
PID=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["pid"])' "$J" 2>/dev/null)
[ -n "${PID:-}" ] || { printf 'desconhecido: %s (json inválido)\n' "$N"; exit 4; }
if ! kill -0 "$PID" 2>/dev/null; then
  printf 'já terminado nome=%s pid=%s\n' "$N" "$PID"
  exit 0
fi
CMD=$(ps -o command= -p "$PID" 2>/dev/null || true)
case "$CMD" in
  *"bg/$N.sh"*) : ;;
  *) printf 'Erro: o pid %s não é o job %s — Solução: confira %s\n' "$PID" "$N" "$J" >&2; exit 1 ;;
esac
kill -TERM -- "-$PID" 2>/dev/null || kill -TERM "$PID" 2>/dev/null || true
sleep 1
if kill -0 "$PID" 2>/dev/null; then kill -KILL -- "-$PID" 2>/dev/null || kill -KILL "$PID" 2>/dev/null || true; fi
printf 'parado nome=%s pid=%s\n' "$N" "$PID"
exit 0
STOP_EOF
)
    set +e
    remote_script "$STOP_SCRIPT" "$NOME"
    RC=$?
    set -e
    exit "$RC"
    ;;

  list)
    (($# == 0)) || die "list não aceita argumentos" "use list"
    LIST_SCRIPT=$(cat <<'LIST_EOF'
set -u
python3 - <<'PY'
import glob, json, os
B = '/Volumes/Ext2TB/State/dsh-plugin-btw/bg'
rows = []
for f in sorted(glob.glob(B + '/*.json')):
    try:
        d = json.load(open(f))
    except Exception:
        continue
    pid = d.get('pid')
    alive = False
    try:
        os.kill(int(pid), 0)
        alive = True
    except Exception:
        alive = False
    rows.append((d.get('name') or os.path.basename(f)[:-5], pid, 'running' if alive else 'finished', d.get('log', '')))
if not rows:
    print('(nenhum job)')
for n, p, s, l in rows:
    print('%s\tpid=%s\t%s\t%s' % (n, p, s, l))
PY
LIST_EOF
)
    set +e
    remote_script "$LIST_SCRIPT"
    RC=$?
    set -e
    exit "$RC"
    ;;

  -h|--help|help)
    usage
    exit 0
    ;;
  *)
    die "subcomando desconhecido: $SUB" "use start | poll | stop | list (veja --help)"
    ;;
esac
