/**
 * Compatibilidade da metade CLIENT (RC-25 / ADR-11).
 *
 * O cliente do DSH **não** é um contrato estável: dos oito serviços
 * catalogados (`layout, locale, sessions, slots, theme, timer, uiWorkspace,
 * workspaces`), o plugin depende de `slots`/`locale`/`sessions` e usa também
 * `remote` e `inputTriggers`, que são contrato **entre plugins do monorepo**
 * (`pre-stable`). Regra: este módulo é o ÚNICO ponto que LÊ serviços do DSH no
 * cliente, verifica a FORMA em runtime e nunca lança; o resto do código recebe
 * um `BtwClientServices` já validado.
 *
 * Nada aqui importa tipos do DSH de propósito: os tipos são estruturais
 * mínimos, como o contrato real vive no checkout do DSH e muda entre alphas.
 */

/** Serviço `remote` (Typert) — o plugin só usa `$mount` aqui. */
export interface BtwRemoteService {
  /** Monta a contribuição Typert no fiber do chamador e devolve o disposer. */
  $mount(contribution: unknown): Promise<() => Promise<void>>
}

/** Serviço `slots` (ui-slots/ui-renderer). */
export interface BtwSlotsService {
  inject(key: string, factory: () => unknown): () => void
  register(options: Record<string, unknown>, component: unknown): unknown
}

/** Serviço `locale` (client-locale). */
export interface BtwLocaleService {
  register(namespace: string, dictionaries: Record<string, Record<string, string>>): () => void
  bind(namespace: string): (key: string, params?: Record<string, unknown>) => string
}

/** Catálogo de sessões observável (`sessions.list`). */
export interface BtwSessionList {
  getSnapshot(): { readonly ids: readonly string[]; readonly phase: string }
  subscribe(listener: () => void): () => void
}

/** Serviço `sessions` (api-session-controller). */
export interface BtwSessionsService {
  /** Presente quando a detecção de subagente no cliente está ligada. */
  subagentAddress?(id: string): unknown
  /** Presente quando o *sweep* de stores por catálogo está ligado. */
  list?: BtwSessionList
}

/** Serviço `inputTriggers` (ui-input-trigger). */
export interface BtwInputTriggersService {
  registerSource(source: unknown): () => void
}

/** Os cinco serviços que a UI do `/btw` consome, já validados. */
export interface BtwClientServices {
  remote: BtwRemoteService
  slots: BtwSlotsService
  locale: BtwLocaleService
  sessions: BtwSessionsService
  inputTriggers: BtwInputTriggersService
}

/** Resultado de {@link probeClient}: serviços válidos + diagnóstico. */
export interface ClientProbe {
  /** Só os serviços presentes E com a forma esperada. */
  services: Partial<BtwClientServices>
  /** Serviços ausentes (nome do serviço). */
  missing: readonly string[]
  /** Serviços presentes com função ausente (nome `serviço.membro`). */
  malformed: readonly string[]
  /** Ausências OPCIONAIS que desligam capacidades sem degradar a UI. */
  warnings: readonly string[]
}

/** Serviços-base: sem eles o plugin nem monta o Remote. */
export const BASE_SERVICES = ['remote', 'slots', 'locale'] as const

/** Serviços tardios: entram num segundo `ctx.inject`, sem bloquear o boot. */
export const LATE_SERVICES = ['sessions', 'inputTriggers'] as const

/** Nome de um serviço-base do plugin. */
export type BtwBaseService = (typeof BASE_SERVICES)[number]

/** Nome de um serviço tardio do plugin. */
export type BtwLateService = (typeof LATE_SERVICES)[number]

/** `true` para objetos (funções inclusive) — serviços Cordis são objetos. */
function isObjectLike(value: unknown): value is Record<string, unknown> {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
}

/** `true` quando o valor é uma função. */
function isFunction(value: unknown): value is (...args: never[]) => unknown {
  return typeof value === 'function'
}

/**
 * Lê um serviço pelo `ctx.get(name)` do Cordis **sem lançar**.
 *
 * `ctx.get` devolve `undefined` quando o serviço não foi provido; um *getter*
 * que lança ("cannot get property … without inject") conta como ausente.
 * @param ctx - contexto do cliente (aceita qualquer valor).
 * @param name - nome do serviço.
 * @returns o serviço, ou `undefined`.
 */
