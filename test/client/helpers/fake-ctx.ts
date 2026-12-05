/**
 * Contexto Cordis FALSO para os testes de montagem do cliente (T8).
 *
 * Reproduz as formas reais que o cliente usa — `get(name)` (inclusive nomes
 * pontuados como `remote.btw`), `effect`, `inject` (pending até as deps
 * existirem, então re-executa no `provide`), `slots.inject/register`,
 * `locale.register/bind` (duplicata `(ns, locale)` LANÇA; exige `zh`+`en`),
 * `sessions.list/subagentAddress`, `inputTriggers.registerSource` (nome
 * duplicado lança) e `remote.$mount` — e CAPTURA `console.warn` para os testes
 * de degradação.
 *
 * `test/client/**` NÃO pode importar a metade Host; este arquivo só toca as
 * faces estruturais de `src/client` e os tipos de `src/shared`.
 */

import type { BtwRemoteApi } from '../../../src/client/store.ts'
import { FakeBtwRemote } from './fake-remote.ts'

/** Opções do contexto falso (todas opcionais: o default é um cliente saudável). */
export interface FakeCtxOptions {
  /** Serviços que simplesmente NÃO existem (ex.: `['inputTriggers']`). */
  omit?: readonly string[]
  /** Serviços presentes com um membro a menos (ex.: `['inputTriggers.registerSource']`). */
  malformed?: readonly string[]
  /** Ids considerados sessões de subagente por `sessions.subagentAddress`. */
  subagentIds?: readonly string[]
  /** `'bare'` = `sessions` sem `subagentAddress`/`list` (só avisos no probe). */
  sessions?: 'full' | 'bare'
  /** Locale ativa dos dicionários (default `'en'`). */
  localeActive?: string
  /** Estado inicial de `sessions.list`. */
  list?: { readonly ids: readonly string[]; readonly phase: string }
}

/** Registro de uma célula do slot capturada pelo `slots.register` falso. */
export interface FakeSlotRegistration {
  readonly options: Record<string, unknown>
  readonly component: unknown
}

/** Superfície devolvida por {@link createFakeCtx} (o `ctx` + contadores). */
export interface FakeClientContext {
  /** O contexto que `mountBtw` recebe. */
  readonly ctx: unknown
  /** Linhas capturadas de `console.warn` (já com o prefixo do `createWarner`). */
  readonly warnings: string[]
  /** Restaura o `console.warn` original (chamar no `after`/`finally`). */
  restore(): void
  /** Acrescenta/atualiza um serviço tardio e re-executa os `inject` pendentes. */
  provide(name: string, service: unknown): void
  /** Atualiza `sessions.list` e notifica os assinantes. */
  updateList(ids: readonly string[], phase?: string): void
  /** Faz o `$mount` rejeitar (M4). */
  failMount(): void
  /** Quantas vezes o disposer do `$mount` rodou. */
  mountDisposes(): number
  /** Argumentos de cada `$mount` chamado. */
  readonly mounts: unknown[]
  /** O Remote `btw` falso injetado no serviço `remote`. */
  readonly remote: FakeBtwRemote
  /** Células do slot `conversation.input.dock` registradas. */
  readonly slots: {
    readonly registrations: FakeSlotRegistration[]
    readonly disposed: number
  }
  /** Dicionários registrados por namespace. */
  readonly locale: {
    readonly dictionaries: Map<string, Map<string, Record<string, string>>>
    readonly disposed: number
  }
  /** Fontes registradas em `inputTriggers`. */
  readonly inputTriggers: {
    readonly sources: unknown[]
    readonly disposed: number
  }
  /** Serviço usado por um `provide` tardio (helper para M3b). */
  readonly inputTriggersService: { registerSource(source: unknown): () => void }
}

/** Fiber falso devolvido por `inject` (thenable + disposer + efeitos). */
class FakeFiber implements PromiseLike<unknown> {
  readonly disposers: (() => void)[] = []
  disposed = false
  error: unknown

  /** Resolve na hora (o mount não bloqueia em fiber PENDING, como o Cordis). */
  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve().then(() => undefined).then(onfulfilled, onrejected)
  }

  /** Descarta os efeitos em ordem inversa (idempotente). */
  dispose(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    this.disposed = true
    while (this.disposers.length > 0) {
      const dispose = this.disposers.pop()
      if (dispose === undefined) continue
      try {
        dispose()
      } catch {
        /* um efeito quebrado não impede os outros */
      }
    }
    return Promise.resolve()
  }
}

/** Uma requisição de `inject` aguardando as dependências. */
interface PendingInject {
  readonly deps: readonly string[]
  readonly callback: (scope: unknown) => void
  readonly fiber: FakeFiber
}

/** `true` para objeto (funções inclusive). */
function isObjectLike(value: unknown): value is Record<string, unknown> {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
}

