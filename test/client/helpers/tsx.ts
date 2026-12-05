/**
 * Carregador dos módulos de `src/client` nos testes de cliente (T8).
 *
 * Atalho sobre o `transpileSrc()` da F2-01: transpila a árvore `src/` UMA vez
 * por arquivo de teste (cache por caminho), carrega `.ts`/`.tsx` por file URL e
 * descarta o diretório temporário ao fim do arquivo (`after()`), para nenhum
 * teste vazar um módulo transpilado para o outro.
 */

import { after } from 'node:test'
import { transpileSrc } from '../../helpers/transpile-src.ts'
import type { TranspiledSrc } from '../../helpers/transpile-src.ts'

/** Árvore transpilada desta execução de teste (preguiçosa). */
let tree: TranspiledSrc | undefined
/** Cache de imports por caminho relativo à raiz do repositório. */
const cache = new Map<string, Promise<Record<string, unknown>>>()

// Cleanup no nível do arquivo de teste: o `after` do node:test só pode ser
// registrado no escopo do módulo (não dentro de um `test()`).
after(() => {
  tree?.dispose()
  tree = undefined
  cache.clear()
})

/**
 * Devolve a árvore transpilada, criando-a (e agendando o cleanup) na 1.ª vez.
 * @returns o handle da árvore temporária.
 */
function workspace(): TranspiledSrc {
  if (tree !== undefined) return tree
  tree = transpileSrc()
  return tree
}

/**
 * Carrega um módulo de `src/` já transpilado (cache por arquivo).
 * @param relativePath - caminho relativo à raiz, com extensão (ex.: `src/client/store.ts`).
 * @returns o namespace ESM do módulo.
 */
export async function loadClient<T = Record<string, unknown>>(relativePath: string): Promise<T> {
  const cached = cache.get(relativePath)
  if (cached !== undefined) return (await cached) as T
  const loading = workspace().load<Record<string, unknown>>(relativePath)
  cache.set(relativePath, loading)
  return (await loading) as T
}
