#!/usr/bin/env bash
# spikes/client/prepare-home.sh — home ISOLADO do spike da F0-10 (idempotente).
#
#   E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/client \
#     spikes/client/prepare-home.sh
#
# (1) `scripts/e2e/setup-isolated-home.sh --no-plugin` — home descartável com o
#     provider falso `e2e-mock` e os pinos do seletor de diretório, SEM instalar
#     o pacote do repo (`dsh-btw-sidecar`) — o spike tem pacote próprio
#     (`dsh-btw-spike-client`) e os nomes não podem colidir.
# (2) PEGADINHA do alpha.3: o `client-modules` resolve a linha do Loader que é
#     um CAMINHO (`mock-llm.mjs` dentro do repo) pelo package.json mais próximo
#     (`locatePkgJson`), o que faria o repo inteiro virar linha cliente
#     (`dsh-btw-sidecar` na tabela de módulos do shell). Por isso o mock é
#     COPIADO para `$E2E_ROOT/tools/mock-llm.mjs` (sem package.json ancestral) e
#     o caminho no `cordis.patch.yml` dos perfis é reescrito.
# (3) instala o pacote do spike por `link:<abs>` no perfil web e confirma em
#     `--dump-config` (≥ 1 ocorrência).
#
# E12 (opcional): `SPIKE_ABLATE=<pacote>[,<pacote>]` remove os nomes da lista
# `dsh.client.inject` de `pkg/package.json` ANTES de subir a instância; restaure
# com `git checkout -- spikes/client/pkg/package.json` depois.
#
# Só roda no Mac mini (bash 3.2 e caminhos de macOS): a Acer não executa nada.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
pkg="$here/pkg"

die() {
  printf 'Erro: %s — Solução: %s\n' "${1:?}" "${2:?}" >&2
  exit 3
}

: "${DSH_CHECKOUT:=/Volumes/Ext2TB/Projects/deepseek-harness}"
: "${E2E_ROOT:?defina E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/client}"
export DSH_CHECKOUT E2E_ROOT

bin="$DSH_CHECKOUT/apps/cli/lib/bin.js"
home="$E2E_ROOT/home"
[ -f "$bin" ] || die "DSH_CHECKOUT sem apps/cli/lib/bin.js: $DSH_CHECKOUT" "exporte DSH_CHECKOUT do checkout buildado"
case "$E2E_ROOT" in
  /Volumes/Ext2TB/*) ;;
  *) die "E2E_ROOT fora do HD externo: $E2E_ROOT" "use /Volumes/Ext2TB/State/dsh-plugin-btw/..." ;;
esac

# --- (1) home isolado, sem o plugin real ------------------------------------
"$repo/scripts/e2e/setup-isolated-home.sh" --no-plugin ||
  die "setup-isolated-home.sh falhou" "veja a saída acima (DSH buildado + HD externo)"

# --- (2) mock fora do repo (o caminho no perfil é um caminho de PACOTE) -----
tools="$E2E_ROOT/tools"
mkdir -p "$tools" || die "não foi possível criar $tools" "verifique o HD externo"
cp "$repo/scripts/e2e/mock-llm.mjs" "$tools/mock-llm.mjs" ||
  die "não foi possível copiar mock-llm.mjs" "verifique permissões de $E2E_ROOT"
for profile in web headless; do
  patch="$home/profiles/$profile/cordis.patch.yml"
  [ -f "$patch" ] || continue
  node -e '
const fs = require("node:fs")
const [file, from, to] = process.argv.slice(1)
const text = fs.readFileSync(file, "utf8")
if (!text.includes(from)) process.exit(0)
fs.writeFileSync(file, text.split(from).join(to))
' "$patch" "$repo/scripts/e2e/mock-llm.mjs" "$tools/mock-llm.mjs" ||
    die "não foi possível reescrever $patch" "verifique permissões"
done

# --- (3) instala o pacote do spike -----------------------------------------
if ! grep -q '"dsh-btw-spike-client"' "$home/profiles/web/package.json" 2>/dev/null; then
  out=$(DSH_HOME="$home" node "$bin" plugin --profile web add "link:$pkg" 2>&1) || {
    printf '%s\n' "$out" >&2
    die "dsh plugin --profile web add link:$pkg falhou" "veja a saída acima (pnpm/rede?)"
  }
fi

# --- E12 (opcional): ablação da lista dsh.client.inject ---------------------
if [ -n "${SPIKE_ABLATE:-}" ]; then
  node -e '
const fs = require("node:fs")
const [file, csv] = process.argv.slice(1)
const drop = new Set(csv.split(",").map((item) => item.trim()).filter(Boolean))
const manifest = JSON.parse(fs.readFileSync(file, "utf8"))
const list = manifest?.dsh?.client?.inject
if (!Array.isArray(list)) process.exit(1)
manifest.dsh.client.inject = list.filter((name) => !drop.has(name))
fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n")
console.log(`prepare-home: E12 ablação removeu ${[...drop].join(", ")} (restam ${manifest.dsh.client.inject.length})`)
' "$pkg/package.json" "$SPIKE_ABLATE" ||
    die "não foi possível aplicar SPIKE_ABLATE=$SPIKE_ABLATE" "confira o package.json do spike"
fi

# --- (4) confirma no perfil composto ---------------------------------------
dump=$(DSH_HOME="$home" node "$bin" --profile web --dump-config 2>&1) ||
  die "não foi possível compor o perfil web (--dump-config)" "veja a saída acima; confira o DSH_CHECKOUT"
case "$dump" in
  *dsh-btw-spike-client*) ;;
  *) die "o --dump-config do perfil web não mostra dsh-btw-spike-client" "confira o plugin add link:$pkg" ;;
esac
count=$(printf '%s\n' "$dump" | grep -c "dsh-btw-spike-client")
printf 'prepare-home: OK root=%s plugin=dsh-btw-spike-client linhas=%s mock=%s\n' "$E2E_ROOT" "$count" "$tools/mock-llm.mjs"
