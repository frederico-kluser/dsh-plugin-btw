#!/usr/bin/env bash
# scripts/e2e/run-suite.sh — runner da suíte E2E de browser da F5-02.
#
#   bash scripts/e2e/run-suite.sh [--runs N] [--jobs J] [--phases "a b"] [--out DIR] [--keep] [--write-doc]
#
# Executa os grupos de `scripts/e2e/suite/groups.txt` (12 fases) e produz o
# contrato que o F5-RC consome:
#
#   - por execução `run<N>`: cada grupo em `$RUNS_ROOT/run<N>/<grupo>` com
#     `E2E_ROOT` próprio (`setup-isolated-home.sh` + `with-server.sh`), `--jobs`
#     grupos em paralelo por lote; `node suite/aggregate.mjs --run` grava
#     `<RUN>/summary.json`;
#   - no fim `node suite/aggregate.mjs --final` grava `$RUNS_ROOT/suite-report.json`
#     (com `byRequirement`, `flakes`, `tokenLeaks`, `screenshots`, …) e imprime a
#     tabela, `SUITE_RESULT runs=<n> green=<g> phases=<p> max_run_ms=<ms>` e
#     `VERIFY pageerrors=… warnings=… r2_checks=…/… screenshots=… token_leaks=… flaky=…`;
#   - `--write-doc` regenera `docs/validation/f5-e2e.md` (`suite/render-report.mjs`).
#
# Opções:
#   --runs N      execuções completas (padrão 1; a matriz fase × check × resultado
#                 precisa ser IDÊNTICA entre elas — diferença vira `flaky`);
#   --jobs J      grupos concorrentes por lote (padrão 2; o M1 de 16 GB aguenta 2
#                 Chromium + 2 servidores; use 1 para diagnóstico);
#   --phases "…"  roda só os grupos que contêm alguma das fases (subconjunto;
#                 as fases pedidas são as únicas esperadas no agregado);
#   --out DIR     `RUNS_ROOT` (padrão `$E2E_STATE_DIR/runs/<AAAAMMDD-HHMMSS>-suite`);
#   --keep        mantém `home/`, `ws/` e `server.log` de cada grupo (o padrão
#                 remove só esses; `out/` e os relatórios NUNCA são apagados);
#   --write-doc   regenera o `docs/validation/f5-e2e.md` (sem token na saída).
#
# Env do contrato (repassado como veio): DSH_CHECKOUT, E2E_PASS_ENV, E2E_PATCH,
# E2E_LLM, E2E_PERMISSION_MODE, E2E_STATE_DIR, E2E_ALLOW_ANY_ROOT, TMPDIR.
# O `token` do servidor fica só no ambiente do filho: nunca é impresso.
#
# Bash 3.2 (macOS): sem declare -A, mapfile, ${v,,} nem &>>.
set -u

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
state=${E2E_STATE_DIR:-/Volumes/Ext2TB/State/dsh-plugin-btw}
: "${DSH_CHECKOUT:=/Volumes/Ext2TB/Projects/deepseek-harness}"

die() { printf 'Erro: %s — Solução: %s\n' "$1" "${2:?}" >&2; exit "${3:-3}"; }

usage() { sed -n '2,36p' "$0"; }

runs=1
jobs=2
keep=0
write_doc=0
phases_filter=""
out_root=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --runs | --jobs | --phases | --out)
      [ "$#" -ge 2 ] || die "$1 exige um valor" "veja --help"
      case "$1" in
        --runs) runs=$2 ;;
        --jobs) jobs=$2 ;;
        --phases) phases_filter=$2 ;;
        --out) out_root=$2 ;;
      esac
      shift 2
      ;;
    --keep) keep=1; shift ;;
    --write-doc) write_doc=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) die "argumento desconhecido: $1" "veja --help" 2 ;;
  esac
done
case "$runs" in *[!0-9]* | '' | 0) die "--runs inválido: $runs" "use um inteiro >= 1" 2 ;; esac
case "$jobs" in *[!0-9]* | '' | 0) die "--jobs inválido: $jobs" "use um inteiro >= 1" 2 ;; esac

# --- preflight ---------------------------------------------------------------
[ -f "$repo/lib/index.js" ] ||
  die "lib/index.js ausente" "rode pnpm run check:lib (gera os artefatos de build a partir de src/)"
[ -f "$repo/lib/client.cjs" ] ||
  die "lib/client.cjs ausente" "rode pnpm run check:lib (bundle do cliente é usado pelo DSH no boot)"
