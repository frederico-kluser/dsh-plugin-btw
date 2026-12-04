#!/usr/bin/env bash
# scripts/dev-instance.sh — instância `dsh web` de DESENVOLVIMENTO isolada no Mac mini.
#
#   scripts/dev-instance.sh start|stop|restart|status|logs|url [opções]
#
# Sobe o MESMO código do checkout (a worktree da branch): o plugin é instalado por
# `link:` no perfil descartável, então o código carregado é o código do repo. NUNCA
# usa a instância de produção :3080, o ~/.dsh do Mac nem o wrapper `dsh` (que faz
# tee do ?token= para ~/.dsh/logs).
#
# Estado em DEV_ROOT (default /Volumes/Ext2TB/State/dsh-plugin-btw):
#   home/                 DSH_HOME isolado (profiles web/headless + mock, via setup-isolated-home.sh)
#   ws/                   repo git de brinquedo (cwd do servidor)
#   out/                  relatórios
#   mock-requests.jsonl   log do provider falso e2e-mock
#   server.log            0600; CONTÉM O TOKEN: nunca cat/tail cru (use `logs`, ele redige)
#   dev-instance.pid      pid do servidor
#   dev-instance.port     porta anunciada (--port 0 ⇒ porta aleatória por processo)
# Duas instâncias simultâneas = dois DEV_ROOT (um DSH_HOME por servidor: o perfil tem lock).
#
# Comandos:
#   start    sobe (setup do home na 1ª vez), imprime porta/pid/log e a dica de ssh -L;
#            se já houver instância nossa viva, imprime o estado e sai 0.
#   stop     TERM no pid, espera ≤ 10 s, KILL se preciso; apaga pid/porta; sem instância
#            ⇒ exit 0 ("não está em execução").
#   restart  stop + start.
#   status   running|stopped + pid, porta, uptime e o HTTP de http://127.0.0.1:<porta>/
#            (200 ou 401 = vivo). Exit 0 rodando, 1 parado.
#   logs     [-n N] [-f] (default 40 linhas) sempre via e2e_redact.
#   url      imprime só http://127.0.0.1:<porta>/ (exit 1 se parada);
#            `url --with-token` imprime a URL com token SOMENTE se stdout é um terminal
#            interativo (ou DEV_INSTANCE_ALLOW_TOKEN_OUTPUT=1) e nunca grava o token em arquivo.
#
# Ver a UI do Acer: `ssh -N -L 3188:127.0.0.1:<porta> macmini` e abrir
# http://127.0.0.1:3188/ (o humano cola o token). O código do clone é o código
# carregado: após `pnpm run build`, rode `restart`.
#
# Bash 3.2 (macOS): sem declare -A, mapfile, ${v,,} nem &>>.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/.." && pwd)
# shellcheck source=scripts/e2e/common.sh
. "$here/e2e/common.sh"

DEV_ROOT="${DEV_ROOT:-/Volumes/Ext2TB/State/dsh-plugin-btw}"
export DEV_ROOT
E2E_ROOT="$DEV_ROOT"
e2e_defaults
e2e_check_paths

PID_FILE="$DEV_ROOT/dev-instance.pid"
PORT_FILE="$DEV_ROOT/dev-instance.port"

usage() {
  sed -n '2,38p' "$0"
}

die_usage() {
  printf 'Erro: %s — Solução: %s\n' "$1" "$2" >&2
  exit 2
}

# pid do NOSSO servidor (pid vivo + linha de comando contém apps/cli/lib/bin.js).
our_pid() {
  [ -f "$PID_FILE" ] || return 1
  local pid
  pid=$(cat "$PID_FILE" 2>/dev/null || true)
  case "$pid" in
    '' | *[!0-9]*) return 1 ;;
  esac
  kill -0 "$pid" 2>/dev/null || return 1
  ps -p "$pid" -o command= 2>/dev/null | grep -q 'apps/cli/lib/bin.js' || return 1
  printf '%s' "$pid"
}

