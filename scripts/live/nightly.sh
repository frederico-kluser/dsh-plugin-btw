#!/bin/bash
# =============================================================================
# scripts/live/nightly.sh — F5-10: wrapper of the nightly real job (ROADMAP
# F5-10 PASSO 1; consome o contrato da F5-03, docs/validation/f5-live.md).
# =============================================================================
# The installer (`scripts/live/install-nightly.sh`) copies this file to
#   /Volumes/Ext2TB/State/dsh-plugin-btw/live/bin/nightly.sh        (mode 0755)
# and installs a LaunchDaemon that runs, as user `minim1`:
#
#   /usr/bin/ssh -F /dev/null -i ~/.ssh/dsh-btw-nightly_ed25519 -o … \
#     -T minim1@127.0.0.1 run
#
# The `authorized_keys` line of that dedicated key has a *forced command*:
#
#   command="/bin/bash /Volumes/Ext2TB/State/dsh-plugin-btw/live/bin/nightly.sh",
#     restrict,from="127.0.0.1,::1"
#
# so the SSH client's own command arrives as SSH_ORIGINAL_COMMAND and only
# `run`, `dry` or `status` is accepted (anything else exits 2 **without
# creating anything**). A launchd job cannot read /Volumes/Ext2TB (TCC denies
# removable volumes to any job, even root); the SSH session inherits the Full
# Disk Access of the Remote Login switch, which is why the job is an ssh client.
#
# Modes:
#   run     paid real suite (`pnpm run test:live --scheduled`), hard cap of
#           US$ 0,30 per run (F5-03), preflight of the key BEFORE any spend.
#   dry     zero-cost run against the checkout `llm-mock-server` (no key).
#   status  no secrets: `node=`, `pnpm=`, `ref=`, `key=set|missing`, `fda=`,
#           `git=`, `dsh=`, `last=…`, `alerts7d=`.
#
# Usage:
#   bash nightly.sh run|dry|status      # LOCAL/TEST mode (honors NIGHTLY_*)
#   (forced command)                    # SSH_ORIGINAL_COMMAND = run|dry|status
#
# Local/test-mode variables (IGNORED under the forced command, where the SSH
# client can never pass `$1`):
#   NIGHTLY_STATE=DIR        state root          (default /Volumes/Ext2TB/State/dsh-plugin-btw)
#   NIGHTLY_REPO=DIR         git repo checkout   (default <STATE>/live/repo)
#   NIGHTLY_NO_FETCH=1       skip fetch/checkout/pnpm install (test convenience)
#   NIGHTLY_LOCK_MAX_AGE=N   minutes before a lock is considered stale (default 180)
#   DSH_LIVE_KEY_VAR=NAME    key variable name (default <STATE>/live/keyvar or DEEPSEEK_API_KEY)
#   DSH_CHECKOUT=DIR         built DSH checkout (default /Volumes/Ext2TB/Projects/deepseek-harness)
#
# Exit codes (wrapper level): 0 ok · 1 fail/offline-red · 2 preflight/config ·
# 3 inconclusive (from the runner) · 4 spend cap · 5 secret leak · 7 busy.
# Every outcome except `busy` writes $LIVE/alerts/FAILED-<ts>.txt (local alert,
# never an external notification) and one metrics-only line to
# $LIVE/history.jsonl. No secret is ever printed or persisted: the key is only
# checked for PRESENCE here and handed to `with-keys.mjs --key-env NAME`.
#
# Bash 3.2 compatible (the /bin/bash of macOS: no `declare -A`, no `mapfile`,
# no `${var,,}`, no `wait -n`). Messages follow `Erro: … — Solução: …`.
# =============================================================================
set -u

# ---- constants (the installed copy is byte-identical to the repo file) ------
DEFAULT_STATE=/Volumes/Ext2TB/State/dsh-plugin-btw
DEFAULT_DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness
DEFAULT_KEY_VAR=DEEPSEEK_API_KEY
DEFAULT_REF=main
DEFAULT_LOCK_MAX_AGE=180
MAX_LAUNCHD_LOG_BYTES=1048576
EXT_ROOT=/Volumes/Ext2TB
LAUNCHD_LOG_DIR_NAME=dsh-btw-nightly
WRAPPER_NAME=nightly.sh