function readService(ctx: unknown, name: string): unknown {
  if (!isObjectLike(ctx)) return undefined
  try {
    const get = (ctx as { get?: unknown }).get
    if (typeof get !== 'function') return undefined
    return (get as (serviceName: string) => unknown).call(ctx, name)
  } catch {
    return undefined
  }
}

/** Diagnóstico parcial de um serviço. */
interface ServiceCheck {
  readonly ok: boolean
  readonly malformed: readonly string[]
  readonly warnings: readonly string[]
}

/**
 * Confere a forma de UM serviço de acordo com o seu papel.
 * @param name - nome do serviço.
 * @param value - valor lido do `ctx.get`.
 * @returns se está íntegro e o diagnóstico (malformado × aviso opcional).
 */
function checkService(name: string, value: unknown): ServiceCheck {
  const malformed: string[] = []
  const warnings: string[] = []
  if (!isObjectLike(value)) return { ok: false, malformed, warnings }
  const service = value as Record<string, unknown>
  switch (name) {
    case 'remote':
      if (!isFunction(service['$mount'])) malformed.push('remote.$mount')
      break
    case 'slots':
      if (!isFunction(service['inject'])) malformed.push('slots.inject')
      if (!isFunction(service['register'])) malformed.push('slots.register')
      break
    case 'locale':
      if (!isFunction(service['register'])) malformed.push('locale.register')
      if (!isFunction(service['bind'])) malformed.push('locale.bind')
      break
    case 'inputTriggers':
      if (!isFunction(service['registerSource'])) malformed.push('inputTriggers.registerSource')
      break
    case 'sessions': {
      const subagentAddress = service['subagentAddress']
      if (!isFunction(subagentAddress)) warnings.push('sessions.subagentAddress')
      const list = service['list']
      const listOk = isObjectLike(list) && isFunction((list as Record<string, unknown>)['getSnapshot'])
        && isFunction((list as Record<string, unknown>)['subscribe'])
      if (!listOk) warnings.push('sessions.list')
      break
    }
    default:
      break
  }
  return { ok: malformed.length === 0, malformed, warnings }
}

/**
 * Lê e valida os cinco serviços do cliente.
 * @param ctx - contexto do cliente (aceita `null`/primitivos).
 * @returns o probe; nunca lança.
 */
export function probeClient(ctx: unknown): ClientProbe {
  const services: Partial<BtwClientServices> = {}
  const missing: string[] = []
  const malformed: string[] = []
  const warnings: string[] = []
  const names: readonly string[] = [...BASE_SERVICES, ...LATE_SERVICES]
  for (const name of names) {
    const value = readService(ctx, name)
    if (value === undefined) {
      missing.push(name)
      continue
    }
    const check = checkService(name, value)
    for (const item of check.malformed) malformed.push(item)
    for (const item of check.warnings) warnings.push(item)
    if (!check.ok) continue
    switch (name) {
      case 'remote':
        services.remote = value as BtwRemoteService
        break
      case 'slots':
        services.slots = value as BtwSlotsService
        break
      case 'locale':
        services.locale = value as BtwLocaleService
        break
      case 'sessions':
        services.sessions = value as BtwSessionsService
        break
      case 'inputTriggers':
        services.inputTriggers = value as BtwInputTriggersService
        break
      default:
        break
    }
  }
  return { services, missing, malformed, warnings }
}

/**
 * `true` quando os cinco serviços estão presentes e bem formados.
 * @param probe - resultado de {@link probeClient}.
 * @returns predicado de tipo para `services` completo.
 */
export function isComplete(probe: ClientProbe): probe is ClientProbe & { services: BtwClientServices } {
  if (probe.missing.length > 0 || probe.malformed.length > 0) return false
  const services = probe.services
  return services.remote !== undefined && services.slots !== undefined && services.locale !== undefined
    && services.sessions !== undefined && services.inputTriggers !== undefined
}

/**
 * Cria o emissor de diagnóstico do plugin: **no máximo UMA linha por montagem**,
 * sempre com o prefixo `[dsh-btw] ` e sem dados de sessão (nem a pergunta).
 * @param sink - destino da linha (padrão `console.warn`).
 * @returns a função que emite a linha única.
 */
export function createWarner(sink: (line: string) => void = (line) => { console.warn(line) }): (message: string) => void {
  let used = false
  return (message: string): void => {
    if (used) return
    used = true
    try {
      sink(`[dsh-btw] ${message}`)
    } catch {
      /* um sink que lança não pode derrubar a montagem */
    }
  }
}
