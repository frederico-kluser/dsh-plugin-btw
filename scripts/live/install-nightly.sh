#!/usr/bin/env bash
# =============================================================================
# scripts/live/install-nightly.sh — F5-10: instalador do job noturno real do
# dsh-plugin-btw no Mac mini (ROADMAP F5-10 PASSO 2).
# =============================================================================
# Roda NO ACER e só orquestra SSH: nenhum arquivo deste repositório é escrito
# aqui. O padrão é o dos serviços do titular (`install-ai-memory.sh`,
# `install-mac-kluser-web.sh`): LaunchDaemon com `UserName minim1` que abre um
# SSH para 127.0.0.1 com uma chave DEDICADA cuja linha de `authorized_keys` tem
# *forced command* — um job de launchd não lê `/Volumes/Ext2TB` (TCC de volume
# removível; só a sessão SSH herda a FDA do interruptor Remote Login) e o
# auto-login está desligado.
#
# Uso:
#   scripts/live/install-nightly.sh                       # = --plan (nada muda)
#   scripts/live/install-nightly.sh --plan | --dry-run    # imprime o plano
#   scripts/live/install-nightly.sh --apply [opções]      # instala (idempotente)
#   scripts/live/install-nightly.sh --install             # alias de --apply
#   scripts/live/install-nightly.sh --check               # 6 seções OK|ACT|WARN|ERR
#   scripts/live/install-nightly.sh --run-now [--dry]     # 1 execução imediata
#   scripts/live/install-nightly.sh --status              # ref, 7 últimas, K2, alertas
#   scripts/live/install-nightly.sh --disable             # pausa (bootout + disable)
#   scripts/live/install-nightly.sh --enable              # reativa o agendamento
#   scripts/live/install-nightly.sh --uninstall [--purge] # rollback
#
# Opções de --apply/--plan/--check:
#   --ref REF        ref do clone dedicado (padrão main; ≠ main ⇒ WARN — só
#                    validação pré-merge explícita)
#   --mode run|dry   modo do agendamento (padrão run; dry = custo zero)
#   --hour-utc HH:MM horário-alvo em UTC (padrão 05:17; precisa estar 04:00–06:00)
#   --key-var NOME   NOME da variável da chave (padrão DEEPSEEK_API_KEY; na rota
#                    OpenRouter do Mac: OPENROUTER_API_KEY) — nunca o valor
#
# HITL (ROADMAP F5-10): instalar o serviço e gastar a cada noite são DUAS
# decisões do titular. Este script instala; o AGENDAMENTO só gasta depois de o
# titular autorizar o gasto recorrente. Para deixar pausado use `--disable`
# (o passo exato de ativação é impresso por `--disable`/`--plan`).
#
# Exit codes: 0 ok · 1 falha/ERR · 2 uso inválido · 3 SSH/ambiente inválido.
# Mensagens no formato `Erro: <o quê> — Solução: <o que fazer>`; sem segredos
# (a chave é gerada no Mac e nunca sai de lá; o instalador nunca imprime valor).
# =============================================================================
set -uo pipefail

HOST="${MACMINI_HOST:-macmini}"
LABEL=com.ondokai.dsh-btw-nightly
EXT=/Volumes/Ext2TB
STATE=$EXT/State/dsh-plugin-btw
LIVE=$STATE/live
REPO=$LIVE/repo
KEY_NAME=dsh-btw-nightly_ed25519
TAG=dsh-btw-nightly-fda
PLIST=/Library/LaunchDaemons/$LABEL.plist
WRAPPER_DEST=$LIVE/bin/nightly.sh
LAUNCHD_DIR_REL=.local/state/dsh-btw-nightly
DEFAULT_HOUR_UTC=05:17
DEFAULT_REF=main
DEFAULT_MODE=run
DEFAULT_KEY_VAR=DEEPSEEK_API_KEY
LOCK_MAX_AGE=180
CURRENT_UTC_HHMM=$(date -u +%H:%M)

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
WRAPPER_SRC=$HERE/nightly.sh
SSH_BASE=(ssh -o BatchMode=yes -o ConnectTimeout=15)

# ---- output helpers -------------------------------------------------------
hdr() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '  \033[32mOK\033[0m   %s\n' "$*"; }
act() { printf '  \033[33mACT\033[0m  %s\n' "$*"; }
warn() { printf '  \033[33mWARN\033[0m %s\n' "$*"; }
err() { printf '  \033[31mERR\033[0m  %s\n' "$*" >&2; }
die() { printf 'Erro: %s — Solução: %s\n' "$1" "$2" >&2; exit "${3:-2}"; }

usage() { sed -n '2,60p' "$0"; }

sha256_file() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    openssl dgst -sha256 "$1" | awk '{print $NF}'
  fi
}

b64_file() { base64 <"$1" | tr -d '\n'; }

valid_ref() { case "$1" in '' | *[!A-Za-z0-9._/-]* | *..* | */ | *//*) return 1 ;; esac; case "$1" in -*) return 1 ;; esac; return 0; }
valid_var() { case "$1" in '' | *[!A-Za-z0-9_]*) return 1 ;; esac; case "$1" in [A-Za-z_]*) return 0 ;; *) return 1 ;; esac; }
valid_hour_utc() {
  case "$1" in
    [0-2][0-9]:[0-5][0-9]) : ;;
    *) return 1 ;;
  esac
  local hh=${1%%:*} mm=${1##*:} total
  hh=$((10#$hh)); mm=$((10#$mm))
  total=$((hh * 60 + mm))
  [ "$total" -ge 240 ] && [ "$total" -le 360 ]
}

# ---- timezone helpers (StartCalendarInterval uses LOCAL time) -------------
tz_offset_minutes() { # $1 = +hhmm / -hhmm → minutes east of UTC
  local sign hh mm
  case "$1" in
    [+-][0-9][0-9][0-9][0-9]) : ;;
    *) return 1 ;;
  esac
  sign=${1:0:1}
  hh=$((10#${1:1:2}))
  mm=$((10#${1:3:2}))
  if [ "$sign" = "-" ]; then
    printf '%s' $(( -(hh * 60 + mm) ))
  else
    printf '%s' $((hh * 60 + mm))
  fi
}

hhmm() { # $1 minutes of day (0..1439) → HH:MM
  local m=$(( $1 % 1440 ))
  [ "$m" -lt 0 ] && m=$((m + 1440))
  printf '%02d:%02d' $((m / 60)) $((m % 60))
}

utc_to_local_hhmm() { # $1=utc minutes, $2=offset minutes
  hhmm $(( $1 + $2 ))
}

local_to_utc_minutes() { # $1=local minutes, $2=offset minutes
  local m=$(( $1 - $2 ))
  [ "$m" -lt 0 ] && m=$((m + 1440))
  printf '%s' $((m % 1440))
}

# ---- argument parsing -----------------------------------------------------
ACTION=plan
NOW_DRY=0
PURGE=0
REF=$DEFAULT_REF
JOBMODE=$DEFAULT_MODE
HOUR_UTC=$DEFAULT_HOUR_UTC
KEYVAR=$DEFAULT_KEY_VAR

while [ "$#" -gt 0 ]; do
  case "$1" in
    --plan | --dry-run) ACTION=plan ;;
    --apply | --install) ACTION=apply ;;
    --check) ACTION=check ;;
    --run-now) ACTION=run-now ;;
    --status) ACTION=status ;;
    --uninstall) ACTION=uninstall ;;
    --enable) ACTION=enable ;;
    --disable) ACTION=disable ;;
    --purge) PURGE=1 ;;
    --dry) NOW_DRY=1 ;;
    --ref)
      [ "$#" -ge 2 ] || die "--ref exige um valor" "use --ref REF (padrão main)" 2
      REF=$2
      shift
      ;;
    --mode)
      [ "$#" -ge 2 ] || die "--mode exige um valor" "use --mode run|dry" 2
      JOBMODE=$2
      shift
      ;;
    --hour-utc)
      [ "$#" -ge 2 ] || die "--hour-utc exige um valor" "use --hour-utc HH:MM (04:00–06:00 UTC)" 2
      HOUR_UTC=$2
      shift
      ;;
    --key-var)
      [ "$#" -ge 2 ] || die "--key-var exige um valor" "use --key-var NOME (nome da variável, nunca o valor)" 2
      KEYVAR=$2
      shift
      ;;
    -h | --help) usage; exit 0 ;;
    *) die "opção desconhecida: $1" "veja --help" 2 ;;
  esac
  shift
