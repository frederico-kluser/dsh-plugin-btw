#!/usr/bin/env bash
# scripts/e2e/common.sh — contrato compartilhado dos scripts de E2E.
#
# Este arquivo é para `source`, NUNCA para executar: ele só define funções e o
# contrato de ambiente do servidor efêmero. Quem o carrega é
# `setup-isolated-home.sh`, `with-server.sh` e `scripts/dev-instance.sh`.
#
# Contrato (fixado com F0-07, F0-10, F2-08, F4-04, F5-02, F5-05 — não renomeie):
#   e2e_die <o quê> <solução> [rc=3]   — imprime "Erro: … — Solução: …" e sai.
#   e2e_redact                          — filtro de stdin: token=<valor> → token=REDACTED.
#   e2e_defaults                        — exporta E2E_ROOT/DSH_HOME/E2E_WS/… sem sobrescrever
#                                         o que veio do ambiente (exceto DSH_HOME, QUE É SEMPRE
#                                         $E2E_ROOT/home: o home do chamador nunca é usado).
#   e2e_check_paths                     — recusa root fora de /Volumes/Ext2TB (salvo
#                                         E2E_ALLOW_ANY_ROOT=1), DSH_HOME = $HOME/.dsh e
#                                         DSH_CHECKOUT sem apps/cli/lib/bin.js.
#   e2e_server_env                      — monta o array E2E_SERVER_ENV (allowlist de ambiente).
#   e2e_start_server                    — sobe `dsh web` isolado e espera a URL com token
#                                         (nunca impressa) por até 60 s; exporta E2E_PORT e
#                                         deixa E2E_SERVER_PID e E2E_URL na shell chamadora.
#   e2e_stop_server [pid]               — TERM, espera até 10 s, KILL se preciso.
#
# Variáveis de ambiente do contrato:
#   DSH_CHECKOUT        checkout do DSH (default /Volumes/Ext2TB/Projects/deepseek-harness)
#   E2E_ROOT            raiz descartável (default $STATE/runs/<AAAAMMDD-HHMMSS>-$$)
#   DSH_HOME            SEMPRE $E2E_ROOT/home (nunca herdado)
#   E2E_WS              $E2E_ROOT/ws (repo git de brinquedo; cwd do servidor)
#   E2E_SESSIONS_DIR    $DSH_HOME/sessions
#   E2E_MOCK_LOG        $E2E_ROOT/mock-requests.jsonl (log do LLM falso)
#   E2E_SERVER_LOG      $E2E_ROOT/server.log (0600; contém o token: nunca cat/tail cru)
#   OUT_DIR             $E2E_ROOT/out (relatórios e screenshots)
#   DSH_PERMISSION_MODE ${E2E_PERMISSION_MODE:-workspace-write} (nunca herdado)
#   E2E_PASS_ENV        nomes extras (separados por espaço) que o SERVIDOR recebe
#   E2E_PATCH           overlays YAML (separados por espaço) viram --patch <abs>
#   E2E_LLM             real ⇒ setup-isolated-home.sh não instala o e2e-mock
#   E2E_SETTINGS_SOURCE arquivo copiado VERBATIM para $DSH_HOME/settings.yaml
#   E2E_PERMISSION_MODE preset de permissão do servidor (workspace-write)
#   E2E_ALLOW_ANY_ROOT  1 ⇒ aceita E2E_ROOT fora de /Volumes/Ext2TB
#
# NUNCA use `set -x` nos scripts que carregam este arquivo: o log do servidor, a
# URL e o token não podem chegar ao terminal, ao relatório ou a um arquivo do repo.

# --- erros -------------------------------------------------------------------
# e2e_die <o quê> <solução> [rc=3]
e2e_die() {
  printf 'Erro: %s — Solução: %s\n' "${1:?o quê}" "${2:?solução}" >&2
  exit "${3:-3}"
}

# Filtro de stdin: qualquer token=<valor> vira token=REDACTED (a URL do DSH carrega
# o token em `?token=…`; a senha de um log nunca deve sair do script).
e2e_redact() {
  sed -E 's/(token=)[^[:space:]"&'"'"']+/\1REDACTED/g'
}

