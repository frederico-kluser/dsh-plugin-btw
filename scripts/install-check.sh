#!/usr/bin/env bash
# install-check.sh <cenário> <spec> [--expect-refuse] — prova de instalação em DSH_HOME descartável.
# Roda na máquina de validação (Mac mini; no Acer funciona pelo mesmo caminho graças ao
# espelho local de /Volumes/Ext2TB). Imprime linhas chave=valor e "verdict=PASS|FAIL";
# exit 0 só com PASS. Nunca usa ~/.dsh nem :3080; nunca imprime o ?token=.
#
# Cenários (F5-07/F5-RC/F5-08):
#   a) link:   bash scripts/install-check.sh a-link "link:$PWD"
#   b) tarball:bash scripts/install-check.sh b-tgz file:/caminho/pkg.tgz
#   c) git:    bash scripts/install-check.sh c-git "git+file:///repo#<sha>"   (ou github:)
#   d) recusa: bash scripts/install-check.sh d-bad-link "link:/caminho" --expect-refuse
#
# Prova, por cenário: perfil web inicializado num DSH_HOME novo, `plugin add` com a
# spec, a camada `# == dsh-btw-sidecar` no `--dump-config`, boot headless (`--port 0`)
# com HTTP vivo e 0 erros, `plugin remove` e perfil idêntico ao baseline (sem resíduo
# no package.json/patch/lockfile nem no node_modules). Em `--expect-refuse` a prova é
# a recusa: exit != 0, mensagem "incompatible with dsh", perfil intocado.
#
# O DSH executado é SEMPRE `node "$DSH_CHECKOUT/apps/cli/lib/bin.js"` com DSH_HOME
# isolado — nunca o wrapper `dsh` (que faz tee do token para ~/.dsh/logs).
set -u

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi

[ $# -ge 2 ] || { echo "Erro: faltam argumentos — Solução: bash scripts/install-check.sh <cenário> <spec> [--expect-refuse]" >&2; exit 2; }
SC="$1"; SPEC="$2"; REFUSE=0; [ "${3:-}" = "--expect-refuse" ] && REFUSE=1
D="${DSH_CHECKOUT:-/Volumes/Ext2TB/Projects/deepseek-harness}"; BIN="$D/apps/cli/lib/bin.js"
[ -f "$BIN" ] || { echo "Erro: $BIN não existe — Solução: construa o DSH (F0-01) ou exporte DSH_CHECKOUT" >&2; exit 2; }
H="/Volumes/Ext2TB/State/dsh-plugin-btw/pkg/$SC-$(date +%Y%m%d-%H%M%S)"; P="$H/home/profiles/web"; M="$P/node_modules/dsh-btw-sidecar"
mkdir -p "$H/ws" "$H/home" && ( cd "$H/ws" && git init -q ) || exit 2
dsh() { ( cd "$H/ws" && DSH_HOME="$H/home" node "$BIN" "$@" ); }
canon() { node -e 'const e=v=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===0;const c=o=>Array.isArray(o)?o.map(c):o&&typeof o==="object"?Object.fromEntries(Object.keys(o).sort().map(k=>[k,c(o[k])]).filter(([,v])=>!e(v))):o;process.stdout.write(JSON.stringify(c(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")))))' "$1"; }
wsy() { awk '/^minimumReleaseAgeExclude:/{s=1;next} s&&/^[[:space:]]*-/{next} {s=0;print}' "$P/pnpm-workspace.yaml"; }   # pnpm 11 grava minimumReleaseAgeExclude p/ versão < 24 h (registro): não é resíduo do plugin
snap() { { canon "$P/package.json"; echo; shasum -a 256 "$P/cordis.patch.yml" | cut -d' ' -f1; wsy | shasum -a 256 | cut -d' ' -f1; } | shasum -a 256 | cut -d' ' -f1; }
OK=1; chk() { [ "$2" = "$3" ] || { echo "FAIL $1: obtido=$2 esperado=$3"; OK=0; }; }
cnt() { cat "$2" 2>/dev/null | grep -ciE "$1"; }
echo "home=$H"
dsh --profile web --dump-config > "$H/baseline.cfg" 2> "$H/baseline.err"; echo "baseline.exit=$?"
[ -f "$P/package.json" ] || { echo "Erro: perfil web não inicializado em $P — Solução: leia $H/baseline.err" >&2; exit 2; }
BEFORE=$(snap)
dsh plugin --profile web add "$SPEC" > "$H/add.out" 2>&1; AE=$?; echo "add.exit=$AE"
dsh --profile web --dump-config > "$H/after.cfg" 2>&1
LAYER=$(cnt '# == dsh-btw-sidecar' "$H/after.cfg"); PEND=$(cnt 'ignored build scripts|ERR_PNPM_IGNORED_BUILDS' "$H/add.out")
INC=$(cnt 'incompatible with dsh' "$H/add.out"); AB=$(cnt allowBuilds "$P/pnpm-workspace.yaml"); DSHP=$(ls "$P/node_modules/@deepseek-ai" 2>/dev/null | wc -l | tr -d ' ')
PROG=$(cnt 'Progress: resolved' "$H/add.out")
echo "layer=$LAYER pending=$PEND allowBuilds=$AB dshpkgs=$DSHP incompatible=$INC minAgeExclude=$(cnt '^minimumReleaseAgeExclude' "$P/pnpm-workspace.yaml") progress=$PROG"
if [ -L "$M" ]; then echo "link_src=$([ -d "$M/src" ] && echo yes || echo no)"
elif [ -d "$M" ]; then ( cd "$M" && find . -type f | sed 's#^\./##' | sort ) > "$H/installed.list"; echo "installed.files=$(wc -l < "$H/installed.list" | tr -d ' ') list=$H/installed.list"; fi
if [ "$REFUSE" -eq 0 ]; then
  chk add.exit "$AE" 0; chk layer "$LAYER" 1; chk pending "$PEND" 0; chk allowBuilds "$AB" 0; chk dshpkgs "$DSHP" 0
  if [ "$AE" -eq 0 ]; then
    : > "$H/boot.log"; chmod 600 "$H/boot.log"
    ( cd "$H/ws" && DSH_HOME="$H/home" exec node "$BIN" --profile web --no-open --port 0 > "$H/boot.log" 2>&1 < /dev/null ) & PID=$!
    URL=""; i=0; while [ -z "$URL" ] && [ "$i" -lt 240 ]; do URL=$(grep -aoE 'http://127\.0\.0\.1:[0-9]+' "$H/boot.log" | head -1); i=$((i+1)); sleep 0.5; done
    BH=$(curl -s -o /dev/null -w '%{http_code}' "${URL:-http://127.0.0.1:1}/"); BE=$(cnt 'dsh-btw.*(error|fail|cannot)|Full diagnostics' "$H/boot.log")
    echo "boot.url=${URL:-NONE} boot.http=$BH boot.errors=$BE"
    kill "$PID" 2>/dev/null; sleep 2; if kill -0 "$PID" 2>/dev/null; then kill -9 "$PID"; echo "boot.stop=KILLED"; else echo "boot.stop=STOPPED"; fi
    case "$BH" in 200|401|302|303) ;; *) echo "FAIL boot.http: $BH"; OK=0 ;; esac; chk boot.errors "$BE" 0
    dsh plugin --profile web remove dsh-btw-sidecar > "$H/rm.out" 2>&1; RE=$?; echo "rm.exit=$RE"
    # pnpm 11 NÃO apaga o symlink de uma dependência `link:` no `remove` (medido com
    # pnpm 11.7.0 e 11.23.0 num repro mínimo): o manifesto, o lockfile e o patch do
    # perfil ficam limpos, mas node_modules/<pkg> sobrevive como symlink. Registra o
    # fato e só reprova se sobrar CONTEÚDO de pacote (diretório real).
    if [ -L "$M" ]; then echo "node_modules=leftover-link (pnpm 11 link: quirk; manifesto/lockfile limpos)"
    else chk node_modules "$([ -e "$M" ] && echo leftover || echo clean)" clean; fi
    chk rm.exit "$RE" 0; chk residue "$(snap)" "$BEFORE"
    chk lock "$(cnt dsh-btw-sidecar "$P/pnpm-lock.yaml")" 0
  fi
else
  [ "$AE" -ne 0 ] || { echo "FAIL add.exit: esperado diferente de 0"; OK=0; }
  chk incompatible "$([ "$INC" -ge 1 ] && echo yes || echo no)" yes; chk layer "$LAYER" 0; chk profile-unchanged "$(snap)" "$BEFORE"
  chk lock "$(cnt dsh-btw-sidecar "$P/pnpm-lock.yaml")" 0; echo "leftover=$([ -e "$M" ] && echo yes || echo no)"
  case "$SPEC" in link:*) chk leftover "$([ -e "$M" ] && echo yes || echo no)" no; chk progress "$PROG" 0 ;; esac
fi
echo "verdict=$([ "$OK" -eq 1 ] && echo PASS || echo FAIL)"; [ "$OK" -eq 1 ]