done

valid_ref "$REF" || die "ref inválida: '$REF'" "use letras, números, . _ / - (sem '..', sem barra final)"
case "$JOBMODE" in run | dry) : ;; *) die "modo inválido: '$JOBMODE'" "use --mode run (pago) ou --mode dry (custo zero)" 2 ;; esac
valid_hour_utc "$HOUR_UTC" || die "horário-alvo fora da janela: '$HOUR_UTC'" "use --hour-utc HH:MM entre 04:00 e 06:00 UTC (fora do pico; padrão 05:17)" 2
valid_var "$KEYVAR" || die "nome de variável inválido: '$KEYVAR'" "use apenas letras, dígitos e _ (ex.: OPENROUTER_API_KEY)" 2
[ -f "$WRAPPER_SRC" ] || die "wrapper ausente: $WRAPPER_SRC" "rode a partir do repositório (scripts/live/install-nightly.sh)" 1

# ---- remote probe (read-only: nothing is changed) -------------------------
probe_remote() {
  "${SSH_BASE[@]}" "$HOST" "bash -s" <<'PROBE'
set -u
printf 'user=%s\n' "$(id -un)"
printf 'home=%s\n' "$HOME"
printf 'tz=%s\n' "$(date +%z)"
printf 'tzname=%s\n' "$(date +%Z)"
printf 'now=%s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')"
sudo -n true 2>/dev/null && printf 'sudo=ok\n' || printf 'sudo=denied\n'
ls /Volumes/Ext2TB >/dev/null 2>&1 && printf 'ext=ok\n' || printf 'ext=denied\n'
for f in ref keyvar mode; do
  p="/Volumes/Ext2TB/State/dsh-plugin-btw/live/$f"
  [ -f "$p" ] && printf '%s=%s\n' "$f" "$(tr -d '\r\n' <"$p")"
done
P=/Library/LaunchDaemons/com.ondokai.dsh-btw-nightly.plist
if [ -f "$P" ]; then
  printf 'plist=present\n'
  printf 'plist_hour=%s\n' "$(plutil -extract StartCalendarInterval.Hour raw -o - "$P" 2>/dev/null)"
  printf 'plist_minute=%s\n' "$(plutil -extract StartCalendarInterval.Minute raw -o - "$P" 2>/dev/null)"
else
  printf 'plist=absent\n'
fi
if [ -f "$HOME/.ssh/dsh-btw-nightly_ed25519" ]; then printf 'key=present\n'; else printf 'key=absent\n'; fi
if [ -e "/Volumes/Ext2TB/State/dsh-plugin-btw/live/repo/.git" ]; then printf 'clone=present\n'; else printf 'clone=absent\n'; fi
if [ -d "/Volumes/Ext2TB/State/dsh-plugin-btw/live/disabled" ]; then printf 'paused=yes\n'; fi
PROBE
}

PROBE_USER='' PROBE_HOME='' PROBE_TZ='' PROBE_TZNAME='' PROBE_NOW=''
PROBE_SUDO='' PROBE_EXT='' PROBE_REF='' PROBE_KEYVAR='' PROBE_MODE_F=''
PROBE_PLIST='' PROBE_HOUR='' PROBE_MINUTE='' PROBE_KEY='' PROBE_CLONE='' PROBE_PAUSED=''

parse_probe() {
  local line key value
  while IFS= read -r line; do
    case "$line" in *=*) : ;; *) continue ;; esac
    key=${line%%=*}
    value=${line#*=}
    case "$key" in
      user) PROBE_USER=$value ;;
      home) PROBE_HOME=$value ;;
      tz) PROBE_TZ=$value ;;
      tzname) PROBE_TZNAME=$value ;;
      now) PROBE_NOW=$value ;;
      sudo) PROBE_SUDO=$value ;;
      ext) PROBE_EXT=$value ;;
      ref) PROBE_REF=$value ;;
      keyvar) PROBE_KEYVAR=$value ;;
      mode) PROBE_MODE_F=$value ;;
      plist) PROBE_PLIST=$value ;;
      plist_hour) PROBE_HOUR=$value ;;
      plist_minute) PROBE_MINUTE=$value ;;
      key) PROBE_KEY=$value ;;
      clone) PROBE_CLONE=$value ;;
      paused) PROBE_PAUSED=$value ;;
    esac
  done
}

do_probe() {
  local out
  if ! out=$(probe_remote 2>&1); then
    printf '%s\n' "$out" >&2
    die "não consegui falar com $HOST por SSH (BatchMode)" "confira o alias SSH 'macmini' e a chave do Acer (scripts/remote/preflight.sh)" 3
  fi
  parse_probe <<<"$out"
  [ -n "$PROBE_USER" ] && [ -n "$PROBE_HOME" ] || die "o probe do Mac não devolveu user/home" "verifique o SSH e rode --plan de novo" 3
  PROBE_OFFSET=$(tz_offset_minutes "$PROBE_TZ") || die "fuso do Mac inesperado: '$PROBE_TZ'" "confira 'date +%z' no Mac" 3
  if [ "$PROBE_USER" != "minim1" ] && [ "${ALLOW_ANY_USER:-0}" != "1" ]; then
    die "usuário SSH do Mac é '$PROBE_USER' (esperado minim1)" "use MACMINI_HOST com o host do usuário minim1 ou exporte ALLOW_ANY_USER=1 conscientemente" 3
  fi
  if [ "$PROBE_EXT" != ok ]; then
    die "sem acesso a $EXT na sessão SSH (fda=denied)" "ligue o interruptor Remote Login → 'Allow full disk access for remote users' (manual no Mac) e repita" 3
  fi
  # globals consumed by render_plist()
  REMOTE_HOME=$PROBE_HOME
  REMOTE_USER=$PROBE_USER
}

