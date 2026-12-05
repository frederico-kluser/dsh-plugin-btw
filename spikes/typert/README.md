# spike F0-07 — Typert fora do monorepo (Planos A/B) e transporte

> **Descartável.** Vive fora de `files`, dos `tsconfig` de build e de `src/`.
> Saídas em `out/` (gitignored). Toda execução acontece no **Mac mini** (G1).
> Resultados e decisão: [`docs/spikes/typert-out-of-tree.md`](../../docs/spikes/typert-out-of-tree.md)
> e [`docs/adr/0002-entrega-typert.md`](../../docs/adr/0002-entrega-typert.md).

O spike empacota um serviço Remote de **eco** com a MESMA forma do Remote real
do `/btw` (1º parâmetro `sessionId: string`, Q14) e mede o transporte
`(a)` ask em stream único × `(b)` start unário + watch em stream + cancel.

## Arquivos

| Caminho | Papel |
|---|---|
| `common/types.ts` | contratos de fio: cópia verbatim de `src/shared/wire.ts` + tipos da F2-01 + tipos do probe |
| `common/service.ts` | `BtwSidecarService` (Host): 5 Remotes reais de eco + 5 métodos `spike*` de medição |
| `common/client.ts` | metade Client: `$mount`, `globalThis.__btwSpike`, handle bruto do `ask`, `$stream` no `wrapped` |
| `common/remote-descriptor.ts` | Plano B: `createTypertRemoteInfo(spec, z)` manual (codecs strict) |
| `common/lookup-variant.ts` | experimento M9: lookup `agent: Agent` (só com `--with-lookup`) |
| `common/index.ts` | entry Host (default class = plugin Cordis) |
| `plan-a/ws/` | mini-workspace do Plano A (`tsconfig.host.json` + `packages/btw-spike`) |
| `plan-b/remote.d.ts` | declarações mínimas do descritor manual |
| `plan-b/parity.test.mjs` | paridade descritor × artefato BUILD do Host (+ 4 negativos) |
| `gen-typert.mjs` | protótipo de `scripts/gen-typert.mjs` da F2-01 (`--check`, `--with-lookup`) |
| `build.mjs` | empacota `out/<plano>/pkg` (Host ESM sem minificar + cliente CJS `__ModuleLoader__`) |
| `link-deps.mjs` | symlinks dos pacotes do checkout do DSH (tipos/gerador; nunca npm) |
| `prepare-home.sh` | `setup-isolated-home.sh --no-plugin` + `dsh plugin add link:<pkg>` + symlink do `zod` |
| `lib.mjs` | helpers de página (conectar workspace, sessionId, sessão viva) |
| `drive.mjs` | medições M1–M10 nos grupos `core`/`disrupt` |
| `consumer.ts` | consumidor de TIPOS do artefato instalado (`tsc --noEmit`) |

## Comandos (no Mac, sempre via `scripts/remote/mac.sh`)

```bash
export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness

# Plano A: gera os 5 artefatos, empacota e confere a idempotência
node spikes/typert/build.mjs --plan a
node spikes/typert/gen-typert.mjs --check

# Plano B: descritor manual + paridade
node spikes/typert/build.mjs --plan b
node --test spikes/typert/plan-b/parity.test.mjs

# Medições (uma raiz e2e por plano; prepare-home ANTES do with-server)
E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/typert/a \
  scripts/e2e/with-server.sh node spikes/typert/drive.mjs --plan a --group core \
  --out /Volumes/Ext2TB/State/dsh-plugin-btw/spikes/typert/plan-a-core.json
```

`out/` é regenerável: não commite nada dele (o `.gitignore` cobre).

