/**
 * Stub AMBIENTE do protocolo Typert para o PROGRAMA DE ANÁLISE do gerador
 * (Plano A do ADR-02, seam medido no spike F0-07 — ver
 * `docs/spikes/typert-out-of-tree.md`, "Instruções para F2-01" item 2).
 *
 * Por que existe: `analyzer.ts:2084-2099` (`isTypeMetaSymbol`) só reconhece
 * `Remote`/`RemoteScope`/`TypertRemoteService` quando o símbolo declarado está
 * (a) num pacote do workspace chamado `@deepseek-ai/dsh-typert-protocol` **ou**
 * (b) dentro de um `declare module '@deepseek-ai/dsh-typert-protocol'`
 * ambiente do workspace. A resolução pelo `node_modules` (o protocolo real do
 * checkout) NÃO conta — medido no spike.
 *
 * O molde é `packages/typert/generator/tests/fixtures/remote-model/
 * typert-protocol.d.ts`, acrescido de `RemoteError`/`RemoteErrorDetailsMap`.
 * O pacote INSTALADO continua importando o protocolo real: este stub só entra
 * no programa de análise do workspace efêmero (`.artifacts/typert-ws/`).
 * Mantenha-o em sincronia com o protocolo do checkout; o `pnpm run
 * check:typert` falha cedo se a geração mudar.
 */
declare module '@deepseek-ai/dsh-typert-protocol' {
  export interface TypertLookup<Host, Wire> {
    readonly host: Host
    readonly wire: Wire
  }

  export interface TypertContext<Wire> {
    readonly wire: Wire
  }

  export interface TypertLookupMap {}
  export interface TypertContextMap {}
  export interface TypertRemoteMap {}
  export interface TypertRemoteScopeMap {}

  export interface RemoteFailure {
    readonly code: string
    readonly message: string
    readonly details: object
  }