# ---- plist model ----------------------------------------------------------
render_plist() { # globals: PLIST_HOUR PLIST_MINUTE REMOTE_HOME REMOTE_USER
  cat <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!--
  F5-10 — job noturno real do dsh-plugin-btw (ROADMAP F5-10).
  LaunchDaemon + SSH local com chave DEDICADA e forced command que executa
  $WRAPPER_DEST — um job de launchd não lê /Volumes/Ext2TB (TCC de volume
  removível, mesmo root); a sessão SSH herda a Full Disk Access do interruptor
  Remote Login. Gerado por scripts/live/install-nightly.sh: NÃO edite à mão —
  repita --apply.
-->
<plist version="1.0">
<dict>
    <key>Label</key><string>$LABEL</string>
    <key>UserName</key><string>$REMOTE_USER</string>
    <key>ProgramArguments</key>
    <array>
        <string>/usr/bin/ssh</string>
        <string>-F</string><string>/dev/null</string>
        <string>-i</string><string>$REMOTE_HOME/.ssh/$KEY_NAME</string>
        <string>-o</string><string>IdentitiesOnly=yes</string>
        <string>-o</string><string>BatchMode=yes</string>
        <string>-o</string><string>PreferredAuthentications=publickey</string>
        <string>-o</string><string>StrictHostKeyChecking=accept-new</string>
        <string>-o</string><string>ServerAliveInterval=30</string>
        <string>-o</string><string>ServerAliveCountMax=3</string>
        <string>-o</string><string>ConnectTimeout=10</string>
        <string>-T</string>
        <string>$REMOTE_USER@127.0.0.1</string>
        <string>$JOBMODE</string>
    </array>
    <key>StartCalendarInterval</key>
    <dict>
        <key>Hour</key><integer>$PLIST_HOUR</integer>
        <key>Minute</key><integer>$PLIST_MINUTE</integer>
    </dict>
    <key>RunAtLoad</key><false/>
    <key>ThrottleInterval</key><integer>300</integer>
    <key>ProcessType</key><string>Background</string>
    <key>WorkingDirectory</key><string>$REMOTE_HOME</string>
    <key>StandardOutPath</key><string>$REMOTE_HOME/$LAUNCHD_DIR_REL/launchd.log</string>
    <key>StandardErrorPath</key><string>$REMOTE_HOME/$LAUNCHD_DIR_REL/launchd.log</string>
</dict>
</plist>
PLIST_EOF
}

forced_command_line() { # $1 = public key text (placeholder in --plan)
  printf 'command="/bin/bash %s",restrict,from="127.0.0.1,::1" %s\n' "$WRAPPER_DEST" "$1"
}