node -e 'process.exit(typeof require("node:zlib").zstdDecompressSync === "function" ? 0 : 1)' 2>/dev/null ||
  die "o Node do runner não tem zstd (sessões do DSH são comprimidas)" "use o Node 24 do projeto (veja .node-version)"
[ -f "$DSH_CHECKOUT/apps/cli/lib/bin.js" ] ||
  die "DSH_CHECKOUT sem apps/cli/lib/bin.js: $DSH_CHECKOUT" "exporte DSH_CHECKOUT para o checkout buildado do DSH"
[ -f "$here/suite/groups.txt" ] || die "groups.txt ausente" "o runner precisa de scripts/e2e/suite/groups.txt"

listener_3080() { lsof -nP -iTCP:3080 -sTCP:LISTEN -t 2>/dev/null | head -n 1; }
count_live_servers() { pgrep -f "[p]rofile web --no-open --port 0" 2>/dev/null | wc -l | tr -d ' '; }

pid3080_before=$(listener_3080)
b0=$(count_live_servers)

RUNS_ROOT=${out_root:-"$state/runs/$(date +%Y%m%d-%H%M%S)-suite"}
mkdir -p "$RUNS_ROOT" || die "não foi possível criar $RUNS_ROOT" "verifique o HD externo /Volumes/Ext2TB (G2) e as permissões"
RUNS_ROOT=$(cd "$RUNS_ROOT" && pwd)

corpus="$RUNS_ROOT/corpus.json"
node "$here/suite/build-corpus.mjs" >"$corpus" ||
  die "build-corpus.mjs falhou" "confira test/fixtures/security/{xss,markdown-images}.json"
chmod 600 "$corpus" 2>/dev/null || true
corpus_count=$(node -e 'const fs=require("node:fs");const a=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));process.stdout.write(String(a.length))' "$corpus") ||
  die "corpus JSON inválido" "rode node scripts/e2e/suite/build-corpus.mjs e veja o erro"

# --- grupos efetivos (groups.txt ∩ --phases) ---------------------------------
group_names=""
group_boot=""
group_phases=""
group_count=0
requested=" ${phases_filter} "
while IFS= read -r raw || [ -n "$raw" ]; do
  line=${raw%%#*}
  line=$(printf '%s' "$line" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
  [ -n "$line" ] || continue
  # shellcheck disable=SC2086
  set -- $line
  name=$1
  shift
  boot=0
  case "${1:-}" in --boot-per-phase) boot=1; shift ;; esac
  selected=""
  for phase in "$@"; do
    case "$phase" in
      *[!a-z0-9-]* | '') die "fase inválida em groups.txt: $phase" "use kebab-case" 2 ;;
    esac
    if [ -z "$phases_filter" ]; then
      selected="$selected $phase"
    else
      case "$requested" in
        *" $phase "*) selected="$selected $phase" ;;
      esac
    fi
  done
  selected=$(printf '%s' "$selected" | sed -e 's/^[[:space:]]*//')
  [ -n "$selected" ] || continue
  group_names="$group_names $name"
  group_boot="$group_boot $boot"
  group_phases="$group_phases|$selected"
  group_count=$((group_count + 1))
done <"$here/suite/groups.txt"
[ "$group_count" -gt 0 ] ||
  die "nenhuma fase de --phases \"$phases_filter\" existe em groups.txt" "use uma das fases de scripts/e2e/suite/groups.txt"
group_names=$(printf '%s' "$group_names" | sed -e 's/^[[:space:]]*//')
group_boot=$(printf '%s' "$group_boot" | sed -e 's/^[[:space:]]*//')
group_phases=$(printf '%s' "$group_phases" | sed -e 's/^|//')

# Lista de fases efetivas, na ordem dos grupos (para o relatório e o agregador).
effective_phases=""
gidx=0
for name in $group_names; do
  gphase=$(printf '%s' "$group_phases" | cut -d'|' -f$((gidx + 1)))
  effective_phases="$effective_phases $gphase"
  gidx=$((gidx + 1))
done
effective_phases=$(printf '%s' "$effective_phases" | sed -e 's/^[[:space:]]*//')

# Grupos efetivos em JSON: o agregador lê DESTE arquivo (o runner pode rodar um
# subconjunto por --phases) e a matriz/`byRequirement` reflete só o que rodou.
node -e '
const fs = require("node:fs")
const [names, boots, phases, dest] = process.argv.slice(1)
const ns = names.trim() === "" ? [] : names.trim().split(/\s+/)
const bs = boots.trim() === "" ? [] : boots.trim().split(/\s+/)
const ps = phases.trim() === "" ? [] : phases.split("|").map((group) => group.trim().split(/\s+/).filter(Boolean))
const out = ns.map((name, index) => ({ name, bootPerPhase: bs[index] === "1", phases: ps[index] ?? [] }))
fs.writeFileSync(dest, JSON.stringify(out, null, 2) + "\n")
' "$group_names" "$group_boot" "$group_phases" "$RUNS_ROOT/groups.json" ||
  die "não foi possível escrever $RUNS_ROOT/groups.json" "verifique as permissões do RUNS_ROOT"

