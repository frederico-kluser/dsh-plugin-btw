# Código vendorizado (MIT) — `@deepseek-ai/schemastery` + `@deepseek-ai/cosmokit`

Cópias **verbatim** do build do checkout do DSH (`0.2.3-alpha.3`, commit
`841f76d3c51966375ebed9b25512ebce4ac02079`), empacotadas no bundle do Host pelo
`build` (`lib/index.js`) e reconhecidas em runtime por *duck-typing*
(`Symbol.for('schemastery')`, `Symbol.for('cosmokit.volatile.write')`), porque o
Loader compara o schema Cordis por símbolos globais e não pela identidade do
módulo.

| Caminho | Origem | Licença |
|---|---|---|
| `schemastery/index.mjs` | `vendor/schemastery/lib/index.mjs` | MIT © Shigma |
| `schemastery/index.d.mts` | declaração MÍNIMA escrita neste repositório | — |
| texto da licença | `third_party/licenses/schemastery/LICENSE` | MIT © Shigma |
| `cosmokit/index.mjs` | `vendor/cosmokit/lib/index.js` | MIT © Shigma |
| texto da licença | `third_party/licenses/cosmokit/LICENSE` | MIT © Shigma |

Única alteração nas cópias: o import `@deepseek-ai/cosmokit` do schemastery vira
`../cosmokit/index.mjs` (as duas cópias andam juntas; nenhum outro byte muda). Elas
ficam commitadas para que o `build`/`check:lib` rodem no CI **sem** o checkout do
DSH e produzam exatamente o mesmo `lib/index.js`; a atribuição/termos vão em
`THIRD_PARTY_NOTICES.md` (F5-06 completa a revisão de licenças).

Para atualizar: copiar de novo do checkout, reaplicar a troca de import, rodar
`pnpm run build` no Mac e commitar o `lib/` (a guarda `check:lib` compara byte a
byte).