# Compute PLIST_HOUR/PLIST_MINUTE from --hour-utc and the Mac offset.
compute_schedule() {
  local utc_h utc_m utc_min local_min
  utc_h=$((10#${HOUR_UTC%%:*}))
  utc_m=$((10#${HOUR_UTC##*:}))
  utc_min=$((utc_h * 60 + utc_m))
  local_min=$(( (utc_min + PROBE_OFFSET + 1440) % 1440 ))
  PLIST_HOUR=$((local_min / 60))
  PLIST_MINUTE=$((local_min % 60))
  LOCAL_HHMM=$(hhmm "$local_min")
}

# ---- plan -----------------------------------------------------------------
show_plan() {
  do_probe
  compute_schedule
  local wrapper_sha plist_text
  wrapper_sha=$(sha256_file "$WRAPPER_SRC")
  plist_text=$(render_plist)

  printf '\033[1minstall-nightly — PLANO (nada será alterado)\033[0m\n'
  printf '  host............ %s (user=%s, home=%s)\n' "$HOST" "$PROBE_USER" "$PROBE_HOME"
  printf '  agora no Mac.... %s (fuso %s %s)\n' "$PROBE_NOW" "$PROBE_TZ" "$PROBE_TZNAME"
  printf '  sudo -n......... %s\n' "$PROBE_SUDO"
  printf '  HD externo...... %s\n' "$PROBE_EXT"
  hdr "1. Agendamento"
  printf '  horário-alvo UTC: %s (janela 04:00–06:00 UTC = fora do pico)\n' "$HOUR_UTC"
  printf '  hora LOCAL do plist (StartCalendarInterval): %02d:%02d (= %s UTC, offset %s)\n' "$PLIST_HOUR" "$PLIST_MINUTE" "$HOUR_UTC" "$PROBE_TZ"
  printf '  modo............ %s (%s)\n' "$JOBMODE" "$([ "$JOBMODE" = run ] && printf 'pago, teto US$ 0,30 por execução' || printf 'custo zero')"
  printf '  ref............. %s%s\n' "$REF" "$([ "$REF" = main ] && printf '' || printf '  (WARN: ≠ main — validação pré-merge provisória)')"
  printf '  key-var......... %s (só o NOME; o valor nunca sai do Mac)\n' "$KEYVAR"
  hdr "2. Arquivos no Mac"
  printf '  label........... %s\n' "$LABEL"
  printf '  plist........... %s (root:wheel 644; gerado por este instalador)\n' "$PLIST"
  printf '  wrapper......... %s (sha256 %s)\n' "$WRAPPER_DEST" "$wrapper_sha"
  printf '  clone dedicado.. %s (gh repo clone frederico-kluser/dsh-plugin-btw; HEAD destacado em origin/%s)\n' "$REPO" "$REF"
  printf '  estado.......... %s/{reports,logs,alerts,ref,keyvar,mode,history.jsonl}\n' "$LIVE"
  printf '  log do launchd.. %s/%s/launchd.log (fora do HD externo: o launchd o abre antes de existir a sessão SSH)\n' "$PROBE_HOME" "$LAUNCHD_DIR_REL"
  printf '  chave dedicada.. %s/.ssh/%s (ed25519, 0600, comentário %s; criada no --apply)\n' "$PROBE_HOME" "$KEY_NAME" "$TAG"
  printf '  diretórios atuais: clone=%s ref=%s keyvar=%s mode=%s plist=%s key=%s\n' \
    "$PROBE_CLONE" "${PROBE_REF:-none}" "${PROBE_KEYVAR:-none}" "${PROBE_MODE_F:-none}" "$PROBE_PLIST" "$PROBE_KEY"
  hdr "3. authorized_keys (linha com forced command)"
  printf '  %s\n' "$(forced_command_line '<chave-pública-gerada-no---apply>')"
  hdr "4. Comandos sudo (somente estes)"
  printf '  sudo install -o root -g wheel -m 644 <plist> %s\n' "$PLIST"
  printf '  sudo launchctl bootout system/%s   (|| true)\n' "$LABEL"
  printf '  sudo launchctl enable system/%s\n' "$LABEL"
  printf '  sudo launchctl bootstrap system %s\n' "$PLIST"
  hdr "5. plist renderizado"
  printf '%s\n' "$plist_text" | sed 's/^/  /'
  hdr "Resumo"
  printf '  --plan não altera nada. Para instalar: --apply (HITL nº 1 do titular: serviço).\n'
  printf '  Para deixar PAUSADO depois: --disable (o agendamento só gasta com HITL nº 2).\n'
  return 0
}

# ===========================================================================
#  apply
# ===========================================================================
do_apply() {
  do_probe
  [ "$PROBE_SUDO" = ok ] || die "sudo -n não funciona no Mac" "o serviço precisa de sudo para o plist; confira o NOPASSWD do minim1" 3
  compute_schedule
  local wrapper_b64 wrapper_sha plist_b64
  wrapper_b64=$(b64_file "$WRAPPER_SRC")
  wrapper_sha=$(sha256_file "$WRAPPER_SRC")
  plist_b64=$(printf '%s\n' "$(render_plist)" | base64 | tr -d '\n')
  TS=$(date -u +%Y%m%d-%H%M%S)

  printf '\033[1minstall-nightly — APPLY · %s · ref=%s mode=%s key-var=%s\033[0m\n' "$HOST" "$REF" "$JOBMODE" "$KEYVAR"
  printf '  agendamento: %02d:%02d local (= %s UTC; offset %s)\n' "$PLIST_HOUR" "$PLIST_MINUTE" "$HOUR_UTC" "$PROBE_TZ"

  local envs
  envs="REF='$REF' JOBMODE='$JOBMODE' KEYVAR='$KEYVAR' PLIST_B64='$plist_b64' WRAPPER_B64='$wrapper_b64' WRAPPER_SHA='$wrapper_sha' TS='$TS'"
  "${SSH_BASE[@]}" "$HOST" "$envs bash -s" <<'REMOTE'
set -u
EXT=/Volumes/Ext2TB
STATE=$EXT/State/dsh-plugin-btw
LIVE=$STATE/live
REPO=$LIVE/repo
LABEL=com.ondokai.dsh-btw-nightly
PLIST=/Library/LaunchDaemons/$LABEL.plist
KEY_NAME=dsh-btw-nightly_ed25519
TAG=dsh-btw-nightly-fda
WRAPPER=$LIVE/bin/nightly.sh
LAUNCHD_DIR=$HOME/.local/state/dsh-btw-nightly
FAIL=0
hdr() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '  \033[32mOK\033[0m   %s\n' "$*"; }
act() { printf '  \033[33mACT\033[0m  %s\n' "$*"; }
warn() { printf '  \033[33mWARN\033[0m %s\n' "$*"; }
err() { printf '  \033[31mERR\033[0m  %s\n' "$*" >&2; FAIL=1; }
lock_recent() {
  [ -d "$LIVE/lock" ] || { printf '0'; return 0; }
  now=$(date +%s); mtime=$(stat -f %m "$LIVE/lock" 2>/dev/null || printf '0')
  age=$(( (now - mtime) / 60 ))
  [ "$age" -lt 180 ] && printf '1' || printf '0'
}
sha_of_file() { shasum -a 256 "$1" 2>/dev/null | awk '{print $1}'; }

hdr "0. Ambiente"
ls "$EXT" >/dev/null 2>&1 && ok "$EXT acessível (TCC/FDA)" || err "sem acesso a $EXT na sessão SSH"
sudo -n true 2>/dev/null && ok "sudo -n" || err "sudo -n não funciona"
[ -n "${REF:-}" ] && ok "parâmetros recebidos (ref=$REF mode=$JOBMODE key-var=$KEYVAR)" || err "REF ausente"

hdr "1. Diretórios no HD externo (+ log do launchd no interno)"
for d in "$LIVE/bin" "$LIVE/reports" "$LIVE/logs" "$LIVE/alerts" "$LAUNCHD_DIR"; do
  if [ -d "$d" ]; then ok "$d"; else mkdir -p "$d" && act "criado $d" || err "falha ao criar $d"; fi
done

hdr "2. Clone dedicado e ref"
if [ -e "$REPO/.git" ]; then
  ok "clone dedicado $REPO"
else
  mkdir -p "$LIVE"
  if gh repo clone frederico-kluser/dsh-plugin-btw "$REPO" >/dev/null 2>&1; then
    act "clonado frederico-kluser/dsh-plugin-btw em $REPO"
  else
    err "gh repo clone do repositório privado falhou (não crie credenciais)"
    printf '  clone pendente: use o procedimento da skill macmini (setup-deploy-key.sh) com confirmação do titular\n'
    exit 1
  fi
fi
if ! git -C "$REPO" fetch --prune origin "$REF" >/dev/null 2>&1; then
  err "git fetch de origin/$REF falhou (git=denied? credencial do repositório privado)"
  exit 1
fi
ok "git fetch origin/$REF"
if git -C "$REPO" cat-file -e "origin/$REF:scripts/live/run-live.mjs" 2>/dev/null; then
  ok "origin/$REF tem scripts/live/run-live.mjs (F5-03)"
else
  err "origin/$REF sem scripts/live/run-live.mjs (F5-03 não mesclada)"
  printf '  Solução: mescle o PR da F5-03 em main e repita --apply sem --ref\n'
  exit 1
fi
if [ -f "$LIVE/ref" ] && [ "$(cat "$LIVE/ref")" = "$REF" ]; then ok "ref instalada: $REF"; else printf '%s\n' "$REF" >"$LIVE/ref" && act "ref gravada: $REF"; fi
if [ -f "$LIVE/keyvar" ] && [ "$(cat "$LIVE/keyvar")" = "$KEYVAR" ]; then ok "keyvar instalado: $KEYVAR"; else printf '%s\n' "$KEYVAR" >"$LIVE/keyvar" && chmod 600 "$LIVE/keyvar" && act "keyvar gravado: $KEYVAR (só o NOME)"; fi
if [ -f "$LIVE/mode" ] && [ "$(cat "$LIVE/mode")" = "$JOBMODE" ]; then ok "mode instalado: $JOBMODE"; else printf '%s\n' "$JOBMODE" >"$LIVE/mode" && act "mode gravado: $JOBMODE"; fi

hdr "3. Chave SSH dedicada (ed25519, sem passphrase, comentário $TAG)"
mkdir -p "$HOME/.ssh"; chmod 700 "$HOME/.ssh"
if [ -f "$HOME/.ssh/$KEY_NAME" ]; then
  ok "chave existente $HOME/.ssh/$KEY_NAME"
else
  ssh-keygen -q -t ed25519 -N "" -C "$TAG" -f "$HOME/.ssh/$KEY_NAME" >/dev/null 2>&1 && act "chave criada" || err "ssh-keygen falhou"
fi
chmod 600 "$HOME/.ssh/$KEY_NAME" 2>/dev/null && ok "chave 0600" || err "não consegui chmod 600 na chave"

hdr "4. Wrapper instalado (sha256 conferido)"
TMPWRAP=$EXT/tmp/$LABEL.nightly.$$
printf '%s' "${WRAPPER_B64:?}" | base64 --decode >"$TMPWRAP" 2>/dev/null || { err "decode do wrapper falhou"; rm -f "$TMPWRAP"; exit 1; }
if [ "$(sha_of_file "$TMPWRAP")" != "${WRAPPER_SHA:?}" ]; then
  err "sha256 do wrapper recebido difere do esperado (corrupção no transporte)"
  rm -f "$TMPWRAP"; exit 1
fi
if [ -f "$WRAPPER" ] && [ "$(sha_of_file "$WRAPPER")" = "$WRAPPER_SHA" ]; then
  ok "wrapper em dia ($WRAPPER)"
  rm -f "$TMPWRAP"
else
  install -m 0755 "$TMPWRAP" "$WRAPPER" && act "wrapper instalado (0755, sha256 $WRAPPER_SHA)" || err "instalar o wrapper falhou"
  rm -f "$TMPWRAP"
fi

hdr "5. authorized_keys (forced command restrito a localhost)"
AUTH=$HOME/.ssh/authorized_keys
PUB=$(cat "$HOME/.ssh/$KEY_NAME.pub")
WANT="command=\"/bin/bash $WRAPPER\",restrict,from=\"127.0.0.1,::1\" $PUB"
if [ -f "$AUTH" ] && grep -qxF "$WANT" "$AUTH" 2>/dev/null; then
  ok "linha $TAG presente e correta"
else
  cp -p "$AUTH" "$AUTH.bak-$TS" 2>/dev/null || true
  { [ -f "$AUTH" ] && grep -v "$TAG" "$AUTH" || true; printf '%s\n' "$WANT"; } >"$AUTH.tmp.$$" && mv -f "$AUTH.tmp.$$" "$AUTH" && chmod 600 "$AUTH"
  act "authorized_keys regravado (backup .bak-$TS)"
fi

hdr "6. LaunchDaemon $LABEL"
TMPSPLIT=$EXT/tmp/$LABEL.plist.$$
printf '%s' "${PLIST_B64:?}" | base64 --decode >"$TMPSPLIT" 2>/dev/null || { err "decode do plist falhou"; rm -f "$TMPSPLIT"; exit 1; }
if ! plutil -lint "$TMPSPLIT" >/dev/null 2>&1; then
  err "plist gerado não passa em plutil -lint"; rm -f "$TMPSPLIT"; exit 1
fi
rm -f "$TMPSPLIT"
CHANGED_PLIST=0
if [ -f "$PLIST" ] && [ "$(sudo shasum -a 256 "$PLIST" | awk '{print $1}')" = "$(printf '%s' "${PLIST_B64}" | base64 --decode | shasum -a 256 | awk '{print $1}')" ]; then
  ok "plist instalado e byte-idêntico ao renderizado"
else
  printf '%s' "${PLIST_B64}" | base64 --decode >"$EXT/tmp/$LABEL.plist.$$" && plutil -lint "$EXT/tmp/$LABEL.plist.$$" >/dev/null &&
    sudo install -o root -g wheel -m 644 "$EXT/tmp/$LABEL.plist.$$" "$PLIST" && act "plist instalado (root:wheel 644)" || err "instalar o plist falhou"
  rm -f "$EXT/tmp/$LABEL.plist.$$"
  CHANGED_PLIST=1
fi
LOADED=0
sudo launchctl print "system/$LABEL" >/dev/null 2>&1 && LOADED=1
PAUSED=0
[ -f "$LIVE/disabled" ] && PAUSED=1
if [ "$PAUSED" = 1 ] && [ "$LOADED" = 0 ]; then
  ok "serviço PAUSADO (marcador $LIVE/disabled): agendamento continua desligado"
  printf '  ATENÇÃO: ative só com --enable (HITL nº 2 de gasto recorrente)\n'
elif [ "$LOADED" = 1 ] && [ "$CHANGED_PLIST" = 0 ]; then
  ok "job já carregado; nada a fazer (idempotente)"
else
  if [ "$(lock_recent)" = 1 ]; then
    err "execução noturna em curso — recuso bootout"
    printf '  Solução: aguarde o fim (≤ 30 min) e repita --apply\n'
    exit 1
  fi
  sudo launchctl bootout "system/$LABEL" >/dev/null 2>&1 || true
  if ! sudo launchctl enable "system/$LABEL"; then err "launchctl enable falhou"; fi
  if sudo launchctl bootstrap system "$PLIST" 2>/dev/null; then
    act "job carregado (enable + bootstrap; RunAtLoad=false: não roda agora)"
  else
    err "launchctl bootstrap falhou (ver: sudo launchctl print system/$LABEL)"
  fi
  rm -f "$LIVE/disabled"
  PAUSED=0
fi
if [ "$PAUSED" = 0 ]; then
  STATE_LINE=$(sudo launchctl print "system/$LABEL" 2>/dev/null | awk -F'= ' '/^\tstate =/{print $2; exit}')
  [ "$STATE_LINE" = "not running" ] && ok "state=not running (agendado para $JOBMODE em hora local)" || warn "state=${STATE_LINE:-desconhecido}"
  NEXT=$(sudo launchctl print "system/$LABEL" 2>/dev/null | sed -n 's/.*[Nn]ext run time = //p' | head -n 1)
  [ -n "$NEXT" ] && printf '  próxima execução (launchd): %s\n' "$NEXT"
fi

hdr "Resumo"
if [ "$FAIL" = 0 ]; then ok "serviço instalado (HITL nº 1). O AGENDAMENTO só gasta com o HITL nº 2 (gasto recorrente)."; else err "há itens ERR acima"; fi
exit "$FAIL"
REMOTE
  return $?
}

# ===========================================================================
#  check
# ===========================================================================
do_check() {
  do_probe
  # Installed parameters (re-render with the SAME ones).
  local ref keyvar mode hour minute
  ref=${PROBE_REF:-$DEFAULT_REF}
  keyvar=${PROBE_KEYVAR:-$DEFAULT_KEY_VAR}
  mode=${PROBE_MODE_F:-$DEFAULT_MODE}
  if [ "$PROBE_PLIST" = present ] && [ -n "$PROBE_HOUR" ] && [ -n "$PROBE_MINUTE" ]; then
    hour=$PROBE_HOUR
    minute=$PROBE_MINUTE
  else
    compute_schedule
    hour=$PLIST_HOUR
    minute=$PLIST_MINUTE
  fi
  JOBMODE=$mode
  PLIST_HOUR=$hour
  PLIST_MINUTE=$minute
  local plist_b64 wrapper_sha
  plist_b64=$(render_plist | base64 | tr -d '\n')
  wrapper_sha=$(sha256_file "$WRAPPER_SRC")
  local envs
  envs="EXPECTED_PLIST_B64='$plist_b64' WRAPPER_SHA='$wrapper_sha' REF='$ref' KEYVAR='$keyvar' JOBMODE='$mode' HOUR_LOCAL='$hour' MIN_LOCAL='$minute' OFFSET='$PROBE_OFFSET'"
  printf '\033[1minstall-nightly — CHECK · %s\033[0m\n' "$HOST"
  "${SSH_BASE[@]}" "$HOST" "$envs bash -s" <<'REMOTE'
set -u
EXT=/Volumes/Ext2TB
STATE=$EXT/State/dsh-plugin-btw
LIVE=$STATE/live
REPO=$LIVE/repo
LABEL=com.ondokai.dsh-btw-nightly
PLIST=/Library/LaunchDaemons/$LABEL.plist
KEY_NAME=dsh-btw-nightly_ed25519
TAG=dsh-btw-nightly-fda
WRAPPER=$LIVE/bin/nightly.sh
LAUNCHD_DIR=$HOME/.local/state/dsh-btw-nightly
FAIL=0
hdr() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '  \033[32mOK\033[0m   %s\n' "$*"; }
act() { printf '  \033[33mACT\033[0m  %s\n' "$*"; }
warn() { printf '  \033[33mWARN\033[0m %s\n' "$*"; }
err() { printf '  \033[31mERR\033[0m  %s\n' "$*" >&2; FAIL=1; }
sha_of_file() { shasum -a 256 "$1" 2>/dev/null | awk '{print $1}'; }
node_field() { # $1 = line key (node=, fda=, …) of stdin text $2
  printf '%s\n' "$2" | sed -n "s/^$1=//p" | head -n 1
}

hdr "1. Estado e clone"
ls "$EXT" >/dev/null 2>&1 && ok "$EXT acessível (TCC/FDA)" || err "sem acesso a $EXT na sessão SSH (interruptor do Remote Login?)"
[ -d "$LIVE" ] && ok "$LIVE" || err "$LIVE ausente (rode --apply)"
[ -e "$REPO/.git" ] && ok "clone dedicado $REPO" || err "clone dedicado ausente $REPO"
if [ -f "$LIVE/ref" ]; then
  R=$(cat "$LIVE/ref")
  if [ "$R" = "main" ]; then ok "ref instalada: main"; else warn "ref instalada: $R (≠ main — validação pré-merge provisória; reaplique --apply sem --ref após o merge)"; fi
else
  err "arquivo $LIVE/ref ausente"
  R=${REF:-main}
fi
if [ -e "$REPO/.git" ]; then
  if git -C "$REPO" ls-remote --heads origin "$R" 2>/dev/null | grep -q .; then
    ok "origin/$R existe no remoto"
    HEAD_SHA=$(git -C "$REPO" rev-parse HEAD 2>/dev/null || printf 'none')
    ORIGIN_SHA=$(git -C "$REPO" ls-remote --heads origin "$R" 2>/dev/null | awk '{print $1}')
    if [ "$HEAD_SHA" = "$ORIGIN_SHA" ]; then
      ok "HEAD == origin/$R ($HEAD_SHA)"
    else
      warn "HEAD ($HEAD_SHA) ≠ origin/$R ($ORIGIN_SHA) — a próxima execução atualiza o clone"
    fi
  else
    err "origin/$R não existe no remoto (branch apagada? rode --apply --ref main)"
  fi
fi

hdr "2. Wrapper e chave dedicada"
if [ -f "$WRAPPER" ]; then
  if [ "$(sha_of_file "$WRAPPER")" = "${WRAPPER_SHA:?}" ]; then ok "wrapper sha256 == repo ($WRAPPER_SHA)"; else err "wrapper difere do repo — rode --apply"; fi
else
  err "wrapper ausente: $WRAPPER"
fi
if [ -f "$HOME/.ssh/$KEY_NAME" ]; then
  MODE_BITS=$(stat -f '%Lp' "$HOME/.ssh/$KEY_NAME" 2>/dev/null)
  [ "$MODE_BITS" = "600" ] && ok "chave dedicada 0600" || err "chave com modo $MODE_BITS (esperado 600)"
else
  err "chave dedicada ausente: $HOME/.ssh/$KEY_NAME"
fi
AUTH=$HOME/.ssh/authorized_keys
LINE=$(grep "$TAG" "$AUTH" 2>/dev/null | head -n 1)
if [ -z "$LINE" ]; then
  err "linha $TAG ausente em authorized_keys"
else
  case "$LINE" in *restrict*) ok "linha $TAG tem 'restrict'" ;; *) err "linha $TAG sem 'restrict'" ;; esac
  case "$LINE" in *'from="127.0.0.1,::1"'*) ok 'linha restrita a from="127.0.0.1,::1"' ;; *) err 'linha sem from="127.0.0.1,::1"' ;; esac
  case "$LINE" in *"command=\"/bin/bash $WRAPPER\""*) ok "forced command aponta para $WRAPPER" ;; *) err "forced command não aponta para $WRAPPER" ;; esac