  export type RemoteResult<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: RemoteFailure }

  export type RemoteDecoded<Value> = Value extends Uint8Array ? Uint8Array<ArrayBuffer>
    : Value extends string | number | boolean | bigint | symbol ? Value
      : Value extends object ? { [Key in keyof Value]: RemoteDecoded<Value[Key]> } : Value

  export type TypertRemoteNamespace<Namespace extends string> = {
    [Endpoint in keyof TypertRemoteMap as Endpoint extends `${Namespace}/${infer Method}`
      ? Method
      : never]: TypertRemoteMap[Endpoint]
  }

  export interface TypertRemoteNamespaceMap {}
  export interface TypertClientRemote extends TypertRemoteNamespaceMap {}

  export interface TypertRemoteValue<Value = unknown> {
    readonly create: () => { parse(value: unknown): Value }
    readonly description?: string
    readonly jsonSchema?: Readonly<Record<string, unknown>>
    readonly jsonSchemaError?: string
  }

  export type TypertCodec<Value = unknown> =
    | TypertRemoteValue<Value> & {
      readonly mode: 'strict'
      readonly typeSymbol: string
      readonly decode?: (value: unknown) => unknown
      readonly encode?: (value: unknown, writeBytes: (bytes: Uint8Array, path: readonly (string | number)[]) => null) => unknown
    }
    | { readonly mode: 'src-json' }

  export interface InvocationParameterDescriptor {
    readonly name: string
    readonly wire: string
    readonly source: 'json' | 'lookup'
    readonly lookup?: string
    readonly acceptsUndefined?: true
    readonly description?: string
    readonly codec: TypertCodec
  }

  export interface InvocationDescriptor {
    readonly id: string
    readonly service: string
    readonly namespace: string
    readonly method: string
    readonly implementation?: string
    readonly mode?: 'stream'
    readonly invocation:
      | { readonly kind: 'direct' }
      | { readonly kind: 'context'; readonly context: string; readonly wire: string; readonly codec: TypertCodec }
    readonly scope?: { readonly context: string; readonly wire: string }
    readonly parameters: readonly InvocationParameterDescriptor[]
    readonly uplink?: { readonly codec: TypertCodec }
    readonly cancellation?: { readonly parameter: 'signal' }
    readonly result: TypertCodec
    readonly description?: string
    readonly sourceLocation?: { readonly file: string; readonly line: number; readonly column: number }
  }

  export interface TypertRemoteInputOptions {
    readonly strict?: boolean
  }

  export type TypertRemoteMethod<Input extends object, Output, Mode extends 'unary' | 'stream' = 'unary', Uplink = never, DecodedOutput = Output> =
    Omit<InvocationDescriptor, 'mode' | 'invocation' | 'result'>
    & (Mode extends 'stream' ? { readonly mode: 'stream' } : { readonly mode?: never }) & {
      readonly invocation: { readonly kind: 'direct' }
      input(options?: TypertRemoteInputOptions): TypertRemoteValue<Input>
      readonly result: Extract<TypertCodec<Output>, { readonly mode: 'strict' }>
      invoke(remote: TypertClientRemote, input: Input, signal?: AbortSignal): Mode extends 'stream'
        ? RemoteStreamHandle<Output, Uplink> : Promise<RemoteResult<DecodedOutput>>
    }

  export interface TypertRemoteContribution {
    readonly package: string
    readonly descriptors: readonly InvocationDescriptor[]
  }

  export interface TypertRemoteInfo<Methods extends Readonly<Record<string,
    TypertRemoteMethod<object, unknown> | TypertRemoteMethod<object, unknown, 'stream', unknown>
  >> = Readonly<Record<string, TypertRemoteMethod<object, unknown> | TypertRemoteMethod<object, unknown, 'stream', unknown>>>>
    extends TypertRemoteContribution {
    readonly methods: Methods
  }

  export type RemoteStream<Out, In = never> = AsyncIterable<Out> & { readonly uplinkItem?: In }

  export interface RemoteStreamHandle<Out, In> extends AsyncIterable<Out> {
    send(item: In): void
    end(): void
    dispose(): void
  }

  export abstract class TypertRemoteService {
    /** Contexto Cordis de propriedade do serviço (a classe real herda de `Service`). */
    protected ctx: unknown
    readonly typertRemote: {
      readonly service: TypertRemoteService
      readonly serviceKey: string
      readonly namespace: string
    }
    protected constructor(
      ctx: unknown,
      serviceKey: string,
      options?: { readonly namespace?: string },
    )
  }

  export function bindTypertRemote<Service extends object>(
    service: Service,
    serviceKey: string,
    options?: { readonly namespace?: string },
  ): { readonly service: Service; readonly serviceKey: string; readonly namespace: string }

  export function Remote<This extends object, Args extends unknown[], Result>(
    method: (this: This, ...args: Args) => Result,
    context: ClassMethodDecoratorContext<This, (this: This, ...args: Args) => Result>,
  ): void

  export function Remote(option: string | { readonly mode?: 'stream'; readonly name?: string; readonly resources?: object }):
  <This extends object, Args extends unknown[], Result>(
    method: (this: This, ...args: Args) => Result,
    context: ClassMethodDecoratorContext<This, (this: This, ...args: Args) => Result>,
  ) => void

  export function RemoteScope(
    key: Extract<keyof TypertContextMap, string>,
    option?: string | { readonly name?: string; readonly resources?: object },
  ):
  <This extends object, Args extends unknown[], Result>(
    method: (this: This, ...args: Args) => Result,
    context: ClassMethodDecoratorContext<This, (this: This, ...args: Args) => Result>,
  ) => void

  /** Detalhes tipados por código de erro (o serviço faz merge por declaração). */
  export interface RemoteErrorDetailsMap {}

  /** Um erro de Remote: código estável + detalhes tipados. */
  export class RemoteError<Code extends string = string> extends Error {
    constructor(code: Code, message: string, details?: object, options?: ErrorOptions)
    readonly code: Code
    readonly details: object
  }

  /** Identificação estrutural de um RemoteError vindo de outro realm. */
  export function remoteErrorOf(value: unknown): RemoteFailure | undefined
}