# ---- small helpers ---------------------------------------------------------
log() { printf '%s\n' "$*" >&2; }
warn() { printf 'aviso: %s\n' "$*" >&2; }
err() { printf 'Erro: %s — Solução: %s\n' "$1" "$2" >&2; }

now_seconds() { date +%s; }

file_mtime() { # $1 = path; prints epoch seconds (0 when unreadable)
  stat -f %m "$1" 2>/dev/null || stat -c %Y "$1" 2>/dev/null || printf '0'
}

file_size() { # $1 = path; prints size in bytes (0 when unreadable)
  stat -f %z "$1" 2>/dev/null || stat -c %s "$1" 2>/dev/null || printf '0'
}

valid_var_name() { # $1 = candidate environment variable name (no eval injection)
  case "$1" in
    '' | *[!A-Za-z0-9_]*) return 1 ;;
  esac
  case "$1" in
    [A-Za-z_]*) return 0 ;;
    *) return 1 ;;
  esac
}

# ---- argument / forced-command dispatch (BEFORE creating anything) --------
LOCAL_MODE=0
CMD=''
if [ "$#" -ge 1 ]; then
  LOCAL_MODE=1
  CMD=$1
  shift
fi
if [ "$#" -gt 0 ]; then
  err "argumento extra: $*" "use exatamente um de run|dry|status"
  exit 2
fi
if [ "$LOCAL_MODE" = 0 ]; then
  CMD=${SSH_ORIGINAL_COMMAND:-}
fi
case "$CMD" in
  run | dry | status) : ;;
  '')
    err "nenhum comando informado" "use run, dry ou status (no forced command o comando vem do cliente SSH)"
    exit 2
    ;;
  *)
    err "comando não permitido: '$CMD'" "o forced command só aceita run, dry ou status"
    exit 2
    ;;
esac

# ---- state, repo and local/test knobs ------------------------------------
if [ "$LOCAL_MODE" = 0 ]; then
  # A forced command never honors NIGHTLY_*: discard them defensively.
  unset NIGHTLY_STATE NIGHTLY_REPO NIGHTLY_NO_FETCH NIGHTLY_LOCK_MAX_AGE 2>/dev/null || true
  STATE=$DEFAULT_STATE
  REPO=$STATE/live/repo
  NO_FETCH=0
  LOCK_MAX_AGE=$DEFAULT_LOCK_MAX_AGE
else
  STATE=${NIGHTLY_STATE:-$DEFAULT_STATE}
  REPO=${NIGHTLY_REPO:-$STATE/live/repo}
  NO_FETCH=${NIGHTLY_NO_FETCH:-0}
  LOCK_MAX_AGE=${NIGHTLY_LOCK_MAX_AGE:-$DEFAULT_LOCK_MAX_AGE}
fi
case "$LOCK_MAX_AGE" in
  '' | *[!0-9]*)
    err "NIGHTLY_LOCK_MAX_AGE='$LOCK_MAX_AGE' não é um inteiro de minutos" "use um inteiro positivo (padrão 180)"
    exit 2
    ;;
esac
LIVE=$STATE/live
DSH_CHECKOUT=${DSH_CHECKOUT:-$DEFAULT_DSH_CHECKOUT}

# Absolute path helper (repo/state may be relative in local tests).
absolute_dir() { # $1 = path
  ( cd "$1" 2>/dev/null && pwd -P )
}

if [ "$LOCAL_MODE" = 0 ]; then
  if [ ! -x /bin/bash ]; then
    err "/bin/bash não é executável" "o forced command não pode rodar"
    exit 2
  fi
fi

# ---- environment as the ORQ `with-keys.sh`: export what ~/.zshenv defines ---
load_env() {
  set -a
  if [ -f "$HOME/.zshenv" ]; then
    . "$HOME/.zshenv" >/dev/null 2>&1 || true
  fi
  set +a
  # G2: never grow the internal disk with temporary files.
  if [ -d "$EXT_ROOT/tmp" ]; then
    TMPDIR=$EXT_ROOT/tmp
    export TMPDIR
  fi
}
load_env

