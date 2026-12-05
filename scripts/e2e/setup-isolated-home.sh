#!/usr/bin/env bash
# scripts/e2e/setup-isolated-home.sh — prepara o DSH_HOME descartável do E2E.
#
#   E2E_ROOT=<root> scripts/e2e/setup-isolated-home.sh [--no-plugin] [--plugin DIR]
#                                                      [--force] [--selftest]
#
# Cria, sob E2E_ROOT (default: /Volumes/Ext2TB/State/dsh-plugin-btw/runs/<carimbo>-$$):
#   home/                     o DSH_HOME isolado (0700)
#   home/profiles/web         perfil web inicializado do template + plugin por `link:`
#   home/profiles/headless    idem, para a execução headless keyless
#   home/settings.yaml        só quando E2E_SETTINGS_SOURCE aponta um arquivo (cópia 0600,
#                             VERBATIM — nunca reescrita por biblioteca YAML)
#   ws/                       repo git de brinquedo (cwd do servidor e dos testes)
#   out/                      relatórios e screenshots (0700)
#   mock-requests.jsonl       log do provider falso `e2e-mock`
#
# O perfil descartável monta o modelo falso `e2e-mock` pelo próprio
# cordis.patch.yml (por isso um home preparado já funciona sem --patch):
#   - id: agent-default-model  config { provider: e2e-mock, model: e2e-mock }
#   - insert: dsh-btw-e2e-mock-llm, name: $E2E_ROOT/tools/mock-llm.mjs
#     (CÓPIA do mock FORA do repo: o `client-modules` do DSH resolve uma linha do
#     Loader que é caminho pelo `package.json` mais próximo — o mock dentro do repo
#     viraria a linha cliente `dsh-btw-sidecar` no shell; pegadinha do F0-10)
#   - id: workspace-controller config documentsDirectory: $E2E_ROOT/home/Documents
#     (o DSH criaria `~/Documents/deepseek-harness/default-workspace` no disco
#     interno do Mac na 1.ª sessão; G2/G9 e risco #11 do F0-GATE)
# No perfil web entram também os DOIS pinos de apps/web/tests/pin-browse-picker.overlay.yml
# (directory-picker desativado + variantes *-browse): sem eles, no macOS o seletor de
# diretório resolve para o chooser NATIVO, que uma página Playwright não consegue acionar.
#
# Opções:
#   --no-plugin        não instala o pacote do repo (a F0-07/F0-10 instalam o próprio)
#   --plugin DIR       instala OUTRO pacote por `link:` (default: a raiz deste repo)
#   --force            apaga SÓ $DSH_HOME e refaz (pid/porta/logs do DEV_ROOT ficam)
#   --selftest         depois de tudo, imprime PASS|FAIL e sai 1 se algo falhar:
#                      (1) --dump-config de web e headless mostra dsh-btw-sidecar e e2e-mock;
#                      (2) execução headless keyless devolve PARENT-OK e o log do mock tem
#                          um pedido com purpose:null.
#   E2E_LLM=real       não instala o model falso (vale o default do DSH: deepseek-official).
#   E2E_SETTINGS_SOURCE=<arquivo>  copia o settings.yaml verbatim e com modo 0600.
#
# Idempotente: um home já preparado (profiles/web/package.json e
# profiles/headless/package.json existem) sem --force é no-op e imprime
# "setup-isolated-home: já preparado em <root>"; com --selftest, roda o teste mesmo assim.
# Um DSH_HOME por servidor: execuções simultâneas usam E2E_ROOT diferentes.
#
# Bash 3.2 (macOS): sem declare -A, mapfile, ${v,,} nem &>>.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
# shellcheck source=scripts/e2e/common.sh
. "$here/common.sh"

usage() {
  sed -n '2,47p' "$0"
}

NO_PLUGIN=0
FORCE=0
SELFTEST=0
PLUGIN_DIR="$repo"
while (($#)); do
  case "$1" in
    --no-plugin) NO_PLUGIN=1; shift ;;
    --plugin)
      (($# >= 2)) || { printf 'Erro: --plugin exige um diretório — Solução: --plugin <dir>\n' >&2; exit 2; }
      PLUGIN_DIR=$2
      shift 2
      ;;
    --force) FORCE=1; shift ;;
    --selftest) SELFTEST=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *)
      printf 'Erro: argumento desconhecido: %s — Solução: use --no-plugin, --plugin DIR, --force ou --selftest\n' "$1" >&2
      exit 2
      ;;
  esac