# --- metadados do ambiente (entram no docs/validation/f5-e2e.md) -------------
commit=$(git -C "$repo" rev-parse HEAD 2>/dev/null || echo unknown)
dsh_tag=$(git -C "$DSH_CHECKOUT" describe --tags --always 2>/dev/null || echo unknown)
playwright=$(node -e 'try{process.stdout.write(require("playwright-core/package.json").version)}catch{process.stdout.write("unknown")}' 2>/dev/null || echo unknown)
E2E_COMMIT="$commit" E2E_DSH_TAG="$dsh_tag" E2E_NODE="$(node -v)" E2E_PLAYWRIGHT="$playwright" \
  E2E_RUNS="$runs" E2E_JOBS="$jobs" E2E_PHASES="$effective_phases" E2E_CORPUS="$corpus_count" \
  node -e '
const fs = require("node:fs")
const env = process.env
const out = {
  startedAt: new Date().toISOString(),
  host: require("node:os").hostname(),
  commit: env.E2E_COMMIT,
  dshTag: env.E2E_DSH_TAG,
  node: env.E2E_NODE,
  playwrightCore: env.E2E_PLAYWRIGHT,
  runs: Number(env.E2E_RUNS),
  jobs: Number(env.E2E_JOBS),
  phases: env.E2E_PHASES,
  corpusEntries: Number(env.E2E_CORPUS),
}
fs.writeFileSync(process.argv[1], JSON.stringify(out, null, 2) + "\n")
' "$RUNS_ROOT/environment.json" || die "não foi possível escrever environment.json" "verifique as permissões do RUNS_ROOT"

printf 'RUNS_ROOT: %s\n' "$RUNS_ROOT"
printf 'grupos: %s | fases: %s | corpus: %s | runs=%s jobs=%s\n' "$group_count" "$effective_phases" "$corpus_count" "$runs" "$jobs"
printf 'preflight: lib ok | zstd ok | dsh=%s | :3080 pid=%s | servidores-vivos=%s\n' "$dsh_tag" "${pid3080_before:-none}" "$b0"

# --- funções de execução -----------------------------------------------------
# scan_secrets <log> <destino>: soma os contadores SEM imprimir a linha do log.
scan_secrets() {
  [ -f "$1" ] || return 0
  node "$here/suite/scan-secrets.mjs" "$1" >>"$2" 2>/dev/null || true
}