if [ "$CMD" != status ]; then
  missing_tools=''
  for tool in node pnpm git; do
    command -v "$tool" >/dev/null 2>&1 || missing_tools="$missing_tools $tool"
  done
  if [ -n "$missing_tools" ]; then
    err "ferramenta(s) ausente(s) no PATH:$missing_tools" "exporte o PATH do Mac em ~/.zshenv (node/pnpm em ~/.local/bin, git em /usr/bin)"
    exit 2
  fi
fi

# ---- key variable (NAME only; the value is never read into a message) ----
KEYVAR=${DSH_LIVE_KEY_VAR:-}
if [ -z "$KEYVAR" ] && [ -f "$LIVE/keyvar" ]; then
  KEYVAR=$(tr -d '\r\n' <"$LIVE/keyvar" 2>/dev/null || true)
fi
if [ -z "$KEYVAR" ]; then
  KEYVAR=$DEFAULT_KEY_VAR
fi
if ! valid_var_name "$KEYVAR"; then
  err "nome de variável da chave inválido: '$KEYVAR'" "use apenas letras, dígitos e _ (ex.: OPENROUTER_API_KEY)"
  exit 2
fi

# ---- ref (branch) of the dedicated clone ---------------------------------
REF=$(cat "$LIVE/ref" 2>/dev/null | tr -d '\r\n' || true)
if [ -z "$REF" ]; then
  REF=$DEFAULT_REF
fi
case "$REF" in
  *[!A-Za-z0-9._/-]* | '')
    err "ref inválida em $LIVE/ref: '$REF'" "escreva apenas letras, dígitos, . _ / - (padrão main)"
    exit 2
    ;;
esac

TS=$(date -u +%Y%m%dT%H%M%SZ)
JOB_MODE=$CMD
RESULT=''
RC=0
REPORT=''
LOGFILE=''
OUTFILE=''
LIVE_RESULT_LINE=''
LOCKED=0
COMMIT=none

# ---- history, alert and rotation helpers (metrics only; never secrets) ----
record_history() { # $1 = result, $2 = exit code
  local result=$1 code=$2
  [ -d "$LIVE" ] || return 0
  COMMIT=$(git -C "$REPO" rev-parse HEAD 2>/dev/null || printf 'none')
  NIGHTLY_TS=$TS \
    NIGHTLY_MODE=$JOB_MODE \
    NIGHTLY_REF=$REF \
    NIGHTLY_COMMIT=$COMMIT \
    NIGHTLY_RESULT=$result \
    NIGHTLY_EXIT=$code \
    NIGHTLY_REPORT=$REPORT \
    NIGHTLY_LIVE_RESULT=$LIVE_RESULT_LINE \
    NIGHTLY_HISTORY=$LIVE/history.jsonl \
    node -e '
      const fs = require("node:fs")
      const env = process.env
      let report = null
      const reportPath = env.NIGHTLY_REPORT || ""
      if (reportPath && fs.existsSync(reportPath)) {
        try { report = JSON.parse(fs.readFileSync(reportPath, "utf8")) } catch { report = null }
      }
      let line = null
      const raw = (env.NIGHTLY_LIVE_RESULT || "").trim()
      const match = /^LIVE_RESULT mode=(real|dry|skipped) result=(pass|fail|inconclusive|aborted-cost|skipped|leak|config) exit=(\d+) cost_usd=([\d.]+) requests=(\d+) scenarios=(\d+) k2_median=(\d+\.\d{3}|na) peak=(true|false|na) report=(\S+|none)$/.exec(raw)
      if (match) {
        line = {
          mode: match[1], result: match[2], exit: Number(match[3]), costUsd: Number(match[4]),
          requests: Number(match[5]), k2Median: match[7] === "na" ? null : Number(match[7]),
          peak: match[8] === "na" ? null : match[8] === "true",
        }
      }
      const pick = (value, fallback) => (value === undefined || value === null ? fallback : value)
      const reported = report !== null && fs.existsSync(reportPath)
      const row = {
        ts: env.NIGHTLY_TS,
        mode: reported ? report.mode : pick(line && line.mode, env.NIGHTLY_MODE),
        ref: env.NIGHTLY_REF,
        commit: env.NIGHTLY_COMMIT,
        result: reported ? report.result : pick(line && line.result, env.NIGHTLY_RESULT),
        exit: reported && typeof report.exit === "number" ? report.exit : Number(env.NIGHTLY_EXIT),
        costUsd: reported ? report.totalCostUsd : pick(line && line.costUsd, null),
        requests: reported ? report.requests : pick(line && line.requests, 0),
        k2Median: reported && report.k2 && typeof report.k2.median === "number"
          ? report.k2.median : pick(line && line.k2Median, null),
        peak: reported ? report.peak : pick(line && line.peak, null),
        report: reported ? reportPath : "none",
      }
      fs.appendFileSync(env.NIGHTLY_HISTORY, JSON.stringify(row) + "\n", { mode: 0o600 })
    ' 2>/dev/null || warn "não consegui escrever $LIVE/history.jsonl"
}

