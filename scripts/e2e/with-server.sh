#!/usr/bin/env bash
# scripts/e2e/with-server.sh — roda um comando contra um `dsh web` efêmero e ISOLADO.
#
#   scripts/e2e/with-server.sh <comando> [args…]
#   PHASE=smoke scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs
#
# Sobe o servidor para esse comando e o derruba quando ele termina, qualquer que
# seja o exit code. Nunca usa :3080, o ~/.dsh do operador nem o wrapper `dsh`; o
# servidor chama `node "$DSH_CHECKOUT/apps/cli/lib/bin.js" --profile web …`,
# com DSH_HOME isolado, `--port 0` e cwd num repo git de brinquedo.
#
# Variáveis do contrato (exportadas para o FILHO; o servidor recebe só a allowlist
# de `e2e_server_env` em common.sh):
#   DSH_URL           URL autenticada do servidor efêmero — O TOKEN VIVE AQUI:
#                     nunca imprimir, nunca gravar. Só vai para o ambiente do filho.
#   DSH_HOME          <root>/home, o home descartável (perfis web/headless + e2e-mock)
#   E2E_ROOT          root da execução (reaproveitável: F5-02/g5-restart depende disso)
#   E2E_WS            <root>/ws, repo git de brinquedo (cwd do servidor)
#   E2E_SESSIONS_DIR  <DSH_HOME>/sessions (logs de sessão que os testes leem)
#   E2E_MOCK_LOG      <root>/mock-requests.jsonl (JSONL do provider falso)
#   E2E_SERVER_LOG    <root>/server.log (0600; TEM o token: nunca cat/tail cru)
#   E2E_PORT          só a porta do servidor
#   E2E_SERVER_PID    pid do servidor (o filho pode usá-lo, ex.: ps eww)
#   DSH_CHECKOUT      checkout do DSH buildado
#   OUT_DIR           <root>/out (mkdir -p; relatórios/screenshots)
#   DSH_PERMISSION_MODE  workspace-write (salvo E2E_PERMISSION_MODE)
#   PHASE e o resto do ambiente do chamador passam COMO VIERAM (o filho é o driver
#   do teste, código nosso — só o SERVIDOR é que roda com a allowlist).
#
# Entradas opcionais:
#   E2E_ROOT=<root>            reaproveita um root já preparado (um root novo = estados limpos)
#   DSH_CHECKOUT=<checkout>    default /Volumes/Ext2TB/Projects/deepseek-harness
#   E2E_PATCH=<a.yml b.yml>    overlays YAML absolutos; cada um vira `--patch <abs>`
#                              (serve à F4-GATE e à F4-04)
#   E2E_PASS_ENV="A B"         nomes extras de ambiente que o SERVIDOR recebe
#   E2E_LLM=real               usa o modelo real (setup sem mock); chave via E2E_PASS_ENV
#   E2E_SETTINGS_SOURCE=<arq>  settings.yaml copiado verbatim no setup
#   E2E_PERMISSION_MODE=…      preset de permissão do servidor
#   E2E_ALLOW_ANY_ROOT=1       aceita E2E_ROOT fora de /Volumes/Ext2TB
#
# Exit code = exit code do filho (propagado); ao final imprime
# "[with-server] comando saiu com <rc>; root=<E2E_ROOT>" (sem URL nem token).
#
# Bash 3.2 (macOS): sem declare -A, mapfile, ${v,,} nem &>>.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
# shellcheck source=scripts/e2e/common.sh
. "$here/common.sh"

usage() {
  sed -n '2,44p' "$0"
}

if (($# == 0)); then
  usage >&2
  exit 2
fi
case "$1" in
  -h | --help) usage; exit 0 ;;
esac

e2e_defaults
e2e_check_paths

# Um home preparado é REAPROVEITADO (sessões antigas permanecem; root novo = estado
# limpo). Sem home, prepara este root antes de subir o servidor.
if [ ! -f "$DSH_HOME/profiles/web/package.json" ]; then
  "$here/setup-isolated-home.sh" ||
    e2e_die "setup-isolated-home.sh falhou para $E2E_ROOT" "veja a saída acima; o servidor não sobe sem um home preparado"
fi

mkdir -p "$OUT_DIR" ||
  e2e_die "não foi possível criar OUT_DIR=$OUT_DIR" "verifique o HD externo e as permissões"

child_started=0
child_pid=""
cleanup() {
  local rc=$?
  trap - EXIT INT TERM HUP
  if [ -n "$child_pid" ] && kill -0 "$child_pid" 2>/dev/null; then
    kill -TERM "$child_pid" 2>/dev/null || true
    wait "$child_pid" 2>/dev/null || true
  fi
  # O pid existe desde o instante em que o servidor é bifurcado; um TERM durante
  # a espera da URL (antes de e2e_start_server retornar) também precisa matá-lo.
  e2e_stop_server "${E2E_SERVER_PID:-}"
  if [ "$child_started" = 1 ]; then
    # Mensagem final sem URL: o token nunca entra em stdout/stderr.
    printf '[with-server] comando saiu com %s; root=%s\n' "$rc" "$E2E_ROOT"
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

e2e_start_server
# O filho vê o ambiente completo do chamador (é o driver); o contrato acrescenta as
# variáveis abaixo — a URL com token inclusive, que só existe no ambiente dele.
export DSH_URL="$E2E_URL" E2E_PORT E2E_SERVER_PID E2E_ROOT DSH_HOME E2E_WS E2E_SESSIONS_DIR \
  E2E_MOCK_LOG E2E_SERVER_LOG DSH_CHECKOUT OUT_DIR DSH_PERMISSION_MODE

cd "$repo" ||
  e2e_die "não foi possível entrar na raiz do repo: $repo" "rode o script pelo caminho do repositório"

# O filho roda em BACKGROUND + `wait`: com o filho em foreground, o bash 3.2 do
# macOS adia o trap de TERM até o filho terminar (um `sleep 120` seguraria o
# wrapper por 2 minutos e deixaria o servidor órfão). `wait` é interrompido pelo
# trap, que mata o filho antes de derrubar o servidor.
child_started=1
"$@" &
child_pid=$!
set +e
wait "$child_pid"
rc=$?
set -e
exit "$rc"
