# Harness headless do `ctx.btw` (F4-05)

Exemplo executável e E2E **sem UI e sem chave de API** que consome a API pública
do `/btw` (`ctx.btw`) de dentro de um runtime `dsh` real, no perfil
`--profile headless`. É a prova viva do guia [`docs/INTEGRATION.md`](../../docs/INTEGRATION.md)
para autores de TUI/CLI.

## Por que um plugin de Host e não um cliente SDK

O cliente SDK fala JSON-RPC com o runtime e o `run()` só roteia `/compact`,
`/permission`, `/plan` e `/goal` (`packages/sdk/server/README.md` do DSH): um
comando de terceiro — inclusive o fallback `/btw` — “permanece prompt comum”.
`ctx.btw` é um serviço Cordis que **só existe dentro do runtime**, então o
consumidor é um **plugin Host injetado por `--patch`**. O SDK (perfil `sdk`)
continua útil para *dirigir* um runtime que hospeda esse plugin, mas nunca para
chamar `ctx.btw` diretamente.

## Arquivos

| Arquivo | Papel |
|---|---|
| [`btw-probe.mjs`](btw-probe.mjs) | plugin-row que registra a ferramenta `btw_probe_ask` e consome `ctx.btw.ask/list/clear/status` dentro do turno do pai |
| [`mock-llm.mjs`](mock-llm.mjs) | LLM falso `e2e-mock` (`LlmAdapter` do checkout): roteiriza por sentinelas `E2E_*`, keyless, determinístico |
| [`run.mjs`](run.mjs) | driver didático: uma pergunta, imprime resposta/`usage`/veredito de zero-escrita |
| [`harness.mjs`](harness.mjs) | utilitários compartilhados (overlay, home isolado, spawn do `dsh`, leitura do JSONL zstd) |

## Driver didático

Pré-requisitos: checkout do DSH **buildado** (`apps/cli/lib/bin.js`) e o repo do
plugin buildado (`pnpm run build` → `lib/index.js`), com
`node_modules/@deepseek-ai/*` ligados ao **mesmo** checkout (`pnpm run setup:dev`).

```sh
node examples/headless/run.mjs \
  --dsh-root /Volumes/Ext2TB/Projects/deepseek-harness \
  --question "o que mudou no projeto?"
```

Saída (resumida; tokens nunca aparecem):

```text
turno 1: exit 0; sessionId=session-…; resposta=E2E_TURN_DONE
resposta: E2E_BTW_ANSWER: o que mudou no projeto?
usage: {"inputTokens":40,"cacheReadTokens":160,"cacheWriteTokens":0,"outputTokens":6,"cacheHitRatio":0.8,"costUsd":null}
zero-write: seq 25→25; eventos durante o ask: []
zero-write: OK
```

O driver faz **duas** invocações no MESMO cwd (é requisito da adoção por
`--session-id`): um turno de aquecimento que cria a sessão persistida e o turno
que adota a sessão e chama a ferramenta. `--work <dir>` troca a raiz
descartável (padrão `<repo>/.e2e`, gitignored); `--keep` preserva o home para
investigar. O ambiente do filho é filtrado (sem `*_API_KEY`/`*TOKEN*`/`*SECRET*`)
e usa `DSH_PERMISSION_MODE=danger-full-access` **só** no processo descartável
(o headless não tem canal de aprovação).

## E2E (E1–E7)

```sh
pnpm run test:e2e --dsh-root /Volumes/Ext2TB/Projects/deepseek-harness
# NÃO use `--` antes das flags: o pnpm 11 o repassa ao script (o runner descarta,
# mas o hábito certo é `pnpm run test:e2e --dsh-root …`)
```

O runner [`scripts/e2e.mjs`](../../scripts/e2e.mjs) valida o checkout, os
symlinks de desenvolvimento e roda `node --test --test-concurrency=1
"test/e2e/headless-*.test.ts"` com `DSH_HOME` descartável, sem chave e sem rede
de provedor. Casos:

- **E1**: `--dump-config` lista o mock, o `dsh-btw-sidecar` e o probe;
- **E2**: turno do pai conclui (`session` + `final`) e o env do filho é keyless;
- **E3**: `--session-id` + `E2E_BTW_ASK` ⇒ `accepted … text-delta … usage …
  done`, resposta/`usage` exatos (hit-ratio 0,8), `seqBefore === seqAfter` e
  `eventsDuringAsk` vazio (R2);
- **E4**: sequência de **tipos** de evento do JSONL persistido do pai idêntica
  ao controle `E2E_BTW_SKIP`, 0 `command/*`, 0 `session-log-deepseek/*`, 1
  sessão em disco (o JSONL do headless é zstd de frames concatenados — o
  harness decodifica com `node:zlib`);
- **E5**: `E2E_BTW_ABORT` cancela em < 1 s, sem `done`, e o pai conclui;
- **E6**: `E2E_BTW_429` vira chunk `error` `btw/*` tipado sem derrubar o pai;
- **E7**: o pacote distribuído (`pnpm pack` + `dsh plugin add link:`) montado
  pela camada `dsh.bundle.patch` passa E1–E3 (com `@deepseek-ai/dsh-typert-protocol`
  e `zod` ligados ao checkout — mesma identidade de módulo do host).

Evidências: `--keep` preserva a raiz de trabalho; o runner imprime o caminho.

## Notas de segurança

- Nenhuma chave de API é lida: `e2e-mock` é um `LlmAdapter` local e o env do
  filho é filtrado; o teste **afirma** a ausência de segredos.
- O home é sempre descartável (`<caso>/home`), nunca `~/.dsh`; o cwd é um repo
  git de brinquedo, nunca o workspace real.
- O plugin roda com os SINGLETONS do checkout (`node_modules/@deepseek-ai/*`
  ligados ao mesmo checkout); uma 2.ª cópia derrubaria o runtime (ADR-11).
- O checkout do DSH é somente leitura (`G5`): nada aqui o modifica.