write_alert() { # $1 = result, $2 = exit code
  local result=$1 code=$2 hint file
  mkdir -p "$LIVE/alerts" 2>/dev/null || return 0
  case "$result" in
    preflight) hint='preflight/config: NADA foi gasto. Confira a chave, a ref e o clone dedicado (mensagens acima).' ;;
    offline-red) hint='a suíte offline ficou vermelha: NADA foi gasto. Corrija a regressão antes da próxima noite.' ;;
    fail) hint='asserção/relatório falhou (exit 1): leia o relatório e o log do runner.' ;;
    inconclusive) hint='inconclusivo (exit 3): o provedor não entregou; NÃO é regressão — a próxima noite repete.' ;;
    aborted-cost) hint='teto de gasto atingido (exit 4): orçamento — investigue o consumo antes de repetir.' ;;
    leak) hint='INCIDENTE DE SEGREDO (exit 5): o runner apagou os artefatos; não repita sem investigar o canary.' ;;
    crash) hint='o runner terminou sem a linha LIVE_RESULT (processo morto?): leia o log do launchd.' ;;
    *) hint='falha inesperada: leia o log do launchd.' ;;
  esac
  file=$LIVE/alerts/FAILED-$TS.txt
  {
    printf 'dsh-btw nightly — FALHA na execução noturna\n'
    printf 'ts=%s\nresult=%s\nexit=%s\nref=%s\nmode=%s\n' "$TS" "$result" "$code" "$REF" "$JOB_MODE"
    printf 'history=%s\n' "$LIVE/history.jsonl"
    printf 'report=%s\n' "${REPORT:-none}"
    printf 'log=%s\n' "${LOGFILE:-none}"
    printf 'out=%s\n' "${OUTFILE:-none}"
    printf 'dica=%s\n' "$hint"
  } >"$file" 2>/dev/null || return 0
  log "alerta local: $file"
}