done

e2e_defaults
e2e_check_paths
: "${E2E_LLM:=mock}"

bin="$DSH_CHECKOUT/apps/cli/lib/bin.js"
# O mock é COPIADO para fora do repo (F0-10): um caminho dentro do repo faz o
# `client-modules` do DSH resolver a linha pelo package.json do plugin e o shell
# ganha uma linha cliente `dsh-btw-sidecar` indevida.
mock_src="$repo/scripts/e2e/mock-llm.mjs"
mock="$E2E_ROOT/tools/mock-llm.mjs"

# --- helpers (definidos antes de qualquer uso) ------------------------------

# YAML com aspas simples: um ' interno é dobrado ('').
yaml_q() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/''/g")"
}

# Copia o mock para `$E2E_ROOT/tools/` (sem package.json ancestral). Idempotente:
# reescreve a cópia a cada preparo para refletir o mock do repo.
install_mock_copy() {
  [ "$E2E_LLM" = real ] && return 0
  [ -f "$mock_src" ] ||
    e2e_die "mock-llm.mjs ausente: $mock_src" "o script deve existir no repo (scripts/e2e/mock-llm.mjs)"
  mkdir -p "$E2E_ROOT/tools" ||
    e2e_die "não foi possível criar $E2E_ROOT/tools" "verifique o HD externo e as permissões de $E2E_ROOT"
  cp "$mock_src" "$mock" ||
    e2e_die "não foi possível copiar o mock para $mock" "verifique as permissões de $E2E_ROOT"
}

write_profile_patch() {
  local p=$1 file="$DSH_HOME/profiles/$1/cordis.patch.yml"
  {
    printf '%s\n' '# dsh-plugin-btw e2e: home descartável; modelo falso e pinos do seletor.'
    printf '%s\n' '- id: agent-default-model'
    printf '%s\n' '  config:'
    printf '%s\n' '    provider: e2e-mock'
    printf '%s\n' '    model: e2e-mock'
    printf '%s\n' '- insert:'
    printf '%s\n' '    - id: dsh-btw-e2e-mock-llm'
    printf '      name: %s\n' "$(yaml_q "$mock")"
    if [ "$p" = web ]; then
      # O workspace padrão do primeiro uso nasce no HD externo, nunca em
      # ~/Documents (G2/G9; risco #11 do F0-GATE). Só o perfil web compõe o
      # `workspace-controller` — no headless o patch desse id não existiria.
      printf '%s\n' '- id: workspace-controller'
      printf '%s\n' '  config:'
      printf '    documentsDirectory: %s\n' "$(yaml_q "$DSH_HOME/Documents")"

      # Mesmo pino de apps/web/tests/pin-browse-picker.overlay.yml no checkout:
      # o chooser NATIVO do macOS (darwin + loopback) não é acionável por Playwright.
      printf '%s\n' '- id: directory-picker'
      printf '%s\n' '  disabled: true'
      printf '%s\n' '- insert:'
      printf '%s\n' '    - id: directory-picker-browse'
      printf '%s\n' "      name: '@deepseek-ai/dsh-host-directory-picker-browse'"
      printf '%s\n' '    - id: ui-directory-picker-browse'
      printf '%s\n' "      name: '@deepseek-ai/dsh-client-ui-directory-picker-browse'"
    fi
  } >"$file" ||
    e2e_die "não foi possível escrever o overlay do perfil: $file" "verifique as permissões de $DSH_HOME"
}

dump_profile() {
  DSH_HOME="$DSH_HOME" node "$bin" --profile "$1" --dump-config
}

check_dump() {
  local p=$1 dump=$2
  if ((!NO_PLUGIN)); then
    case "$dump" in
      *dsh-btw-sidecar*) ;;
      *) e2e_die "o --dump-config do perfil '$p' não mostra dsh-btw-sidecar" "confira o plugin add link:$PLUGIN_DIR e o cordis.patch.yml do pacote" ;;
    esac
  fi
  if [ "$E2E_LLM" != real ]; then
    case "$dump" in
      *e2e-mock*) ;;
      *) e2e_die "o --dump-config do perfil '$p' não mostra o provider e2e-mock" "confira o overlay escrito em \$DSH_HOME/profiles/$p/cordis.patch.yml" ;;
    esac
  fi
}