fi

hdr "3. Plist (byte-idêntico ao renderizado, root:wheel 644, sem KeepAlive)"
if [ ! -f "$PLIST" ]; then
  err "plist ausente: $PLIST (não instalado)"
else
  WANT_SHA=$(printf '%s' "${EXPECTED_PLIST_B64:?}" | base64 --decode | shasum -a 256 | awk '{print $1}')
  HAVE_SHA=$(sudo shasum -a 256 "$PLIST" 2>/dev/null | awk '{print $1}')
  [ -n "$HAVE_SHA" ] && [ "$HAVE_SHA" = "$WANT_SHA" ] && ok "sha256 do plist == renderizado ($WANT_SHA)" || err "plist difere do renderizado (parâmetros/arquivo mudaram — rode --apply)"
  plutil -lint "$PLIST" >/dev/null 2>&1 && ok "plutil -lint OK" || err "plutil -lint falhou"
  OWN=$(stat -f '%Su:%Sg %Lp' "$PLIST" 2>/dev/null)
  [ "$OWN" = "root:wheel 644" ] && ok "root:wheel 644" || err "dono/modo inesperados: $OWN"
  if plutil -extract KeepAlive raw -o - "$PLIST" >/dev/null 2>&1; then err "plist tem KeepAlive (proibido)"; else ok "sem KeepAlive"; fi
  RAL=$(plutil -extract RunAtLoad raw -o - "$PLIST" 2>/dev/null)
  [ "$RAL" = "false" ] && ok "RunAtLoad=false" || err "RunAtLoad=$RAL (esperado false)"
  H=$(plutil -extract StartCalendarInterval.Hour raw -o - "$PLIST" 2>/dev/null)
  M=$(plutil -extract StartCalendarInterval.Minute raw -o - "$PLIST" 2>/dev/null)
  if [ -n "$H" ] && [ -n "$M" ]; then
    UTC_MIN=$(( (H * 60 + M - ${OFFSET:?} + 1440) % 1440 ))
    if [ "$UTC_MIN" -ge 240 ] && [ "$UTC_MIN" -le 360 ]; then
      ok "StartCalendarInterval $(printf '%02d:%02d' "$H" "$M") local = $(printf '%02d:%02d' $((UTC_MIN / 60)) $((UTC_MIN % 60))) UTC (04:00–06:00)"
    else
      err "hora local $(printf '%02d:%02d' "$H" "$M") = $(printf '%02d:%02d' $((UTC_MIN / 60)) $((UTC_MIN % 60))) UTC fora de 04:00–06:00 (fuso/horário de verão? rode --apply)"
    fi
  else
    err "StartCalendarInterval.Hour/Minute ausente"
  fi