read_port() {
  cat "$PORT_FILE" 2>/dev/null || true
}

print_ready() {
  local label=$1 pid=$2 port=$3
  printf 'dev-instance: %s — porta %s; pid %s; log %s (contém o token: não leia nem cole); URL sem token: http://127.0.0.1:%s/\n' \
    "$label" "$port" "$pid" "$E2E_SERVER_LOG" "$port"
  printf 'dica: ssh -N -L 3188:127.0.0.1:%s macmini  e abra http://127.0.0.1:3188/ (o humano cola o token)\n' "$port"
}

# --- start -------------------------------------------------------------------
cmd_start() {
  local pid port
  if pid=$(our_pid); then
    port=$(read_port)
    if [ -z "$port" ]; then
      printf 'dev-instance: já em execução (pid %s), mas sem dev-instance.port registrado\n' "$pid"
      printf 'Erro: estado inconsistente — Solução: scripts/dev-instance.sh stop && scripts/dev-instance.sh start\n' >&2
      exit 1
    fi
    print_ready 'já em execução' "$pid" "$port"
    exit 0
  fi

  [ -f "$repo/lib/index.js" ] && [ -f "$repo/lib/client.cjs" ] ||
    e2e_die 'plugin não construído (lib/index.js e lib/client.cjs ausentes)' 'pnpm run build'

  if [ ! -d "$DSH_HOME" ]; then
    # O setup só é informativo; o stdout do `start` é reservado para a linha de pronto.
    "$here/e2e/setup-isolated-home.sh" >&2 ||
      e2e_die 'setup-isolated-home.sh falhou' 'veja a saída acima; o servidor não vai subir sem um home preparado'
  fi

  mkdir -p "$OUT_DIR" || e2e_die "não foi possível criar $OUT_DIR" 'verifique o HD externo'
  e2e_start_server
  pid=$E2E_SERVER_PID
  port=$E2E_PORT
  printf '%s\n' "$pid" >"$PID_FILE" || e2e_die "não foi possível gravar $PID_FILE" 'verifique as permissões de DEV_ROOT'
  printf '%s\n' "$port" >"$PORT_FILE" || e2e_die "não foi possível gravar $PORT_FILE" 'verifique as permissões de DEV_ROOT'
  print_ready 'pronto' "$pid" "$port"
  exit 0
}

# --- stop --------------------------------------------------------------------
cmd_stop() {
  local pid i
  if ! pid=$(our_pid); then
    rm -f "$PID_FILE" "$PORT_FILE"
    printf 'dev-instance: não está em execução\n'
    exit 0
  fi
  kill -TERM "$pid" 2>/dev/null || true
  i=0
  while [ "$i" -lt 40 ]; do
    if ! kill -0 "$pid" 2>/dev/null; then
      rm -f "$PID_FILE" "$PORT_FILE"
      printf 'dev-instance: parado (pid %s)\n' "$pid"
      exit 0
    fi
    sleep 0.25
    i=$((i + 1))
  done
  kill -KILL "$pid" 2>/dev/null || true
  rm -f "$PID_FILE" "$PORT_FILE"
  printf 'dev-instance: parado à força (pid %s não saiu em 10 s; KILL)\n' "$pid"
  exit 0
}

# --- status ------------------------------------------------------------------
cmd_status() {
  local pid port uptime http
  if ! pid=$(our_pid); then
    printf 'dev-instance: stopped\n'
    exit 1
  fi
  port=$(read_port)
  if [ -z "$port" ]; then
    printf 'dev-instance: running (pid %s) mas sem porta registrada\n' "$pid"
    exit 1
  fi
  uptime=$(ps -p "$pid" -o etime= 2>/dev/null | tr -d ' \n')
  http=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/" 2>/dev/null || true)
  case "$http" in
    200 | 401) ;;
    *) http="${http:-000}" ;;
  esac
  printf 'dev-instance: running; pid=%s; porta=%s; uptime=%s; http=%s (200/401 = vivo)\n' \
    "$pid" "$port" "${uptime:-?}" "$http"
  exit 0
}