selftest() {
  local failures=0 p dump jsonl errlog rc
  # As duas funções abaixo leem/escrevem `failures` por escopo dinâmico do bash.
  st_pass() { printf 'PASS %s\n' "$1"; }
  st_fail() {
    printf 'FAIL %s\n' "$1"
    failures=$((failures + 1))
  }

  # (1) os dois --dump-config do item (g)
  for p in web headless; do
    if dump=$(dump_profile "$p" 2>/dev/null); then
      if ((!NO_PLUGIN)); then
        case "$dump" in
          *dsh-btw-sidecar*) st_pass "dump-config $p: dsh-btw-sidecar" ;;
          *) st_fail "dump-config $p: dsh-btw-sidecar" ;;
        esac
      fi
      if [ "$E2E_LLM" != real ]; then
        case "$dump" in
          *e2e-mock*) st_pass "dump-config $p: provider e2e-mock" ;;
          *) st_fail "dump-config $p: provider e2e-mock" ;;
        esac
      fi
    else
      st_fail "dump-config $p: comando falhou"
    fi
  done

  # (2) execução headless keyless de verdade, com o ambiente do SERVIDOR
  jsonl="$E2E_ROOT/selftest-headless.jsonl"
  errlog="$E2E_ROOT/selftest-headless.err"
  : >"$E2E_MOCK_LOG"
  e2e_server_env
  set +e
  if [ "${#E2E_SERVER_ENV[@]}" -gt 0 ]; then
    (
      cd "$E2E_WS" || exit 3
      env -i "${E2E_SERVER_ENV[@]}" node "$bin" --profile headless --json 'E2E hello'
    ) >"$jsonl" 2>"$errlog"
  else
    (
      cd "$E2E_WS" || exit 3
      env -i node "$bin" --profile headless --json 'E2E hello'
    ) >"$jsonl" 2>"$errlog"
  fi
  rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then
    st_pass 'headless keyless: exit 0'
  else
    printf -- '--- stderr (redigido) ---\n' >&2
    tail -n 20 "$errlog" 2>/dev/null | e2e_redact >&2
    st_fail "headless keyless: exit $rc"
  fi
  if node -e '
const fs = require("node:fs")
const lines = fs.readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean)
let ok = false
for (const line of lines) {
  try {
    const event = JSON.parse(line)
    if (event && event.type === "final" && typeof event.text === "string" && event.text.includes("PARENT-OK")) ok = true
  } catch {}
}
process.exit(ok ? 0 : 1)
' "$jsonl"; then
    st_pass 'headless keyless: evento final com PARENT-OK'
  else
    st_fail 'headless keyless: evento final com PARENT-OK'
  fi
  if node -e '
const fs = require("node:fs")
let requests = 0
let withPurpose = 0
for (const line of fs.readFileSync(process.argv[1], "utf8").split("\n")) {
  if (!line) continue
  try {
    const event = JSON.parse(line)
    if (event && event.event === "request") {
      requests += 1
      if (event.purpose === null) withPurpose += 1
    }
  } catch {}
}
process.exit(requests >= 1 && withPurpose >= 1 ? 0 : 1)
' "$E2E_MOCK_LOG"; then
    st_pass 'log do mock: pedido com purpose:null'
  else
    st_fail 'log do mock: pedido com purpose:null'
  fi

  if [ "$failures" -gt 0 ]; then
    printf 'setup-isolated-home: selftest FALHOU (%s)\n' "$failures" >&2
    exit 1
  fi
  printf 'setup-isolated-home: selftest OK\n'
}

# --- idempotência ------------------------------------------------------------
if [ -f "$DSH_HOME/profiles/web/package.json" ] && [ -f "$DSH_HOME/profiles/headless/package.json" ]; then
  if ((!FORCE)); then
    # Home reaproveitado de uma execução anterior: garante a cópia ATUAL do mock
    # fora do repo e regrava os overlays se eles ainda apontarem para o repo (ou
    # não tiverem o `documentsDirectory`) — rodar de novo é seguro (G9).
    install_mock_copy
    if [ "$E2E_LLM" != real ]; then
      overlays_current=1
      for p in web headless; do
        f="$DSH_HOME/profiles/$p/cordis.patch.yml"
        if [ ! -f "$f" ] || ! grep -qF -- "$mock" "$f"; then
          overlays_current=0
        fi
        if [ "$p" = web ] && ! grep -q 'documentsDirectory' "$f"; then
          overlays_current=0
        fi
      done
      if [ "$overlays_current" = 0 ]; then
        write_profile_patch web
        write_profile_patch headless
        printf 'setup-isolated-home: overlays atualizados (mock fora do repo + documentsDirectory)\n'
      fi
    fi
    printf 'setup-isolated-home: já preparado em %s\n' "$E2E_ROOT"
    if ((SELFTEST)); then
      selftest
    fi
    exit 0
  fi
  case "$DSH_HOME" in
    "$E2E_ROOT"/home) rm -rf "${DSH_HOME:?}" ;;
    *) e2e_die "recusa apagar DSH_HOME fora de \$E2E_ROOT/home: $DSH_HOME" "reporte o caminho; nada foi apagado" ;;
  esac
