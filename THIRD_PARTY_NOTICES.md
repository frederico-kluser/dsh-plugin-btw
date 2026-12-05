# THIRD_PARTY_NOTICES — dsh-plugin-btw

Código de terceiros incluído: o runtime do protocolo Typert do DSH (ver Registro).

Este arquivo registra todo código de terceiros reutilizado no repositório e as licenças
correspondentes. Ele é atualizado **na mesma alteração** que introduz o reuso — nunca depois.

## Regra de reuso

Qualquer código de terceiros reutilizado (total ou parcial) **exige**:

1. **Aviso de copyright** — o `Copyright (c) <ano> <titular>` original, preservado;
2. **Texto integral da licença** de origem (MIT, Apache-2.0, etc.) em
   `third_party/licenses/<projeto>/LICENSE`;
3. **Para Apache-2.0:** o arquivo `NOTICE` do projeto de origem (quando existir) e a
   **indicação das alterações** feitas no código derivado;
4. **Origem explícita** — URL do projeto, commit/tag de onde o código veio e os arquivos
   afetados neste repositório.

Reuso previsto no ROADMAP (ex.: testes inspirados em `MichengAI/dsh-btw`) segue esta regra.

## Registro

| Projeto | Licença | Copyright | Uso neste repositório | Alterações |
|---|---|---|---|---|
| `@deepseek-ai/dsh-typert-protocol` (DeepSeek Harness, `packages/typert/protocol`) | MIT | Copyright (c) 2026 DeepSeek | `lib/typert.remote-info.js`, copiado **sem alterações** do build do checkout (`lib/types/remote-info.js`) pelo `scripts/gen-typert.mjs` e **inlinado** no `lib/client.cjs`; texto da licença em [`third_party/licenses/dsh-typert-protocol/LICENSE`](third_party/licenses/dsh-typert-protocol/LICENSE) | Nenhuma (cópia verbatim). Atualizado por `pnpm run gen:typert` quando o checkout do DSH muda; `check:typert` compara byte-a-byte. |
| `@deepseek-ai/schemastery` (DeepSeek Harness, `vendor/schemastery`, F3-06) | MIT | Copyright (c) 2021-present Shigma | `vendor/schemastery/index.mjs`, cópia **verbatim** do build do checkout (`0.2.3-alpha.3`, commit `841f76d3c51966375ebed9b25512ebce4ac02079`), commitada e **empacotada** em `lib/index.js`; declaração mínima `vendor/schemastery/index.d.mts`; texto da licença em [`third_party/licenses/schemastery/LICENSE`](third_party/licenses/schemastery/LICENSE). Atribuição/resumo em [`vendor/README.md`](vendor/README.md) | Única alteração: o import `@deepseek-ai/cosmokit` vira `../cosmokit/index.mjs` (a cópia ao lado). Nenhum outro byte muda. |
| `@deepseek-ai/cosmokit` (DeepSeek Harness, `vendor/cosmokit`, F3-06) | MIT | Copyright (c) 2021-present Shigma | `vendor/cosmokit/index.mjs`, cópia **verbatim** do build do checkout (`0.2.3-alpha.3`, commit `841f76d3c51966375ebed9b25512ebce4ac02079`), commitada e **empacotada** em `lib/index.js` (protocolo das referências voláteis do schema); texto da licença em [`third_party/licenses/cosmokit/LICENSE`](third_party/licenses/cosmokit/LICENSE) | Nenhuma (cópia verbatim). |

## Licença deste projeto

MIT — ver [`LICENSE`](LICENSE). O texto de cada licença de terceiros fica em
`third_party/licenses/<projeto>/LICENSE` quando houver reuso.
