/**
 * F2-07 — ids de requisição do cliente em HTTP simples de LAN (N6/RC-38).
 *
 * O `/btw` tem de funcionar em contexto INSEGURO, onde o UUID nativo do browser
 * é `undefined`: os ids saem de `crypto.getRandomValues` (existe nos dois
 * contextos) com a versão/variante v4 gravadas à mão.
 *
 * Casos (ROADMAP F2-07, PARTE 1):
 * (i) 10.000 ids com a forma `btw-<uuid v4>` e todos distintos;
 * (ii) RNG determinado ⇒ os ids fixos exatos (prova bytes 6/8);
 * (iii) `globalThis.crypto` trocado por um contexto inseguro (só
 *       `getRandomValues`) e um jsdom cujo `window.crypto` perdeu o UUID
 *       nativo ⇒ os ids seguem únicos;
 * (iv) sem `getRandomValues` ⇒ erro com o prefixo `[dsh-btw]` (nunca sorteia
 *      com `Math.random`).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { newRequestId, randomId } from '../../src/client/ids.ts'

/** Forma canônica do `clientRequestId` (`btw-` + UUID v4 minúsculo). */
const REQUEST_ID = /^btw-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u

/** Forma do `clientRequestId` no fio do Remote (espelho de `src/host/remote.ts`). */
const WIRE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/u

/** Fonte de aleatoriedade que preenche TODOS os bytes com um valor fixo. */
function constantRng(fillByte: number): Pick<Crypto, 'getRandomValues'> {
  const source = {
    getRandomValues(array: Uint8Array): Uint8Array {
      array.fill(fillByte)
      return array
    },
  }
  return source as unknown as Pick<Crypto, 'getRandomValues'>
}

/** Descritor anterior de `globalThis.crypto` (restauração no `finally`). */
function cryptoDescriptor(): PropertyDescriptor | undefined {
  return Object.getOwnPropertyDescriptor(globalThis, 'crypto')
}

/**
 * Troca `globalThis.crypto` e devolve a restauração (nunca lança).
 * @param value - valor do `crypto` global durante o teste.
 * @returns a função de restauração.
 */
function swapGlobalCrypto(value: unknown): () => void {
  const previous = cryptoDescriptor()
  Object.defineProperty(globalThis, 'crypto', { value, configurable: true, writable: true })
  return (): void => {
    if (previous === undefined) {
      Reflect.deleteProperty(globalThis, 'crypto')
      return
    }
    Object.defineProperty(globalThis, 'crypto', previous)
  }
}

test('(i) 10.000 ids casam btw-<uuid v4> e são todos distintos', () => {
  const ids = new Set<string>()
  for (let index = 0; index < 10_000; index += 1) {
    const id = newRequestId()
    assert.match(id, REQUEST_ID, `id fora da forma: ${id}`)
    assert.match(id, WIRE_REQUEST_ID, 'o id precisa caber na validação de fio do Remote')
    ids.add(id)
  }
  assert.equal(ids.size, 10_000, 'nenhuma colisão em 10.000 ids')
})

test('(ii) bytes do RNG determinam id exato: todo-0x00 e todo-0xff', () => {
  const zeros = newRequestId(constantRng(0x00))
  assert.equal(zeros, 'btw-00000000-0000-4000-8000-000000000000')
  const ones = newRequestId(constantRng(0xff))
  assert.equal(ones, 'btw-ffffffff-ffff-4fff-bfff-ffffffffffff')
  // `randomId` é o UUID cru (sem o prefixo) — mesma versão/variante.
  assert.equal(randomId(constantRng(0x00)), '00000000-0000-4000-8000-000000000000')
  assert.match(randomId(constantRng(0xff)), /^f{8}-f{4}-4f{3}-bf{3}-f{12}$/u)
})

test('(iii) contexto inseguro (jsdom sem UUID nativo) ⇒ ids únicos por getRandomValues', () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://btw-lan.local/' })
  const original = cryptoDescriptor()
  swapGlobalCrypto(dom.window.crypto)
  try {
    const insecure = dom.window.crypto as Crypto & { readonly randomUUID?: unknown }
    // O jsdom 29 pode expor o UUID nativo; o HTTP de LAN NÃO. Modela o contexto
    // inseguro removendo-o do objeto (defineProperty em host object pode falhar:
    // nesse caso o fallback abaixo preserva o MESMO getRandomValues sem UUID).
    try {
      Object.defineProperty(insecure, 'randomUUID', { value: undefined, configurable: true })
    } catch {
      /* objeto não extensível: o fallback cobre o cenário */
    }
    if (typeof insecure.randomUUID === 'function') {
      const randomValues = insecure.getRandomValues.bind(insecure) as Crypto['getRandomValues']
      swapGlobalCrypto({ getRandomValues: randomValues })
    }
    const effective = (globalThis as { crypto: Crypto & { readonly randomUUID?: unknown } }).crypto
    assert.equal(typeof effective.randomUUID, 'undefined', 'o contexto modelado não tem UUID nativo')
    assert.equal(typeof effective.getRandomValues, 'function', 'getRandomValues existe em contexto inseguro')
    const ids = new Set<string>()
    for (let index = 0; index < 500; index += 1) ids.add(newRequestId())
    assert.equal(ids.size, 500, 'ids únicos sem o UUID nativo')
    for (const id of ids) assert.match(id, REQUEST_ID)
  } finally {
    if (original === undefined) {
      Reflect.deleteProperty(globalThis, 'crypto')
    } else {
      Object.defineProperty(globalThis, 'crypto', original)
    }
    dom.window.close()
  }
})

test('(iv) sem getRandomValues ⇒ erro [dsh-btw] (nunca Math.random)', () => {
  const empty = {} as Pick<Crypto, 'getRandomValues'>
  // `assert.throws` com RegExp casa contra `String(error)` ("Error: …").
  const unavailable = /\[dsh-btw\] crypto\.getRandomValues unavailable$/u
  assert.throws(() => randomId(empty), unavailable)
  assert.throws(() => newRequestId(empty), unavailable)
  const restore = swapGlobalCrypto({})
  try {
    // Fonte GLOBAL sem o método (contexto sem entropia criptográfica).
    assert.throws(() => newRequestId(), /\[dsh-btw\]/u)
    assert.throws(() => randomId(), /\[dsh-btw\]/u)
  } finally {
    restore()
  }
})
