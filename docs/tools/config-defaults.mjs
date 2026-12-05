// docs/tools/config-defaults.mjs — imprime os PADRÕES efetivos da configuração do
// plugin (uma linha `caminho.da.chave = <JSON do valor>` por folha; objetos
// achatados com `.`). Fonte: `DEFAULT_BTW_CONFIG` de `src/shared/config.ts`
// (única fonte dos defaults; o schema Cordis de `src/host/config.ts` não duplica
// nenhum valor). Sem dependências: somente `node:` e o TypeScript do projeto
// (Node >= 24 executa `.ts` por remoção de tipos).
import { DEFAULT_BTW_CONFIG } from '../../src/shared/config.ts'

/** Achata um objeto JSON em pares `caminho -> valor` (arrays/dicionários viram JSON). */
function* leaves(value, path = '') {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    // `pricingOverride`/`families`/`maxTokensByFamily` são dicionários: saem como JSON.
    if (path !== '' && /(?:families|maxTokensByFamily|pricingOverride)$/.test(path)) {
      yield [path, value]
      return
    }
    for (const key of Object.keys(value)) yield* leaves(value[key], path === '' ? key : `${path}.${key}`)
    return
  }
  yield [path, value]
}

for (const [path, value] of leaves(DEFAULT_BTW_CONFIG)) console.log(`${path} = ${JSON.stringify(value)}`)
