/**
 * Declarações MÍNIMAS do schema Cordis vendorizado (`index.mjs`).
 *
 * `index.mjs` é uma cópia VERBATIM do build do checkout do DSH
 * (`vendor/schemastery/lib/index.mjs`, MIT © Shigma), com o único import de
 * `@deepseek-ai/cosmokit` trocado por `./cosmokit.mjs` (a cópia ao lado). Esta
 * declaração cobre apenas a superfície que o `/btw` usa; o comportamento é
 * provado pelos testes (`test/unit/config-schema.test.ts`) e pelo projetor real
 * (`test/dsh/config-projection.test.ts`).
 */

/** Dicionário simples (`{ [chave]: valor }`). */
export interface Dict<T = unknown> {
  [key: string]: T
}

/** Referência estável de um campo volátil (protocolo do `cosmokit`). */
export type Volatile<T> = { get(): T }

/** Metadados que o schema aceita (subconjunto relevante ao plugin). */
export interface SchemaMeta {
  default?: unknown
  description?: unknown
  volatile?: boolean
  pattern?: { source: string, flags?: string }
  min?: number
  max?: number
  step?: number
  required?: boolean
  [key: string]: unknown
}

/** Nó de schema Schemastery (fábrica ou nó encadeado). */
export interface Schema {
  (data?: unknown, options?: unknown): unknown
  readonly type: string
  readonly meta: SchemaMeta
  readonly dict?: Dict<Schema>
  readonly inner?: Schema
  readonly list?: readonly Schema[]
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    validate(value: unknown): unknown
  }
  default(value: unknown): Schema
  description(text: string): Schema
  volatile(): Schema
  pattern(regexp: RegExp): Schema
  min(value: number): Schema
  max(value: number): Schema
  step(value: number): Schema
  required(value?: boolean): Schema
  hidden(value?: boolean): Schema
  extra(key: string, value: unknown): Schema
}

/** Fábricas do export default (`Schema`). */
export interface Static {
  object(dict: Dict<Schema>): Schema
  dict(inner: Schema, sKey?: Schema): Schema
  union(list: readonly Schema[]): Schema
  const<T extends string | number | boolean>(value: T): Schema
  boolean(): Schema
  string(): Schema
  number(): Schema
  any(): Schema
}

declare const Schema: Static

export default Schema