# --- logs --------------------------------------------------------------------
cmd_logs() {
  local lines=40 follow=0
  while (($#)); do
    case "$1" in
      -n)
        (($# >= 2)) || die_usage '-n exige um número' 'use logs [-n N] [-f]'
        lines=$2
        shift 2
        ;;
      -f | --follow) follow=1; shift ;;
      -h | --help) usage; exit 0 ;;
      *) die_usage "argumento inesperado em logs: $1" 'use logs [-n N] [-f]' ;;
    esac
  done
  case "$lines" in
    '' | *[!0-9]*) die_usage "número de linhas inválido: $lines" 'use logs [-n N] [-f] com N inteiro' ;;
  esac
  [ -f "$E2E_SERVER_LOG" ] ||
    e2e_die "log do servidor ausente: $E2E_SERVER_LOG" 'scripts/dev-instance.sh start (o log nasce no start)' 1
  if ((follow)); then
    # BSD sed (-l) libera linha a linha: o pipe de `tail -f` não fica preso no buffer.
    tail -n "$lines" -f "$E2E_SERVER_LOG" | sed -l -E 's/(token=)[^[:space:]"&'"'"']+/\1REDACTED/g'
  else
    tail -n "$lines" "$E2E_SERVER_LOG" | e2e_redact
  fi
  exit 0
}

# --- url ---------------------------------------------------------------------
cmd_url() {
  local with_token=0 pid port url
  while (($#)); do
    case "$1" in
      --with-token) with_token=1; shift ;;
      -h | --help) usage; exit 0 ;;
      *) die_usage "argumento inesperado em url: $1" 'use url [--with-token]' ;;
    esac
  done
  if ! pid=$(our_pid); then
    e2e_die 'instância de desenvolvimento parada' 'scripts/dev-instance.sh start' 1
  fi
  port=$(read_port)
  if [ -z "$port" ]; then
    e2e_die 'instância sem porta registrada (estado inconsistente)' 'scripts/dev-instance.sh restart' 1
  fi
  if ((!with_token)); then
    printf 'http://127.0.0.1:%s/\n' "$port"
    exit 0
  fi
  # O token só vai para um terminal interativo (a pedido do titular) e nunca para arquivo.
  if [ ! -t 1 ] && [ "${DEV_INSTANCE_ALLOW_TOKEN_OUTPUT:-0}" != 1 ]; then
    e2e_die 'recusado: a URL com token exige terminal interativo' \
      'rode num terminal interativo (ssh -t) e só a pedido do titular' 1
  fi
  url=$(grep -Eo 'http://(127\.0\.0\.1|localhost|\[::1\]):[0-9]+/\?token=[^[:space:]]+' "$E2E_SERVER_LOG" 2>/dev/null | head -n 1)
  [ -n "$url" ] ||
    e2e_die 'token não encontrado no log (o processo pode ter reiniciado)' 'scripts/dev-instance.sh restart e repita' 1
  printf '%s\n' "$url"
  exit 0
}

# --- dispatch ----------------------------------------------------------------
cmd=${1:-}
case "$cmd" in
  start | stop | status)
    shift
    (($# == 0)) || die_usage "o comando '$cmd' não aceita argumentos: $*" "uso: dev-instance.sh $cmd"
    "cmd_$cmd"
    ;;
  restart)
    shift
    (($# == 0)) || die_usage "restart não aceita argumentos: $*" 'uso: dev-instance.sh restart'
    # Subprocessos: cmd_stop/cmd_start terminam com exit; o restart encadeia os dois.
    "$here/dev-instance.sh" stop
    exec "$here/dev-instance.sh" start
    ;;
  logs) shift; cmd_logs "$@" ;;
  url) shift; cmd_url "$@" ;;
  -h | --help) usage; exit 0 ;;
  '') usage >&2; exit 2 ;;
  *) die_usage "comando desconhecido: $cmd" 'use start, stop, restart, status, logs ou url' ;;
esac