# --- defaults do root e do home isolados ------------------------------------
e2e_defaults() {
  : "${DSH_CHECKOUT:=/Volumes/Ext2TB/Projects/deepseek-harness}"
  if [ -z "${E2E_ROOT:-}" ]; then
    E2E_ROOT="/Volumes/Ext2TB/State/dsh-plugin-btw/runs/$(date +%Y%m%d-%H%M%S)-$$"
  fi
  # DSH_HOME é SEMPRE o home descartável deste root: um DSH_HOME herdado do
  # chamador seria o home do operador (production/home real).
  DSH_HOME="$E2E_ROOT/home"
  E2E_WS="$E2E_ROOT/ws"
  E2E_SESSIONS_DIR="$DSH_HOME/sessions"
  E2E_MOCK_LOG="$E2E_ROOT/mock-requests.jsonl"
  E2E_SERVER_LOG="$E2E_ROOT/server.log"
  OUT_DIR="${OUT_DIR:-$E2E_ROOT/out}"
  # O preset de permissão também não é herdado: um danger-full-access do operador
  # não deve governar um agente de teste.
  DSH_PERMISSION_MODE="${E2E_PERMISSION_MODE:-workspace-write}"
  export DSH_CHECKOUT E2E_ROOT DSH_HOME E2E_WS E2E_SESSIONS_DIR E2E_MOCK_LOG \
    E2E_SERVER_LOG OUT_DIR DSH_PERMISSION_MODE
}