/** Remove membros listados em `malformed` (formato `<serviço>.<membro>`). */
function stripMembers(service: Record<string, unknown>, name: string, malformed: readonly string[]): void {
  for (const entry of malformed) {
    const prefix = `${name}.`
    if (!entry.startsWith(prefix)) continue
    delete service[entry.slice(prefix.length)]
  }
}

/** Validador de id BCP 47 simplificado (o DSH exige a forma). */
const LOCALE_ID = /^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/

/** Placeholders de um template (`{nome}`). */
const PLACEHOLDER = /\{(\w+)\}/g

/**
 * Cria o contexto Cordis falso.
 * @param options - omissões, membros malformados, sessões e estado da lista.
 * @returns o contexto, os spies e os contadores de descarte.
 */
export function createFakeCtx(options: FakeCtxOptions = {}): FakeClientContext {
  const services = new Map<string, unknown>()
  const warnings: string[] = []
  const originalWarn = console.warn
  const warnSpy = (...args: unknown[]): void => { warnings.push(args.map(String).join(' ')) }
  console.warn = warnSpy
  let restored = false
  const restore = (): void => {
    if (restored) return
    restored = true
    console.warn = originalWarn
  }

  const remote = new FakeBtwRemote()
  const mounts: unknown[] = []
  let mountDisposeCount = 0
  let mountFails = false
  const invalid = (name: string): boolean => options.omit?.includes(name) === true

  const remoteService: Record<string, unknown> = {
    $mount: async (contribution: unknown): Promise<() => Promise<void>> => {
      mounts.push(contribution)
      if (mountFails) throw new Error('mount falhou')
      return async () => { mountDisposeCount += 1 }
    },
    btw: remote as unknown as BtwRemoteApi,
  }
  stripMembers(remoteService, 'remote', options.malformed ?? [])

  const registrations: FakeSlotRegistration[] = []
  let slotDisposeCount = 0
  const slotsService: Record<string, unknown> = {
    inject: (key: string, factory: () => unknown): (() => void) => {
      if (key !== 'conversation.input.dock') throw new Error(`slot "${key}" is not declared`)
      const disposeRegistration = factory()
      let disposed = false
      return () => {
        if (disposed) return
        disposed = true
        if (typeof disposeRegistration === 'function') (disposeRegistration as () => void)()
      }
    },
    register: (registerOptions: Record<string, unknown>, component: unknown): (() => void) => {
      const registration: FakeSlotRegistration = { options: registerOptions, component }
      registrations.push(registration)
      let disposed = false
      return () => {
        if (disposed) return
        disposed = true
        const index = registrations.indexOf(registration)
        if (index >= 0) registrations.splice(index, 1)
        slotDisposeCount += 1
      }
    },
  }
  stripMembers(slotsService, 'slots', options.malformed ?? [])

  const dictionaries = new Map<string, Map<string, Record<string, string>>>()
  const activeLocale = options.localeActive ?? 'en'
  let localeDisposeCount = 0
  const localeService: Record<string, unknown> = {
    register: (namespace: string, dicts: Record<string, Record<string, string>>): (() => void) => {
      const entries = Object.entries(dicts)
      for (const [locale, dictionary] of entries) {
        if (!LOCALE_ID.test(locale)) throw new Error(`locale id "${locale}" is not a BCP 47-style tag`)
        if (!isObjectLike(dictionary)) throw new Error(`locale "${locale}" do namespace "${namespace}" não é dicionário`)
      }
      const locales = new Set(entries.map(([locale]) => locale))
      if (!locales.has('en') || !locales.has('zh')) {
        throw new Error(`locale namespace "${namespace}" needs en and zh dictionaries`)
      }
      const owner = dictionaries.get(namespace) ?? new Map<string, Record<string, string>>()
      for (const [locale] of entries) {
        if (owner.has(locale)) throw new Error(`locale namespace "${namespace}" already has locale "${locale}"`)
      }
      for (const [locale, dictionary] of entries) owner.set(locale, dictionary)
      dictionaries.set(namespace, owner)
      let disposed = false
      return () => {
        if (disposed) return
        disposed = true
        let removed = false
        for (const [locale, dictionary] of entries) {
          if (owner.get(locale) === dictionary) {
            owner.delete(locale)
            removed = true
          }
        }
        if (removed) localeDisposeCount += 1
      }
    },
    bind: (namespace: string): ((key: string, params?: Record<string, unknown>) => string) => {
      return (key: string, params?: Record<string, unknown>): string => {
        const owner = dictionaries.get(namespace)
        const dictionary = owner?.get(activeLocale) ?? owner?.get('en')
        const template = dictionary?.[key]
        if (template === undefined) return key
        if (params === undefined) return template
        return template.replace(PLACEHOLDER, (match, name: string) =>
          name in params ? String(params[name]) : match)
      }
    },
  }
  stripMembers(localeService, 'locale', options.malformed ?? [])

  const listState = { ids: [...(options.list?.ids ?? [])], phase: options.list?.phase ?? 'ready' }
  const listListeners = new Set<() => void>()
  const subagentIds = new Set(options.subagentIds ?? [])
  const listService = {
    getSnapshot: (): { readonly ids: readonly string[]; readonly phase: string } => ({
      ids: [...listState.ids],
      phase: listState.phase,
    }),
    subscribe: (listener: () => void): (() => void) => {
      listListeners.add(listener)
      return () => { listListeners.delete(listener) }
    },
  }
  const sessionsService: Record<string, unknown> = options.sessions === 'bare'
    ? {}
    : {
        subagentAddress: (id: string): unknown => subagentIds.has(id) ? { kind: 'subagent', id } : undefined,
        list: listService,
      }
  stripMembers(sessionsService, 'sessions', options.malformed ?? [])

  const sources: unknown[] = []
  let sourceDisposeCount = 0
  const inputTriggersService: Record<string, unknown> = {
    registerSource: (source: unknown): (() => void) => {
      const candidate = isObjectLike(source) ? source : {}
      const trigger = candidate['trigger']
      const name = candidate['name']
      const duplicate = sources.some((registered) =>
        isObjectLike(registered) && registered['trigger'] === trigger && registered['name'] === name)
      if (duplicate) throw new Error(`slash source "${String(trigger)}${String(name)}" is already registered`)
      sources.push(source)
      let disposed = false
      return () => {
        if (disposed) return
        disposed = true
        const index = sources.indexOf(source)
        if (index >= 0) sources.splice(index, 1)
        sourceDisposeCount += 1
      }
    },
  }
  stripMembers(inputTriggersService, 'inputTriggers', options.malformed ?? [])

  const install = (name: string, service: Record<string, unknown>): void => {
    if (!invalid(name)) services.set(name, service)
  }
  install('remote', remoteService)
  install('slots', slotsService)
  install('locale', localeService)
  install('sessions', sessionsService)
  install('inputTriggers', inputTriggersService)

  /** Resolve um nome de serviço, inclusive pontuado (`remote.btw`). */
  const serviceAt = (name: string): unknown => {
    if (!name.includes('.')) return services.get(name)
    const [head, ...rest] = name.split('.')
    let value = services.get(head ?? '')
    for (const part of rest) {
      if (!isObjectLike(value)) return undefined
      value = (value as Record<string, unknown>)[part]
    }
    return value
  }

  const pending: PendingInject[] = []
  const rootDisposers: (() => void)[] = []
  let currentFrame: FakeFiber | undefined

  const effect = (body: () => () => void): (() => void) => {
    const dispose = body()
    if (typeof dispose !== 'function') throw new Error('effect body precisa devolver um disposer')
    if (currentFrame !== undefined) currentFrame.disposers.push(dispose)
    else rootDisposers.push(dispose)
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      dispose()
    }
  }

  const flushPending = (): void => {
    let progressed = true
    while (progressed) {
      progressed = false
      for (const request of [...pending]) {
        if (!request.deps.every((dep) => serviceAt(dep) !== undefined)) continue
        pending.splice(pending.indexOf(request), 1)
        currentFrame = request.fiber
        try {
          request.callback(ctxObject)
        } catch (error) {
          request.fiber.error = error
        } finally {
          currentFrame = undefined
        }
        progressed = true
      }
    }
  }

  const ctxObject = {
    get: (name: string): unknown => serviceAt(name),
    effect,
    inject: (deps: readonly string[], callback: (scope: unknown) => void): FakeFiber => {
      const fiber = new FakeFiber()
      pending.push({ deps, callback, fiber })
      flushPending()
      return fiber
    },
    get remote(): unknown { return services.get('remote') },
    get slots(): unknown { return services.get('slots') },
    get locale(): unknown { return services.get('locale') },
    get sessions(): unknown { return services.get('sessions') },
    get inputTriggers(): unknown { return services.get('inputTriggers') },
  }

  const provide = (name: string, service: unknown): void => {
    services.set(name, service)
    flushPending()
  }

  const updateList = (ids: readonly string[], phase = 'ready'): void => {
    listState.ids = [...ids]
    listState.phase = phase
    for (const listener of [...listListeners]) {
      try {
        listener()
      } catch {
        /* assinante quebrado não impede os outros */
      }
    }
  }

  return {
    ctx: ctxObject,
    warnings,
    restore,
    provide,
    updateList,
    failMount: () => { mountFails = true },
    mountDisposes: () => mountDisposeCount,
    mounts,
    remote,
    slots: {
      registrations,
      get disposed() { return slotDisposeCount },
    },
    locale: {
      dictionaries,
      get disposed() { return localeDisposeCount },
    },
    inputTriggers: {
      sources,
      get disposed() { return sourceDisposeCount },
    },
    inputTriggersService: inputTriggersService as { registerSource(source: unknown): () => void },
  }
}