fi

hdr "4. launchd"
if [ -f "$LIVE/disabled" ]; then
  warn "serviço PAUSADO intencionalmente (--disable): sem agendamento ativo; ative com --enable"
  LOADED=0
else
  LOADED=1
fi
if [ "$LOADED" = 1 ]; then
  if sudo launchctl print "system/$LABEL" >/dev/null 2>&1; then
    STATE=$(sudo launchctl print "system/$LABEL" 2>/dev/null | awk -F'= ' '/^\tstate =/{print $2; exit}')
    LASTEXIT=$(sudo launchctl print "system/$LABEL" 2>/dev/null | sed -n 's/.*last exit code = //p' | head -n 1)
    case "$STATE" in
      "not running") ok "state = not running" ;;
      running) warn "state = running (execução em curso)" ;;
      *) err "state = ${STATE:-desconhecido}" ;;
    esac
    case "$LASTEXIT" in
      0) ok "last exit code = 0" ;;
      '' | '(never exited)') warn "last exit code = (never exited) — o job ainda não rodou" ;;
      *) err "last exit code = $LASTEXIT" ;;
    esac
  else
    err "job não carregado (sudo launchctl print system/$LABEL) — rode --apply"
  fi
fi

hdr "5. Caminho SSH-local com as MESMAS opções do plist"
if [ -f "$HOME/.ssh/$KEY_NAME" ]; then
  OUT=$(ssh -F /dev/null -i "$HOME/.ssh/$KEY_NAME" \
    -o IdentitiesOnly=yes -o BatchMode=yes -o PreferredAuthentications=publickey \
    -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 -T "$(id -un)@127.0.0.1" status </dev/null 2>/dev/null)
  SRC=$?
  if [ "$SRC" -eq 0 ]; then
    ok "status via SSH-local rc=0"
    printf '%s\n' "$OUT" | sed 's/^/      /'
    [ "$(node_field node "$OUT")" != missing ] && ok "node=$(node_field node "$OUT")" || err "node=missing no wrapper"
    [ "$(node_field key "$OUT")" = set ] && ok "key=set (presença; valor nunca lido)" || err "key=missing — exporte a chave em ~/.zshenv"
    [ "$(node_field fda "$OUT")" = ok ] && ok "fda=ok DENTRO da sessão SSH" || err "fda ≠ ok (interruptor Remote Login → FDA desligado? correção manual)"
    [ "$(node_field git "$OUT")" = ok ] && ok "git=ok (clone privado autenticado)" || err "git=denied (NÃO crie credenciais: use o procedimento da skill macmini com o titular)"
    case "$(node_field dsh "$OUT")" in
      built) ok "dsh=built" ;;
      stale) warn "dsh=stale (checkout do DSH mais novo que o build; reconstrua no Mac se quiser)" ;;
      *) err "dsh=missing ($(node_field dsh "$OUT"))" ;;
    esac
  else
    err "SSH-local status falhou (rc=$SRC) — forced command/chave: rode --apply"
  fi
else
  err "sem chave dedicada: caminho SSH-local não testável"
fi