fi

# --- (d) validação do pacote do plugin --------------------------------------
if ((!NO_PLUGIN)); then
  [ -f "$PLUGIN_DIR/package.json" ] ||
    e2e_die "pacote do plugin sem package.json: $PLUGIN_DIR" "use --no-plugin ou --plugin <dir>"
fi

# --- (b) diretórios ----------------------------------------------------------
mkdir -p "$DSH_HOME" "$E2E_WS" "$OUT_DIR" ||
  e2e_die "não foi possível criar a árvore do E2E em $E2E_ROOT" "verifique o HD externo e as permissões"
chmod 700 "$DSH_HOME" "$OUT_DIR" ||
  e2e_die "não foi possível restringir home/ e out/ para 0700" "verifique as permissões de $E2E_ROOT"

# --- (c) repo git de brinquedo ----------------------------------------------
if [ ! -d "$E2E_WS/.git" ]; then
  git -C "$E2E_WS" init -q -b main ||
    e2e_die "git init falhou em $E2E_WS" "confira o git no PATH"
  git -C "$E2E_WS" config user.email e2e@example.invalid
  git -C "$E2E_WS" config user.name 'dsh-btw e2e'
  printf '# workspace de brinquedo do e2e do dsh-plugin-btw\n' >"$E2E_WS/README.md"
  git -C "$E2E_WS" add README.md
  git -C "$E2E_WS" commit -q -m 'chore: workspace de brinquedo'
fi

# --- (d) inicializa os perfis e instala o plugin por link: --------------------
for p in web headless; do
  DSH_HOME="$DSH_HOME" node "$bin" --profile "$p" --dump-config >/dev/null ||
    e2e_die "não foi possível inicializar o perfil '$p' a partir do template" \
      "confira o DSH_CHECKOUT buildado (apps/cli/lib/bin.js --profile $p --dump-config)"
  if ((!NO_PLUGIN)); then
    out=$(DSH_HOME="$DSH_HOME" node "$bin" plugin --profile "$p" add "link:$PLUGIN_DIR" 2>&1) || {
      printf '%s\n' "$out" | e2e_redact >&2
      e2e_die "dsh plugin --profile $p add link:$PLUGIN_DIR falhou" \
        "veja a saída redigida acima (pnpm/rede?); nada do token do servidor aparece aqui"
    }
  fi
done

# --- (e) overlay do perfil: modelo falso e pinos do seletor de diretório -----
if [ "$E2E_LLM" != real ]; then
  install_mock_copy
  write_profile_patch web
  write_profile_patch headless
fi

# --- (f) settings.yaml opcional (cópia VERBATIM) ------------------------------
if [ -n "${E2E_SETTINGS_SOURCE:-}" ]; then
  [ -f "$E2E_SETTINGS_SOURCE" ] ||
    e2e_die "E2E_SETTINGS_SOURCE não existe: $E2E_SETTINGS_SOURCE" "aponte para um settings.yaml legível"
  # cp puro: reescrever YAML por biblioteca transforma `off:` em `false:` e derruba
  # todos os providers — cópia byte-a-byte é requisito, não estilo.
  cp "$E2E_SETTINGS_SOURCE" "$DSH_HOME/settings.yaml" ||
    e2e_die "não foi possível copiar E2E_SETTINGS_SOURCE para $DSH_HOME/settings.yaml" "verifique permissões"
  chmod 600 "$DSH_HOME/settings.yaml"
fi

# --- (g) o dump-config precisa mostrar o plugin e o mock ----------------------
for p in web headless; do
  dump=$(dump_profile "$p") ||
    e2e_die "não foi possível compor o perfil '$p' (--dump-config)" "veja o erro acima; confira o DSH_CHECKOUT"
  check_dump "$p" "$dump"
done

# --- (h) --selftest ----------------------------------------------------------
if ((SELFTEST)); then
  selftest
fi

printf 'setup-isolated-home: preparado em %s\n' "$E2E_ROOT"
