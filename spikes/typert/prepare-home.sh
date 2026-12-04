#!/usr/bin/env bash
# spikes/typert/prepare-home.sh <a|b> — prepara o DSH_HOME isolado de um plano
# e instala o pacote do spike por `link:` no perfil `web`.
#
# Idempotente. Roda SEMPRE no Mac (G1); a raiz E2E de cada plano é própria
# (um DSH_HOME por servidor). NUNCA instala `dsh-btw-sidecar` (os nomes do
# serviço/namespace colidiriam).
#
#   (1) E2E_ROOT=<raiz> scripts/e2e/setup-isolated-home.sh --no-plugin
#   (2) symlink pkg/node_modules/zod -> <DSH_CHECKOUT>/node_modules/zod
#       (`link:` NÃO instala dependências; o artefato host importa zod)
#   (3) DSH_HOME=<raiz>/home node <DSH>/apps/cli/lib/bin.js plugin --profile web add link:<pkg abs>
#   (4) DSH_HOME=<raiz>/home node <DSH>/apps/cli/lib/bin.js --profile web --dump-config | grep -c dsh-btw-spike-typert
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)

die() { printf 'Erro: %s — Solução: %s\n' "$1" "$2" >&2; exit 1; }

plan=${1:-}
[ "$plan" = a ] || [ "$plan" = b ] || die "plano ausente/inválido: '${plan}'" "use: spikes/typert/prepare-home.sh a|b"

DSH_CHECKOUT=${DSH_CHECKOUT:-/Volumes/Ext2TB/Projects/deepseek-harness}
bin="$DSH_CHECKOUT/apps/cli/lib/bin.js"
[ -f "$bin" ] || die "DSH_CHECKOUT sem apps/cli/lib/bin.js: $DSH_CHECKOUT" "exporte DSH_CHECKOUT para o checkout buildado"

pkg="$repo/spikes/typert/out/$plan/pkg"
[ -f "$pkg/package.json" ] || die "pacote do plano $plan não construído: $pkg" "rode: node spikes/typert/build.mjs --plan $plan"

root=${E2E_ROOT:-/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/typert/$plan}
export E2E_ROOT="$root"

# (1) home isolado (perfis web/headless + e2e-mock), SEM o plugin do repo.
"$repo/scripts/e2e/setup-isolated-home.sh" --no-plugin

# (2) dependência runtime do pacote instalado por link:.
mkdir -p "$pkg/node_modules"
zod="$DSH_CHECKOUT/node_modules/zod"
[ -d "$zod" ] || die "zod do checkout ausente: $zod" "confira o pnpm install do DSH"
ln -sfn "$zod" "$pkg/node_modules/zod"

dump() { DSH_HOME="$root/home" node "$bin" --profile web --dump-config; }

# (3) instala a camada do bundle uma única vez (idempotente pelo dump-config).
if dump 2>/dev/null | grep -q 'dsh-btw-spike-typert'; then
  printf 'prepare-home: %s já instalado no perfil web de %s\n' "$pkg" "$root"
else
  DSH_HOME="$root/home" node "$bin" plugin --profile web add "link:$pkg" ||
    die "dsh plugin --profile web add link:$pkg falhou" "veja a saída acima; confira pnpm/rede do perfil"
fi

# (4) o --dump-config TEM de mostrar a linha do plugin.
count=$(dump | grep -c 'dsh-btw-spike-typert' || true)
[ "${count:-0}" -ge 1 ] || die "o --dump-config do perfil web não mostra dsh-btw-spike-typert" \
  "confira package.json (dsh.bundle.patch) e cordis.patch.yml do pacote: $pkg"
printf 'prepare-home: plano %s pronto em %s (dump-config: %s ocorrência(s))\n' "$plan" "$root" "$count"