rotate() {
  [ -d "$LIVE" ] || return 0
  # 30 newest reports (the metric history lives in history.jsonl forever).
  if [ -d "$LIVE/reports" ]; then
    ls -1t "$LIVE/reports"/*.json 2>/dev/null | tail -n +31 | while IFS= read -r old; do
      rm -f "$old" 2>/dev/null || true
    done
  fi
  # Logs older than 30 days, alerts older than 90 days.
  [ -d "$LIVE/logs" ] && find "$LIVE/logs" -type f -mtime +30 -exec rm -f {} + 2>/dev/null
  [ -d "$LIVE/alerts" ] && find "$LIVE/alerts" -type f -mtime +90 -exec rm -f {} + 2>/dev/null
  return 0
}

finish() { # $1 = result, $2 = exit code
  local result=$1 code=$2
  record_history "$result" "$code"
  if [ "$code" -ne 0 ] && [ "$result" != busy ]; then
    write_alert "$result" "$code"
  fi
  rotate
  exit "$code"
}

# ---- launchd log size cap (the launchd file is outside the external HD) ----
truncate_launchd_log() {
  local file=$HOME/.local/state/$LAUNCHD_LOG_DIR_NAME/launchd.log size
  [ -f "$file" ] || return 0
  size=$(file_size "$file")
  if [ "$size" -gt "$MAX_LAUNCHD_LOG_BYTES" ]; then
    : >"$file" 2>/dev/null || warn "não consegui truncar $file"
    log "log do launchd truncado ($size bytes > 1 MiB)"
  fi
  return 0
}

# ---- exclusive lock (atomic mkdir; stale locks are broken with a warning) --
release_lock() {
  if [ "$LOCKED" = 1 ]; then
    rmdir "$LIVE/lock" 2>/dev/null || true
    LOCKED=0
  fi
}

acquire_lock() {
  local now mtime age
  while :; do
    if mkdir "$LIVE/lock" 2>/dev/null; then
      LOCKED=1
      trap release_lock EXIT
      trap 'release_lock; exit 130' INT TERM HUP
      return 0
    fi
    now=$(now_seconds)
    mtime=$(file_mtime "$LIVE/lock")
    [ "$mtime" -gt 0 ] || mtime=$now
    age=$(( (now - mtime) / 60 ))
    if [ "$age" -gt "$LOCK_MAX_AGE" ]; then
      warn "lock antigo (${age} min > ${LOCK_MAX_AGE} min) — quebrando $LIVE/lock"
      rmdir "$LIVE/lock" 2>/dev/null || true
      if [ -d "$LIVE/lock" ]; then
        err "o lock antigo não pôde ser quebrado (diretório não vazio)" "confira $LIVE/lock e remova à mão após garantir que ninguém está rodando"
        exit 2
      fi
      continue
    fi
    RESULT=busy
    log "outra execução em curso (lock de ${age} min) — result=busy exit=7"
    finish busy 7
  done
}

# ---- preflight of the key (run only; BEFORE any spend) -------------------
preflight_key() {
  local value
  eval "value=\${$KEYVAR:-}"
  if [ -z "$value" ]; then
    unset value
    err "a chave da API não está presente: variável $KEYVAR ausente/vazia no ambiente do wrapper" "exporte $KEYVAR em ~/.zshenv (o wrapper só checa presença; nunca imprima o valor)"
    finish preflight 2
  fi
  unset value
  log "preflight: chave $KEYVAR presente; ref=$REF"
}

# ---- code under test: dedicated clone at origin/<ref> --------------------
prepare_repo() {
  local pwd_abs
  pwd_abs=$(absolute_dir "$REPO")
  if [ -z "$pwd_abs" ]; then
    err "o checkout do job não existe: $REPO" "rode scripts/live/install-nightly.sh --apply (cria o clone dedicado)"
    finish preflight 2
  fi
  REPO=$pwd_abs
  if [ ! -f "$REPO/scripts/live/run-live.mjs" ]; then
    err "o checkout do job não tem scripts/live/run-live.mjs" "a ref '$REF' não contém a F5-03; use uma ref com a suíte (ou --apply --ref)"
    finish preflight 2
  fi
  if [ "$NO_FETCH" = 1 ]; then
    log "fetch/checkout/pnpm install pulados (NIGHTLY_NO_FETCH=1)"
    return 0
  fi
  if ! git -C "$REPO" fetch --prune origin "$REF" >&2; then
    err "git fetch de origin/$REF falhou em $REPO" "confira a rede e a autenticação do repositório privado no Mac (git=ok|denied no status); NÃO crie credenciais"
    finish preflight 2
  fi
  if ! git -C "$REPO" checkout --detach FETCH_HEAD >&2; then
    # The dedicated clone is job-owned state (never a human checkout): if the
    # deterministic build left a stray modification behind, restore it. This is
    # the ONLY `reset --hard` in the project and it never touches a worktree.
    warn "checkout --detach falhou em $REPO (árvore suja?); restaurando o clone dedicado"
    if ! git -C "$REPO" reset --hard FETCH_HEAD >&2; then
      err "git reset --hard FETCH_HEAD também falhou em $REPO" "confira o estado/permissões do clone dedicado ($REPO) e rode --apply"
      finish preflight 2
    fi
  fi
  if ! ( cd "$REPO" && pnpm install --frozen-lockfile --prefer-offline >&2 ); then
    err "pnpm install --frozen-lockfile falhou em $REPO" "confira rede/cache do pnpm no Mac e o lockfile da ref '$REF'"
    finish preflight 2
  fi
  # `pnpm run check` (typecheck) needs the DSH symlinks in node_modules; the
  # script is idempotent and writes only inside the dedicated clone.
  if ! ( cd "$REPO" && pnpm run setup:dev >&2 ); then
    err "pnpm run setup:dev falhou em $REPO" "confira o DSH_CHECKOUT buildado ($DSH_CHECKOUT) e os symlinks de node_modules"
    finish preflight 2
  fi
  return 0
}

# ---- offline gate (run only; a red suite spends NOTHING) -----------------
offline_gate() {
  log "offline: pnpm run check em $REPO"
  if ! ( cd "$REPO" && pnpm run check >&2 ); then
    err "pnpm run check (offline) ficou vermelho — a noite NÃO gastou nada" "corrija a regressão na ref '$REF' antes da próxima execução"
    finish offline-red 1
  fi
  log "offline: verde"
}

# ---- the run itself ------------------------------------------------------
execute() {
  local rc
  if [ "$CMD" = run ]; then
    REPORT=$LIVE/reports/$TS.json
    LOGFILE=$LIVE/logs/$TS.log
    OUTFILE=$LIVE/logs/$TS.out
    log "real: suíte paga --scheduled (teto US$ 0,30; aborto a 90%)"
    (
      cd "$REPO" || exit 2
      DSH_E2E_REAL=1 \
        DSH_E2E_MAX_WORKERS=1 \
        DSH_LIVE_MAX_USD=0.30 \
        TZ=UTC \
        DSH_CHECKOUT=$DSH_CHECKOUT \
        node scripts/live/with-keys.mjs --key-env "$KEYVAR" -- \
        node scripts/live/run-live.mjs --scheduled --report "$REPORT" --log "$LOGFILE"
    ) >"$OUTFILE"
    rc=$?
  else
    REPORT=$LIVE/reports/dry-$TS.json
    LOGFILE=$LIVE/logs/dry-$TS.log
    OUTFILE=$LIVE/logs/dry-$TS.out
    log "dry: execução de custo zero (llm-mock-server; sem chave)"
    (
      cd "$REPO" || exit 2
      DSH_LIVE_DRY=1 \
        TZ=UTC \
        DSH_CHECKOUT=$DSH_CHECKOUT \
        node scripts/live/run-live.mjs --scheduled --dry-run --report "$REPORT" --log "$LOGFILE"
    ) >"$OUTFILE"
    rc=$?
  fi
  # Runner stdout is safe by construction: pass it through (last line is
  # LIVE_RESULT) and keep the copy in logs/<ts>.out for --run-now.
  [ -f "$OUTFILE" ] && cat "$OUTFILE"
  if [ -f "$OUTFILE" ]; then
    LIVE_RESULT_LINE=$(grep -E '^LIVE_RESULT ' "$OUTFILE" 2>/dev/null | tail -n 1)
  fi
  RC=$rc
  if [ -z "$LIVE_RESULT_LINE" ]; then
    [ "$rc" -eq 0 ] && rc=1
    err "o runner terminou (rc=$rc) sem a linha LIVE_RESULT" "leia o log do launchd e o log do runner ($LOGFILE)"
    finish crash "$rc"
  fi
  RESULT=$(printf '%s\n' "$LIVE_RESULT_LINE" | sed -E 's/^LIVE_RESULT mode=[a-z]+ result=([a-z-]+) exit=[0-9]+ .*/\1/')
  case "$RESULT" in
    pass | fail | inconclusive | aborted-cost | skipped | leak | config) : ;;
    *)
      err "linha LIVE_RESULT fora do contrato: $LIVE_RESULT_LINE" "confira a saída do runner em $OUTFILE"
      RESULT=crash
      ;;
  esac
  if [ "$RC" -eq 0 ] && [ "$RESULT" != pass ] && [ "$RESULT" != skipped ]; then
    # A zero exit with a non-pass verdict would be a false green: treat as fail.
    warn "runner saiu 0 mas result=$RESULT — elevando o exit para 1 (anti falso-verde)"
    RC=1
  fi
  finish "$RESULT" "$RC"
}

