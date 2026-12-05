# Spike do cliente — F0-10 (descartável)

Plugin cliente mínimo (`dsh-btw-spike-client`) carregado na **instância de dev**
da F0-06 (DSH `0.2.3-alpha.3`) para provar as costuras de UI do `/btw` e
decidir o **ADR-07**. O stream do Host é **FALSO** e vive no navegador; nenhum
modelo é chamado, nenhuma chave de API é usada.

Resultados, método, tabela P1–P6 e seletores: [`docs/spikes/client-seams.md`](../../docs/spikes/client-seams.md).

## O que tem aqui

| Arquivo | Papel |
|---|---|
| `pkg/` | pacote instalável: `package.json` (`dsh.client.inject`), `cordis.patch.yml`, Host inerte (`lib/index.js`) e o cliente construído (`lib/client.js`). |
| `pkg/src/client/*.ts` | fonte do cliente: `fake-stream.ts`, `store.ts`, `source.ts`, `Card.ts`, `Expanded.ts`, `markdown-safe.ts`, `locales.ts`, `index.ts`. |
| `tsdown.config.ts` | build do cliente (CJS + banner `__ModuleLoader__`, `PLATFORM_MODULES` como externals, `SPIKE_REV` por `define`). |
| `prepare-home.sh` | home isolado: setup `--no-plugin`, mock fora do repo, `dsh plugin add link:pkg`, confirma `--dump-config`. |
| `lib.mjs` | helpers do Playwright (workspace, rascunho, seletor de canário, estado do cartão). |
| `drive.mjs` | experimentos E1–E13 contra o servidor efêmero; grava JSON/screenshots em `--out`. |

## Uso (só no Mac mini)

```bash
cd /Volumes/Ext2TB/Projects/dsh-plugin-btw.worktrees/feat__f0-10-spike-client
export DSH_CHECKOUT=/Volumes/Ext2TB/Projects/deepseek-harness
export E2E_ROOT=/Volumes/Ext2TB/State/dsh-plugin-btw/spikes/client
pnpm run setup:dev
pnpm exec tsdown --config spikes/client/tsdown.config.ts
spikes/client/prepare-home.sh

# execução padrão (E1, E2, E4–E7, E9–E11; E13 opcional)
E2E_ROOT=$E2E_ROOT scripts/e2e/with-server.sh node spikes/client/drive.mjs --out "$E2E_ROOT/run"

# experimentos disruptivos, em execução separada
E2E_ROOT=$E2E_ROOT scripts/e2e/with-server.sh node spikes/client/drive.mjs --only e3 --out "$E2E_ROOT/run-disrupt"
E2E_ROOT=$E2E_ROOT scripts/e2e/with-server.sh node spikes/client/drive.mjs --only e8 --out "$E2E_ROOT/run-disrupt"

# E12 (opcional): ablação da lista dsh.client.inject e nova instância
SPIKE_ABLATE=@deepseek-ai/dsh-client-ui-input-trigger spikes/client/prepare-home.sh
E2E_ROOT=$E2E_ROOT scripts/e2e/with-server.sh node spikes/client/drive.mjs --only e12 --out "$E2E_ROOT/run-ablate"
git checkout -- spikes/client/pkg/package.json
```

`drive.mjs` imprime `SUMMARY pass=<k>/<n> failed=[…]` e sai 1 quando um
**obrigatório** falha, quando há `pageerror`/`web boot: warning` ou quando a
fase grava relatório com falha. Os opcionais (E3, E8, E12, E13) são registrados
com `OPTIONAL` e não reprovam a execução padrão.

## Pegadinhas

- **Nunca carregue `dsh-btw-sidecar` junto**: colidiria com o namespace/UI do
  produto. O home é preparado com `--no-plugin`; o mock é copiado para fora do
  repo porque o `client-modules` resolve a linha de caminho pelo package.json
  mais próximo (ver `prepare-home.sh`).
- **Seletor de diretório**: sem os pinos `directory-picker` da F0-06 o macOS
  abriria o chooser NATIVO, que o Playwright não aciona.
- **Editor Lexical**: use `page.keyboard.type`/`insertText` (`fill()` é
  descartado) e `ControlOrMeta+A`; âncoras sempre `data-*`/roles.
- **`Esc` com `preventDefault`**: sem isso o gesto entra na sequência Esc-Esc de
  parada do turno; o E7 prova os dois lados.