# run_group <grupo> <bootPerPhase 0|1> <fases…>: prepara o root e roda o grupo.
# Grava o veredito em $RUN/<grupo>.rc (0/1); nunca chama exit (roda em subshell).
run_group() {
  g=$1
  boot=$2
  shift 2
  gphases="$*"
  gr="$RUN/$g"
  mkdir -p "$gr" || { printf 'Erro: não foi possível criar %s — Solução: verifique o HD externo\n' "$gr" >&2; printf '1\n' >"$RUN/$g.rc"; return 1; }
  if ! E2E_ROOT="$gr" bash "$here/setup-isolated-home.sh" >"$RUN/$g.setup.log" 2>&1; then
    printf 'Erro: setup-isolated-home falhou no grupo %s — Solução: veja %s\n' "$g" "$RUN/$g.setup.log" >&2
    printf '1\n' >"$RUN/$g.rc"
    return 1
  fi
  rm -f "$gr/out/durations.txt" 2>/dev/null || true
  pass_env="${E2E_PASS_ENV:-}"
  case " $gphases " in
    *" xss-corpus "*)
      pass_env="BTW_E2E_PAYLOADS"
      export BTW_E2E_PAYLOADS="$corpus"
      ;;
  esac
  failed=0
  if [ "$boot" = 1 ]; then
    for phase in $gphases; do
      printf '\n=== %s/%s (boot por fase) ===\n' "$g" "$phase" >>"$RUN/$g.log"
      E2E_ROOT="$gr" PHASE="$phase" PHASES_DIR=scripts/e2e/suite/phases E2E_PASS_ENV="$pass_env" \
        bash "$here/with-server.sh" bash "$here/suite/run-group.sh" "$phase" >>"$RUN/$g.log" 2>&1 || failed=$((failed + 1))
      scan_secrets "$gr/server.log" "$RUN/$g.secrets.jsonl"
    done
  else
    printf '\n=== %s: %s ===\n' "$g" "$gphases" >>"$RUN/$g.log"
    E2E_ROOT="$gr" E2E_PASS_ENV="$pass_env" \
      bash "$here/with-server.sh" bash "$here/suite/run-group.sh" $gphases >>"$RUN/$g.log" 2>&1 || failed=$((failed + 1))
    scan_secrets "$gr/server.log" "$RUN/$g.secrets.jsonl"
  fi
  if [ "$keep" = 0 ]; then
    case "$gr" in
      "$RUNS_ROOT"/*) rm -rf "${gr:?}/home" "$gr/ws" "$gr/server.log" 2>/dev/null || true ;;
    esac
  fi
  if [ "$failed" -eq 0 ]; then
    printf '0\n' >"$RUN/$g.rc"
    return 0
  fi
  printf '1\n' >"$RUN/$g.rc"
  return 1
}

# --- execuções ---------------------------------------------------------------
overall_failed=0
i=1
while [ "$i" -le "$runs" ]; do
  RUN="$RUNS_ROOT/run$i"
  mkdir -p "$RUN" || die "não foi possível criar $RUN" "verifique o HD externo"
  printf '\n########## execução %s/%s ##########\n' "$i" "$runs"
  run_started=$(date +%s)
  gidx=0
  while [ "$gidx" -lt "$group_count" ]; do
    batch_pids=""
    launched=0
    while [ "$launched" -lt "$jobs" ] && [ "$gidx" -lt "$group_count" ]; do
      g=$(printf '%s' "$group_names" | cut -d' ' -f$((gidx + 1)))
      boot=$(printf '%s' "$group_boot" | cut -d' ' -f$((gidx + 1)))
      gphase=$(printf '%s' "$group_phases" | cut -d'|' -f$((gidx + 1)))
      [ -n "$g" ] || break
      ( run_group "$g" "$boot" $gphase ) >"$RUN/$g.console.log" 2>&1 &
      batch_pids="$batch_pids $!"
      gidx=$((gidx + 1))
      launched=$((launched + 1))
    done
    for pid in $batch_pids; do
      wait "$pid" 2>/dev/null || true
    done
  done
  run_ended=$(date +%s)
  run_ms=$(((run_ended - run_started) * 1000))
  printf '{"run":"run%s","runMs":%s}\n' "$i" "$run_ms" >"$RUN/run.json"
  if node "$here/suite/aggregate.mjs" --run "$RUN" >"$RUN/aggregate.log" 2>&1; then
    :
  else
    overall_failed=1
  fi
  sed -e 's/^/  /' "$RUN/aggregate.log"
  printf 'execução %s: %ss (%s ms)\n' "$i" "$((run_ms / 1000))" "$run_ms"
  i=$((i + 1))
done

# --- agregado final, higiene e doc -------------------------------------------
final_rc=0
if ! node "$here/suite/aggregate.mjs" --final "$RUNS_ROOT" >"$RUNS_ROOT/aggregate.log" 2>&1; then
  final_rc=1
fi
cat "$RUNS_ROOT/aggregate.log"

pid3080_after=$(listener_3080)
live_after=$(count_live_servers)
excess=$((live_after - b0))
cleanup_ok=0
if [ "$excess" -eq 0 ] && [ "${pid3080_after:-}" = "${pid3080_before:-}" ]; then
  cleanup_ok=1
  printf 'CLEANUP ok pids=0\n'
else
  printf 'CLEANUP FAIL pids=%s :3080 antes=%s depois=%s\n' "$excess" "${pid3080_before:-none}" "${pid3080_after:-none}"
fi

doc_rc=0
if [ "$write_doc" = 1 ]; then
  if node "$here/suite/render-report.mjs" --runs-root "$RUNS_ROOT" --out "$repo/docs/validation/f5-e2e.md"; then
    printf 'DOC gerado: docs/validation/f5-e2e.md\n'
  else
    printf 'Erro: render-report.mjs falhou — Solução: veja a saída acima (suite-report.json existe?)\n' >&2
    doc_rc=1
  fi
fi

printf '\nartefatos: %s\n' "$RUNS_ROOT"
if [ "$overall_failed" -ne 0 ] || [ "$final_rc" -ne 0 ] || [ "$cleanup_ok" -ne 1 ] || [ "$doc_rc" -ne 0 ]; then
  exit 1
fi
exit 0