hdr "6. Última execução (< 26 h)"
if [ -f "$LIVE/history.jsonl" ] && [ -s "$LIVE/history.jsonl" ]; then
  LAST=$(tail -n 1 "$LIVE/history.jsonl")
  read -r LAST_TS LAST_RESULT LAST_EXIT AGE_H < <(printf '%s\n' "$LAST" | node -e '
    let data=""
    process.stdin.on("data", c => { data += c })
    process.stdin.on("end", () => {
      try {
        const j = JSON.parse(data.trim())
        const ts = Date.parse(j.ts.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, "$1-$2-$3T$4:$5:$6Z"))
        const age = Number.isFinite(ts) ? Math.floor((Date.now() - ts) / 3600000) : -1
        console.log(j.ts, j.result, j.exit, age)
      } catch { console.log("unknown unknown unknown -1") }
    })
  ' 2>/dev/null)
  if [ "${AGE_H:-1}" -ge 0 ] && [ "${AGE_H:-999}" -le 26 ]; then
    ok "última execução há ${AGE_H}h: ts=${LAST_TS:-unknown} result=${LAST_RESULT:-unknown} exit=${LAST_EXIT:-unknown}"
    case "${LAST_RESULT:-unknown}" in
      pass) ok "result=pass" ;;
      inconclusive) warn "result=inconclusive (exit ${LAST_EXIT:-?}): provedor; não é regressão" ;;
      *) err "result=$LAST_RESULT (exit $LAST_EXIT): leia o relatório e o alerta local" ;;
    esac
  else
    if [ -f "$LIVE/disabled" ]; then
      warn "serviço pausado: última execução há ${AGE_H}h (> 26 h) — sem agendamento ativo"
    else
      err "última execução há ${AGE_H}h (> 26 h) — o agendamento está ativo? rode --run-now"
    fi
  fi
else
  if [ -f "$LIVE/disabled" ]; then
    warn "serviço pausado e nenhuma execução ainda (rode --enable e --run-now)"
  else
    err "nenhuma execução ainda: rode --run-now (a seção 6 só passa depois da 1ª)"
  fi
fi

hdr "Resumo"
if [ "$FAIL" = 0 ]; then ok "6 seções sem ERR (WARN/ACT aceitáveis)"; else err "há itens ERR acima"; fi
exit "$FAIL"
REMOTE
  return $?
}

# ===========================================================================
#  run-now
# ===========================================================================
do_run_now() {
  do_probe
  if [ "$NOW_DRY" = 1 ]; then
    hdr "run-now --dry (custo zero; prova o caminho SSH-local + FDA)"
    local out rc
    out=$("${SSH_BASE[@]}" "$HOST" "ssh -F /dev/null -i '$PROBE_HOME/.ssh/$KEY_NAME' -o IdentitiesOnly=yes -o BatchMode=yes -o PreferredAuthentications=publickey -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 -T '$PROBE_USER@127.0.0.1' dry </dev/null" 2>&1)
    rc=$?
    printf '%s\n' "$out"
    printf 'rc=%s\n' "$rc"
    return "$rc"
  fi
  [ "$PROBE_SUDO" = ok ] || die "sudo -n não funciona no Mac" "o --run-now real usa launchctl kickstart" 3
  [ "$PROBE_PLIST" = present ] || die "plist não instalado" "rode scripts/live/install-nightly.sh --apply antes (HITL nº 1)" 3
  if [ "$( "${SSH_BASE[@]}" "$HOST" "sudo launchctl print system/$LABEL >/dev/null 2>&1 && printf loaded || printf unloaded" 2>/dev/null)" = unloaded ]; then
    die "o job não está carregado (serviço pausado?)" "rode --enable (e confirme o HITL nº 2 de gasto) antes de --run-now" 3
  fi
  local before="" now="" waited=0
  before=$("${SSH_BASE[@]}" "$HOST" "ls -1t $LIVE/reports 2>/dev/null | head -n 1" 2>/dev/null || true)
  if ! "${SSH_BASE[@]}" "$HOST" "sudo launchctl kickstart system/$LABEL" 2>/dev/null; then
    die "launchctl kickstart falhou" "verifique sudo launchctl print system/$LABEL" 3
  fi
  hdr "run-now (execução real; teto US$ 0,30) — aguardando o relatório"
  while [ "$waited" -lt 900 ]; do
    sleep 5
    waited=$((waited + 5))
    now=$("${SSH_BASE[@]}" "$HOST" "ls -1t $LIVE/reports 2>/dev/null | head -n 1" 2>/dev/null || true)
    if [ -n "$now" ] && [ "$now" != "$before" ]; then
      break
    fi
  done
  if [ -z "$now" ] || [ "$now" = "$before" ]; then
    die "nenhum relatório novo em 900 s" "verifique sudo launchctl print system/$LABEL e $LIVE/logs" 1
  fi
  local ts prefix out
  ts=${now%.json}
  prefix=''
  case "$ts" in
    dry-*) prefix=dry-; ts=${ts#dry-} ;;
  esac
  out=$("${SSH_BASE[@]}" "$HOST" "cat $LIVE/logs/$prefix$ts.out 2>/dev/null" 2>/dev/null || true)
  hdr "resultado"
  printf '%s\n' "$out" | grep -E '^LIVE_RESULT ' | tail -n 1 || true
  printf 'report=%s/%s\n' "$LIVE/reports" "$now"
  printf 'cost guard: teto US$ 0,30 (exit 4 = aborted-cost)\n'
  "${SSH_BASE[@]}" "$HOST" "sudo launchctl print system/$LABEL 2>/dev/null | grep -E 'state =|last exit code'" 2>/dev/null | sed 's/^/  /'
  return 0
}

# ===========================================================================
#  status
# ===========================================================================
do_status() {
  do_probe
  local envs
  envs="REPO='$REPO' LIVE='$LIVE'"
  "${SSH_BASE[@]}" "$HOST" "$envs bash -s" <<'REMOTE'
set -u
LIVE=${LIVE:?}
REPO=${REPO:?}
ref=$(cat "$LIVE/ref" 2>/dev/null || printf 'main')
alerts7d=$(find "$LIVE/alerts" -name 'FAILED-*.txt' -mtime -7 2>/dev/null | wc -l | tr -d ' ')
printf 'ref=%s\n' "$ref"
printf 'alerts7d=%s\n' "${alerts7d:-0}"
if [ -f "$LIVE/history.jsonl" ] && [ -s "$LIVE/history.jsonl" ]; then
  printf '%s\n' '--- últimas 7 execuções (history.jsonl)'
  tail -n 7 "$LIVE/history.jsonl"
  printf '%s\n' '--- K2 (mediana das últimas 10 execuções reais)'
  node -e '
    const fs = require("node:fs")
    const lines = fs.readFileSync(process.argv[1], "utf8").trim().split("\n").filter(Boolean)
    const rows = lines.map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
    const reals = rows.filter(r => r.mode === "real" && typeof r.k2Median === "number").slice(-10)
    if (reals.length === 0) { console.log("k2_median=na (nenhuma execução real com K2 medido)"); process.exit(0) }
    const values = reals.map(r => r.k2Median).sort((a, b) => a - b)
    const mid = Math.floor(values.length / 2)
    const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2
    console.log("k2_median=" + median.toFixed(3) + " (n=" + reals.length + (reals.length < 10 ? " < 10 — amostra insuficiente, K2 é estatístico" : "") + ")")
    if (reals.length >= 10 && median < 0.9) console.log("aviso: mediana do K2 abaixo de 0,90 (K2_MIN) — registre, não é falha do job")
  ' "$LIVE/history.jsonl"
else
  printf '%s\n' '--- nenhuma execução registrada ainda'
  printf 'k2_median=na\n'
fi
REMOTE
  return $?
}