# ---- status (no secrets; one key=value per line) -------------------------
dsh_state() {
  local bin=$DSH_CHECKOUT/apps/cli/lib/bin.js bin_mtime head_ct
  if [ ! -f "$bin" ]; then
    printf 'missing'
    return 0
  fi
  bin_mtime=$(file_mtime "$bin")
  head_ct=$(git -C "$DSH_CHECKOUT" log -1 --format=%ct 2>/dev/null || printf '0')
  if [ "$head_ct" -gt 0 ] && [ "$bin_mtime" -lt "$head_ct" ]; then
    printf 'stale'
  else
    printf 'built'
  fi
}

print_last_history() {
  local line ts result code
  if [ ! -f "$LIVE/history.jsonl" ]; then
    printf 'last=none result=none exit=none\n'
    return 0
  fi
  line=$(tail -n 1 "$LIVE/history.jsonl" 2>/dev/null)
  if [ -z "$line" ]; then
    printf 'last=none result=none exit=none\n'
    return 0
  fi
  ts=$(printf '%s\n' "$line" | sed -E 's/.*"ts":"([^"]*)".*/\1/')
  result=$(printf '%s\n' "$line" | sed -E 's/.*"result":"([^"]*)".*/\1/')
  code=$(printf '%s\n' "$line" | sed -E 's/.*"exit":([0-9]+).*/\1/')
  printf 'last=%s result=%s exit=%s\n' "${ts:-unknown}" "${result:-unknown}" "${code:-unknown}"
}