# --- validações de caminho ---------------------------------------------------
e2e_check_paths() {
  case "$E2E_ROOT" in
    /Volumes/Ext2TB/*) ;;
    *)
      if [ "${E2E_ALLOW_ANY_ROOT:-0}" != 1 ]; then
        e2e_die "E2E_ROOT fora do HD externo: $E2E_ROOT" \
          "exporte E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/runs/… (ou E2E_ALLOW_ANY_ROOT=1 para um teste consciente)"
      fi
      ;;
  esac
  if [ "$DSH_HOME" = "$HOME/.dsh" ]; then
    e2e_die "DSH_HOME aponta para o home do operador ($HOME/.dsh)" \
      "não herde DSH_HOME: os scripts de E2E sempre usam \$E2E_ROOT/home"
  fi
  if [ ! -f "$DSH_CHECKOUT/apps/cli/lib/bin.js" ]; then
    e2e_die "DSH_CHECKOUT não tem apps/cli/lib/bin.js: $DSH_CHECKOUT" \
      "exporte DSH_CHECKOUT para o checkout buildado em /Volumes/Ext2TB/Projects/deepseek-harness"
  fi
}

# --- allowlist de ambiente do SERVIDOR --------------------------------------
# Só o servidor recebe um ambiente filtrado (`env -i`): o driver do teste (filho
# de with-server.sh) vê o ambiente completo do chamador porque é código nosso; o
# servidor, porém, roda um agente com a ferramenta bash e não deve ver segredos.
# Valores nunca são impressos.
e2e_server_env() {
  local allow='^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LANGUAGE|LC_[A-Z_]+|TERM|COLORTERM|TZ|TMPDIR|XDG_[A-Z_]+|NODE_OPTIONS|DSH_HOME|DSH_CHECKOUT|DSH_PERMISSION_MODE|E2E_[A-Z0-9_]+)$'
  local extra name
  extra=" ${E2E_PASS_ENV:-} "
  E2E_SERVER_ENV=()
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    if [[ "$name" =~ $allow ]]; then
      E2E_SERVER_ENV[${#E2E_SERVER_ENV[@]}]="$name=${!name}"
    else
      case "$extra" in
        *" $name "*) E2E_SERVER_ENV[${#E2E_SERVER_ENV[@]}]="$name=${!name}" ;;
      esac
    fi
  done < <(compgen -e)
}

# --- ciclo de vida do servidor efêmero --------------------------------------
# Sobe `dsh web` no cwd do repo de brinquedo, com `env -i` + allowlist, `--port 0`,
# log 0600 e sem abrir browser. Deixa em E2E_SERVER_PID o pid e em E2E_PORT a porta;
# a URL com token fica SÓ em E2E_URL (variável da shell chamadora, não exportada).
e2e_start_server() {
  local waited=0 url port f patch file
  [ -n "${E2E_WS:-}" ] && [ -d "$E2E_WS" ] ||
    e2e_die "workspace do E2E ausente: ${E2E_WS:-<vazio>}" \
      "rode scripts/e2e/setup-isolated-home.sh para este E2E_ROOT"

  : > "$E2E_SERVER_LOG" ||
    e2e_die "não foi possível criar o log do servidor: $E2E_SERVER_LOG" \
      "verifique o HD externo e as permissões de $E2E_ROOT"
  chmod 600 "$E2E_SERVER_LOG" ||
    e2e_die "não foi possível restringir o log do servidor (0600): $E2E_SERVER_LOG" \
      "verifique as permissões de $E2E_ROOT"
  if [ -n "${E2E_MOCK_LOG:-}" ]; then
    : > "$E2E_MOCK_LOG" || e2e_die "não foi possível criar $E2E_MOCK_LOG" "verifique $E2E_ROOT"
  fi

  # E2E_PATCH: overlays YAML separados por espaço; absolutos, e o --patch vem
  # ANTES de --no-open --port 0 (o launcher só reconhece --profile/--patch até o
  # primeiro token que não conhece — apps/cli/tests/args.spec.ts).
  set -- --profile web
  for f in ${E2E_PATCH:-}; do
    [ -f "$f" ] ||
      e2e_die "E2E_PATCH aponta para um overlay inexistente: $f" \
        "use caminhos absolutos de arquivos YAML existentes"
    patch=$(cd "$(dirname "$f")" && pwd)/$(basename "$f")
    set -- "$@" --patch "$patch"
  done
  set -- "$@" --no-open --port 0

  e2e_server_env
  if [ "${#E2E_SERVER_ENV[@]}" -gt 0 ]; then
    (
      cd "$E2E_WS" || exit 3
      exec env -i "${E2E_SERVER_ENV[@]}" nohup node "$DSH_CHECKOUT/apps/cli/lib/bin.js" "$@" \
        >>"$E2E_SERVER_LOG" 2>&1 </dev/null
    ) &
  else
    (
      cd "$E2E_WS" || exit 3
      exec nohup node "$DSH_CHECKOUT/apps/cli/lib/bin.js" "$@" \
        >>"$E2E_SERVER_LOG" 2>&1 </dev/null
    ) &
  fi
  E2E_SERVER_PID=$!

  url=""
  while [ "$waited" -lt 240 ]; do
    if [ -s "$E2E_SERVER_LOG" ]; then
      url=$(grep -Eo 'http://(127\.0\.0\.1|localhost|\[::1\]):[0-9]+/\?token=[^[:space:]]+' "$E2E_SERVER_LOG" | head -n 1)
    fi
    if [ -n "$url" ]; then break; fi
    if ! kill -0 "$E2E_SERVER_PID" 2>/dev/null; then
      printf -- '--- últimas linhas do log (redigidas) ---\n' >&2
      tail -n 30 "$E2E_SERVER_LOG" | e2e_redact >&2
      e2e_die "o servidor DSH morreu antes de anunciar a URL" \
        "veja as linhas acima; confira scripts/remote/preflight.sh e o DSH_CHECKOUT"
    fi
    sleep 0.25
    waited=$((waited + 1))
  done
  if [ -z "$url" ]; then
    kill "$E2E_SERVER_PID" 2>/dev/null || true
    printf -- '--- últimas 30 linhas do log (redigidas) ---\n' >&2
    tail -n 30 "$E2E_SERVER_LOG" | e2e_redact >&2
    e2e_die "o servidor DSH não anunciou a URL com token em 60 s" \
      "as linhas redigidas acima dizem por quê; confira o build do DSH e o perfil web em \$DSH_HOME"
  fi
  # A URL com token NUNCA é exportada nem impressa: fica na variável E2E_URL da
  # shell chamadora, que só a repassa ao ambiente do filho (DSH_URL).
  E2E_URL="$url"
  port=$(printf '%s\n' "$url" | sed -E 's|^[a-z]+://[^/]*:([0-9]+)/.*$|\1|')
  case "$port" in
    '' | *[!0-9]*) e2e_die "não foi possível extrair a porta da URL anunciada" "reporte o formato do log do DSH (redigido)" ;;
  esac
  E2E_PORT="$port"
  export E2E_PORT
}

# Processo vivo de verdade: um zumbi já morreu (só espera o `wait` o recolher);
# `kill -0` responde "sim" para zumbi e faria o stop esperar os 10 s à toa.
e2e_pid_alive() {
  local p=$1 state
  kill -0 "$p" 2>/dev/null || return 1
  state=$(ps -p "$p" -o stat= 2>/dev/null | tr -d '[:space:]')
  case "$state" in
    Z*) return 1 ;;
  esac
  return 0
}

# e2e_stop_server [pid] — TERM, aguarda até 10 s (40 × 0,25 s), KILL se preciso.
e2e_stop_server() {
  local pid=${1:-${E2E_SERVER_PID:-}} i=0
  [ -n "$pid" ] || return 0
  if ! e2e_pid_alive "$pid"; then
    wait "$pid" 2>/dev/null || true
    return 0
  fi
  kill -TERM "$pid" 2>/dev/null || true
  while [ "$i" -lt 40 ]; do
    if ! e2e_pid_alive "$pid"; then
      wait "$pid" 2>/dev/null || true
      return 0
    fi
    sleep 0.25
    i=$((i + 1))
  done
  kill -KILL "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  return 0
}