# ===========================================================================
#  enable / disable / uninstall
# ===========================================================================
do_enable() {
  do_probe
  [ "$PROBE_SUDO" = ok ] || die "sudo -n não funciona no Mac" "o serviço precisa de sudo" 3
  [ "$PROBE_PLIST" = present ] || die "plist não instalado" "rode --apply antes (HITL nº 1)" 3
  hdr "Habilitar o agendamento noturno $LABEL"
  "${SSH_BASE[@]}" "$HOST" "bash -s" <<'REMOTE'
set -u
LIVE=/Volumes/Ext2TB/State/dsh-plugin-btw/live
LABEL=com.ondokai.dsh-btw-nightly
PLIST=/Library/LaunchDaemons/$LABEL.plist
hdr() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '  \033[32mOK\033[0m   %s\n' "$*"; }
act() { printf '  \033[33mACT\033[0m  %s\n' "$*"; }
err() { printf '  \033[31mERR\033[0m  %s\n' "$*" >&2; }
rm -f "$LIVE/disabled" 2>/dev/null || true
sudo launchctl enable "system/$LABEL" && ok "launchctl enable" || err "launchctl enable falhou"
if sudo launchctl print "system/$LABEL" >/dev/null 2>&1; then
  ok "job já carregado"
else
  sudo launchctl bootstrap system "$PLIST" 2>/dev/null && act "bootstrap system (agendamento ativo)" || err "bootstrap falhou"
fi
H=$(plutil -extract StartCalendarInterval.Hour raw -o - "$PLIST" 2>/dev/null)
M=$(plutil -extract StartCalendarInterval.Minute raw -o - "$PLIST" 2>/dev/null)
printf '  agendamento: %02d:%02d local (StartCalendarInterval)\n' "${H:-?}" "${M:-?}"
printf '  ATENÇÃO: a partir de agora cada execução GASTA (teto US$ 0,30). HITL nº 2 do titular.\n'
REMOTE
  return $?
}

do_disable() {
  do_probe
  [ "$PROBE_SUDO" = ok ] || die "sudo -n não funciona no Mac" "o serviço precisa de sudo" 3
  hdr "Pausar o agendamento noturno $LABEL"
  "${SSH_BASE[@]}" "$HOST" "bash -s" <<'REMOTE'
set -u
LIVE=/Volumes/Ext2TB/State/dsh-plugin-btw/live
LABEL=com.ondokai.dsh-btw-nightly
hdr() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '  \033[32mOK\033[0m   %s\n' "$*"; }
act() { printf '  \033[33mACT\033[0m  %s\n' "$*"; }
err() { printf '  \033[31mERR\033[0m  %s\n' "$*" >&2; exit 1; }
if [ -d "$LIVE/lock" ]; then
  now=$(date +%s); mtime=$(stat -f %m "$LIVE/lock" 2>/dev/null || printf '0')
  age=$(( (now - mtime) / 60 ))
  if [ "$age" -lt 180 ]; then
    err "execução noturna em curso (lock de ${age} min) — derrubar o cliente SSH NÃO para o wrapper"
    printf '  Solução: aguarde o fim (≤ 30 min) e repita --disable\n'
    exit 1
  fi
fi
sudo launchctl bootout "system/$LABEL" >/dev/null 2>&1 || true
sudo launchctl disable "system/$LABEL" >/dev/null 2>&1 || true
mkdir -p "$LIVE"; printf 'paused %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$LIVE/disabled"
ok "job descarregado e desabilitado; marcador $LIVE/disabled gravado"
printf '\n  O agendamento NÃO gasta enquanto estiver pausado. Para ATIVAR de novo:\n'
printf '    scripts/live/install-nightly.sh --enable   (HITL nº 2 do titular: gasto recorrente)\n'
printf '  Depois: --check (6 seções) e --status.\n'
REMOTE
  return $?
}

do_uninstall() {
  do_probe
  [ "$PROBE_SUDO" = ok ] || die "sudo -n não funciona no Mac" "o serviço precisa de sudo" 3
  hdr "Rollback do serviço $LABEL"
  local envs
  envs="PURGE='$PURGE' TS='$(date -u +%Y%m%d-%H%M%S)'"
  "${SSH_BASE[@]}" "$HOST" "$envs bash -s" <<'REMOTE'
set -u
EXT=/Volumes/Ext2TB
LIVE=$EXT/State/dsh-plugin-btw/live
LABEL=com.ondokai.dsh-btw-nightly
PLIST=/Library/LaunchDaemons/$LABEL.plist
KEY_NAME=dsh-btw-nightly_ed25519
TAG=dsh-btw-nightly-fda
WRAPPER=$LIVE/bin/nightly.sh
hdr() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '  \033[32mOK\033[0m   %s\n' "$*"; }
act() { printf '  \033[33mACT\033[0m  %s\n' "$*"; }
warn() { printf '  \033[33mWARN\033[0m %s\n' "$*"; }
err() { printf '  \033[31mERR\033[0m  %s\n' "$*" >&2; }
if [ -d "$LIVE/lock" ]; then
  now=$(date +%s); mtime=$(stat -f %m "$LIVE/lock" 2>/dev/null || printf '0')
  age=$(( (now - mtime) / 60 ))
  if [ "$age" -lt 180 ]; then
    err "execução noturna em curso (lock de ${age} min) — recuso remover o serviço"
    printf '  Solução: aguarde o fim (≤ 30 min) e repita --uninstall\n'
    exit 1
  fi
fi
sudo launchctl bootout "system/$LABEL" >/dev/null 2>&1 && act "job descarregado" || ok "job não estava carregado"
sudo launchctl disable "system/$LABEL" >/dev/null 2>&1 || true
if [ -f "$PLIST" ]; then sudo rm -f "$PLIST" && act "plist removido"; else ok "plist já ausente"; fi
AUTH=$HOME/.ssh/authorized_keys
if [ -f "$AUTH" ] && grep -q "$TAG" "$AUTH" 2>/dev/null; then
  cp -p "$AUTH" "$AUTH.bak-${TS:?}"
  grep -v "$TAG" "$AUTH" >"$AUTH.tmp.$$" && mv -f "$AUTH.tmp.$$" "$AUTH" && chmod 600 "$AUTH"
  act "linha $TAG removida do authorized_keys (backup .bak-$TS)"
else
  ok "authorized_keys sem a linha $TAG"
fi
rm -f "$LIVE/disabled" 2>/dev/null || true
if [ "${PURGE:-0}" = 1 ]; then
  rm -f "$HOME/.ssh/$KEY_NAME" "$HOME/.ssh/$KEY_NAME.pub" && act "chave dedicada removida"
  rm -f "$WRAPPER" && act "wrapper removido"
  warn "--purge NÃO apaga relatórios, histórico nem o clone dedicado (decisão consciente)"
else
  warn "chave e wrapper preservados (use --purge para removê-los); relatórios/histórico/clone preservados"
fi
printf '\n  rollback concluído: o Mac não tem mais o LaunchDaemon %s.\n' "$LABEL"
REMOTE
  return $?
}

# ===========================================================================
#  dispatch
# ===========================================================================
case "$ACTION" in
  plan) show_plan ;;
  apply) do_apply ;;
  check) do_check ;;
  run-now) do_run_now ;;
  status) do_status ;;
  enable) do_enable ;;
  disable) do_disable ;;
  uninstall) do_uninstall ;;
  *) die "ação desconhecida: $ACTION" "veja --help" 2 ;;
esac