status_cmd() {
  local node_v pnpm_v key fda git_state alerts
  node_v=$(node -v 2>/dev/null | head -n 1)
  [ -n "$node_v" ] || node_v=missing
  pnpm_v=$(pnpm -v 2>/dev/null | head -n 1)
  [ -n "$pnpm_v" ] || pnpm_v=missing
  fda=denied
  ls "$EXT_ROOT" >/dev/null 2>&1 && fda=ok
  git_state=denied
  if [ -d "$REPO/.git" ] && git -C "$REPO" ls-remote origin HEAD >/dev/null 2>&1; then
    git_state=ok
  fi
  eval "key_value=\${$KEYVAR:-}"
  if [ -n "$key_value" ]; then key=set; else key=missing; fi
  unset key_value
  alerts=$(find "$LIVE/alerts" -name 'FAILED-*.txt' -mtime -7 2>/dev/null | wc -l | tr -d ' ')
  [ -n "$alerts" ] || alerts=0
  printf 'node=%s\n' "$node_v"
  printf 'pnpm=%s\n' "$pnpm_v"
  printf 'ref=%s\n' "$REF"
  printf 'key=%s\n' "$key"
  printf 'fda=%s\n' "$fda"
  printf 'git=%s\n' "$git_state"
  printf 'dsh=%s\n' "$(dsh_state)"
  print_last_history
  printf 'alerts7d=%s\n' "$alerts"
}

# ---- entry point ---------------------------------------------------------
case "$CMD" in
  status)
    status_cmd
    exit 0
    ;;
  run | dry)
    if [ "$CMD" = run ]; then
      preflight_key
    fi
    mkdir -p "$LIVE/reports" "$LIVE/logs" "$LIVE/alerts" 2>/dev/null || {
      err "não consegui criar $LIVE/{reports,logs,alerts}" "confira o HD externo /Volumes/Ext2TB e as permissões de $STATE"
      exit 2
    }
    truncate_launchd_log
    acquire_lock
    prepare_repo
    if [ "$CMD" = run ]; then
      offline_gate
    fi
    execute
    ;;
esac
