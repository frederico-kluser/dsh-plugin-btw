/**
 * Ids de requisição do cliente `/btw` (F2-07, N6/RC-38).
 *
 * O `/btw` precisa funcionar também em **HTTP simples de LAN**, onde o UUID
 * nativo do browser é `undefined` (só existe em contexto seguro). A fonte de
 * aleatoriedade usada aqui é `crypto.getRandomValues`, presente em contexto
 * seguro **e** inseguro; sem ela o módulo falha ALTO (nunca sorteia com
 * `Math.random`, que não é criptográfico e colidiria sob carga).
 *
 * Regras do arquivo: nada de DSH (o módulo roda no browser, no jsdom dos testes
 * e no Node); nenhuma dependência além do `crypto` global; o id devolvido por
 * {@link newRequestId} cabe na forma que o Remote aceita
 * (`/^[A-Za-z0-9._:-]{1,128}$/u` em `src/host/remote.ts`).
 */

/** Mensagem única da ausência da fonte de aleatoriedade (prefixo `[dsh-btw]`). */
const UNAVAILABLE_MESSAGE = '[dsh-btw] crypto.getRandomValues unavailable'

/** Fonte mínima de aleatoriedade aceita (o `Crypto` real e os RNGs de teste). */
export type RandomValuesSource = Pick<Crypto, 'getRandomValues'>

/** `true` quando o valor expõe um `getRandomValues` chamável. */
function hasRandomValues(value: unknown): value is RandomValuesSource {
  if (typeof value !== 'object' || value === null) return false
  const candidate = (value as { readonly getRandomValues?: unknown }).getRandomValues
  return typeof candidate === 'function'
}

/**
 * Preenche 16 bytes aleatórios a partir da fonte injetada.
 * @param source - fonte com `getRandomValues` (o `globalThis.crypto` por padrão).
 * @returns os 16 bytes.
 * @throws Error com o prefixo `[dsh-btw]` quando a fonte não existe ou não tem
 *   `getRandomValues` (contexto sem entropia criptográfica).
 */
function randomBytes(source: unknown): Uint8Array {
  if (!hasRandomValues(source)) throw new Error(UNAVAILABLE_MESSAGE)
  const bytes = new Uint8Array(16)
  // Chamada como MÉTODO (preserva o `this` exigido pela WebIDL do browser).
  source.getRandomValues(bytes)
  return bytes
}

/**
 * Formata 16 bytes como UUID v4 (RFC 9562) em 8-4-4-4-12 minúsculo.
 * @param bytes - 16 bytes do RNG.
 * @returns o UUID textual.
 */
function formatV4(bytes: Uint8Array): string {
  // Versão 4 e variante RFC 9562 (10xx) gravadas nos bytes 6 e 8.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  let hex = ''
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * Gera um UUID v4 sem o UUID nativo do browser (RC-38) — 16 bytes de
 * `getRandomValues` com versão/variante gravadas.
 * @param source - fonte de aleatoriedade; padrão `globalThis.crypto`.
 * @returns o UUID textual (`xxxxxxxx-xxxx-4xxx-[89ab]xxx-xxxxxxxxxxxx`).
 * @throws Error `[dsh-btw] crypto.getRandomValues unavailable` quando a fonte
 *   não tem `getRandomValues` (nunca cai para `Math.random`).
 */
export function randomId(source: Pick<Crypto, 'getRandomValues'> = globalThis.crypto): string {
  return formatV4(randomBytes(source))
}

/**
 * Gera o `clientRequestId` de uma pergunta lateral: `btw-<uuid v4>`.
 *
 * A forma casa a validação de fio do Remote
 * (`/^[A-Za-z0-9._:-]{1,128}$/u`): só ASCII seguro em URL/JSON, 40 chars.
 * @param source - fonte de aleatoriedade; padrão `globalThis.crypto`.
 * @returns o id estável da requisição (`btw-…`).
 */
export function newRequestId(source?: Pick<Crypto, 'getRandomValues'>): string {
  return `btw-${randomId(source)}`
}
