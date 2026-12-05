window.__ModuleLoader__.load({ id: "dsh-btw-sidecar", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
// \0rolldown/runtime.js
var __defProp = Object.defineProperty;
var __exportAll = (all, no_symbols) => {
	let target = {};
	for (var name in all) {
		__defProp(target, name, {
			get: all[name],
			enumerable: true
		});
	}
	if (!no_symbols) {
		__defProp(target, Symbol.toStringTag, { value: "Module" });
	}
	return target;
};

let zod = require("zod");
let react = require("react");
let react_jsx_runtime = require("react/jsx-runtime");

// lib/typert.remote-info.js
function createTypertRemoteInfo(spec, zod) {
	return new RemoteInfo(spec, zod);
}
var RemoteInfo = class {
	spec;
	zod;
	index;
	constructor(spec, zod) {
		this.spec = spec;
		this.zod = zod;
	}
	get package() {
		return this.spec.package;
	}
	get descriptors() {
		return this.resolve().descriptors;
	}
	get methods() {
		return this.resolve().methods;
	}
	resolve() {
		if (this.index !== void 0) return this.index;
		const zod = this.zod;
		const descriptors = [];
		const methods = Object.create(null);
		for (const [endpoint, definition] of Object.entries(this.spec.methods)) {
			const separator = endpoint.indexOf("/");
			const namespace = endpoint.slice(0, separator);
			const method = endpoint.slice(separator + 1);
			const parameters = definition.parameters.map((parameter) => ({
				...parameter,
				wire: parameter.wire ?? parameter.name
			}));
			const descriptor = {
				...definition,
				id: `${this.spec.package}#${endpoint}`,
				namespace,
				method,
				parameters,
				result: definition.result.description === void 0 ? definition.result : new ResultValue(definition.result)
			};
			if (definition.invocation.kind === "direct") {
				const inputs = [];
				methods[endpoint] = Object.assign(descriptor, {
					input(options) {
						const strict = options?.strict === true;
						return inputs[strict ? 1 : 0] ??= new NamedInput(parameters, strict, zod);
					},
					invoke(remote, input, signal) {
						const named = input;
						const values = parameters.map((parameter) => named[parameter.wire]);
						if (definition.cancellation !== void 0) values.push(signal);
						const receiver = Reflect.get(remote, namespace);
						return Reflect.get(receiver, method).apply(receiver, values);
					}
				});
			}
			descriptors.push(descriptor);
		}
		return this.index = {
			descriptors,
			methods
		};
	}
};
function optional(parameter) {
	return parameter.source === "json" && parameter.acceptsUndefined === true;
}
var NamedInput = class {
	parameters;
	strict;
	zod;
	schema;
	projection;
	constructor(parameters, strict, zod) {
		this.parameters = parameters;
		this.strict = strict;
		this.zod = zod;
	}
	codec(parameter) {
		return this.strict ? parameter.strictCodec : parameter.codec;
	}
	create = () => this.schema ??= this.zod.strictObject(Object.fromEntries(this.parameters.map((parameter) => {
		const value = this.codec(parameter).create();
		return [parameter.wire, optional(parameter) ? value.optional() : value.nonoptional()];
	})));
	get jsonSchema() {
		return this.project().jsonSchema;
	}
	get jsonSchemaError() {
		return this.project().jsonSchemaError;
	}
	project() {
		if (this.projection !== void 0) return this.projection;
		const unavailable = this.parameters.find((parameter) => this.codec(parameter).jsonSchema === void 0);
		if (unavailable !== void 0) return this.projection = { jsonSchemaError: this.codec(unavailable).jsonSchemaError ?? `No JSON Schema for parameter ${unavailable.wire}` };
		return this.projection = { jsonSchema: {
			type: "object",
			properties: Object.fromEntries(this.parameters.map((parameter) => [parameter.wire, {
				...this.codec(parameter).jsonSchema,
				...parameter.description === void 0 ? {} : { description: parameter.description }
			}])),
			required: this.parameters.filter((parameter) => !optional(parameter)).map((parameter) => parameter.wire),
			additionalProperties: false
		} };
	}
};
var ResultValue = class {
	spec;
	projection;
	constructor(spec) {
		this.spec = spec;
	}
	get mode() {
		return this.spec.mode;
	}
	get typeSymbol() {
		return this.spec.typeSymbol;
	}
	get create() {
		return this.spec.create;
	}
	get decode() {
		return this.spec.decode;
	}
	get encode() {
		return this.spec.encode;
	}
	get description() {
		return this.spec.description;
	}
	get jsonSchemaError() {
		return this.spec.jsonSchemaError;
	}
	get jsonSchema() {
		if (this.projection === void 0) {
			const schema = this.spec.jsonSchema;
			this.projection = { value: schema === void 0 ? void 0 : {
				...schema,
				description: this.spec.description
			} };
		}
		return this.projection.value;
	}
};

// lib/typert.remote-client.js
let dsh_btw_sidecar_btw_cancel_parameter_0$schema$value;
const dsh_btw_sidecar_btw_cancel_parameter_0$schema = () => dsh_btw_sidecar_btw_cancel_parameter_0$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_cancel_parameter_1$schema$value;
const dsh_btw_sidecar_btw_cancel_parameter_1$schema = () => dsh_btw_sidecar_btw_cancel_parameter_1$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_cancel_result$schema$value;
const dsh_btw_sidecar_btw_cancel_result$schema = () => dsh_btw_sidecar_btw_cancel_result$schema$value ??= zod.z.boolean();
let dsh_btw_sidecar_btw_clear_parameter_0$schema$value;
const dsh_btw_sidecar_btw_clear_parameter_0$schema = () => dsh_btw_sidecar_btw_clear_parameter_0$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_clear_result$schema$value;
const dsh_btw_sidecar_btw_clear_result$schema = () => dsh_btw_sidecar_btw_clear_result$schema$value ??= zod.z.void();
let dsh_btw_sidecar_btw_list_parameter_0$schema$value;
const dsh_btw_sidecar_btw_list_parameter_0$schema = () => dsh_btw_sidecar_btw_list_parameter_0$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_list_result$schema$value;
const dsh_btw_sidecar_btw_list_result$schema = () => dsh_btw_sidecar_btw_list_result$schema$value ??= zod.z.array(zod.z.object({
	"id": zod.z.string().readonly(),
	"question": zod.z.string().readonly(),
	"answer": zod.z.string().readonly(),
	"reasoning": zod.z.union([zod.z.undefined(), zod.z.string()]).readonly().optional(),
	"at": zod.z.string().readonly(),
	"usage": zod.z.union([zod.z.undefined(), zod.z.object({
		"inputTokens": zod.z.number().readonly(),
		"cacheReadTokens": zod.z.number().readonly(),
		"cacheWriteTokens": zod.z.number().readonly(),
		"outputTokens": zod.z.number().readonly(),
		"cacheHitRatio": zod.z.union([zod.z.literal(null), zod.z.number()]).readonly(),
		"costUsd": zod.z.union([zod.z.literal(null), zod.z.number()]).readonly()
	})]).readonly().optional(),
	"degraded": zod.z.union([
		zod.z.undefined(),
		zod.z.literal("tool-call-attempt"),
		zod.z.literal("max-tokens")
	]).readonly().optional(),
	"openTurn": zod.z.boolean().readonly()
}));
let dsh_btw_sidecar_btw_promote_parameter_0$schema$value;
const dsh_btw_sidecar_btw_promote_parameter_0$schema = () => dsh_btw_sidecar_btw_promote_parameter_0$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_promote_parameter_1$schema$value;
const dsh_btw_sidecar_btw_promote_parameter_1$schema = () => dsh_btw_sidecar_btw_promote_parameter_1$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_promote_result$schema$value;
const dsh_btw_sidecar_btw_promote_result$schema = () => dsh_btw_sidecar_btw_promote_result$schema$value ??= zod.z.object({
	"childId": zod.z.string().readonly(),
	"name": zod.z.string().readonly()
});
let dsh_btw_sidecar_btw_start_parameter_0$schema$value;
const dsh_btw_sidecar_btw_start_parameter_0$schema = () => dsh_btw_sidecar_btw_start_parameter_0$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_start_parameter_1$schema$value;
const dsh_btw_sidecar_btw_start_parameter_1$schema = () => dsh_btw_sidecar_btw_start_parameter_1$schema$value ??= zod.z.object({
	"question": zod.z.string().readonly(),
	"clientRequestId": zod.z.string().readonly()
});
let dsh_btw_sidecar_btw_start_result$schema$value;
const dsh_btw_sidecar_btw_start_result$schema = () => dsh_btw_sidecar_btw_start_result$schema$value ??= zod.z.object({
	"exchangeId": zod.z.string().readonly(),
	"route": zod.z.object({
		"provider": zod.z.string().readonly(),
		"model": zod.z.string().readonly(),
		"effort": zod.z.union([zod.z.undefined(), zod.z.string()]).readonly().optional()
	}).readonly(),
	"openTurn": zod.z.boolean().readonly()
});
let dsh_btw_sidecar_btw_status_parameter_0$schema$value;
const dsh_btw_sidecar_btw_status_parameter_0$schema = () => dsh_btw_sidecar_btw_status_parameter_0$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_status_result$schema$value;
const dsh_btw_sidecar_btw_status_result$schema = () => dsh_btw_sidecar_btw_status_result$schema$value ??= zod.z.object({
	"enabled": zod.z.boolean().readonly(),
	"compat": zod.z.union([zod.z.literal("degraded"), zod.z.literal("ok")]).readonly(),
	"busy": zod.z.boolean().readonly(),
	"persistence": zod.z.union([
		zod.z.literal("memory"),
		zod.z.literal("none"),
		zod.z.literal("private-jsonl")
	]).readonly(),
	"promotion": zod.z.union([zod.z.literal("available"), zod.z.literal("unavailable")]).readonly(),
	"history": zod.z.union([zod.z.undefined(), zod.z.object({ "max": zod.z.number().readonly().describe("Número máximo de trocas retidas por sessão (`config.history.maxExchanges`).") })]).readonly().optional(),
	"promotionDelivery": zod.z.union([
		zod.z.undefined(),
		zod.z.literal("parent"),
		zod.z.literal("caller")
	]).readonly().optional(),
	"providerPolicy": zod.z.union([zod.z.undefined(), zod.z.object({ "toolChoice": zod.z.union([
		zod.z.literal("unavailable"),
		zod.z.literal("off"),
		zod.z.literal("active")
	]).readonly().describe("Estado do opt-in experimental (`off` | `active` | `unavailable`).") })]).readonly().optional().describe("Estado do opt-in de `tool_choice` por rota (F4-02; aditivo e opcional).")
});
let dsh_btw_sidecar_btw_watch_parameter_0$schema$value;
const dsh_btw_sidecar_btw_watch_parameter_0$schema = () => dsh_btw_sidecar_btw_watch_parameter_0$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_watch_parameter_1$schema$value;
const dsh_btw_sidecar_btw_watch_parameter_1$schema = () => dsh_btw_sidecar_btw_watch_parameter_1$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_watch_result$schema$value;
const dsh_btw_sidecar_btw_watch_result$schema = () => dsh_btw_sidecar_btw_watch_result$schema$value ??= zod.z.union([
	zod.z.object({
		"kind": zod.z.literal("accepted").readonly(),
		"exchangeId": zod.z.string().readonly(),
		"openTurn": zod.z.boolean().readonly(),
		"route": zod.z.object({
			"provider": zod.z.string().readonly(),
			"model": zod.z.string().readonly(),
			"effort": zod.z.union([zod.z.undefined(), zod.z.string()]).readonly().optional()
		}).readonly()
	}),
	zod.z.object({
		"kind": zod.z.literal("status").readonly(),
		"state": zod.z.union([
			zod.z.literal("retrying"),
			zod.z.literal("queued"),
			zod.z.literal("waiting")
		]).readonly(),
		"attempt": zod.z.union([zod.z.undefined(), zod.z.number()]).readonly().optional().describe("Número da repetição (1 = 1.º retry); ausente em `queued`/`waiting`."),
		"maxAttempts": zod.z.union([zod.z.undefined(), zod.z.number()]).readonly().optional().describe("Repetições efetivas (teto próprio da F1-08 aplicado); ausente fora de `retrying`."),
		"retryAfterMs": zod.z.union([zod.z.undefined(), zod.z.number()]).readonly().optional().describe("Espera REAL decidida para a repetição, em ms."),
		"position": zod.z.union([zod.z.undefined(), zod.z.number()]).readonly().optional().describe("Posição 1-based na fila (`queued`); reservado."),
		"elapsedMs": zod.z.union([zod.z.undefined(), zod.z.number()]).readonly().optional().describe("Silêncio observado até agora em ms (`waiting`)."),
		"reason": zod.z.union([
			zod.z.undefined(),
			zod.z.literal("rate-limit"),
			zod.z.literal("quota"),
			zod.z.literal("overloaded"),
			zod.z.literal("gateway-timeout"),
			zod.z.literal("server-error"),
			zod.z.literal("timeout"),
			zod.z.literal("first-chunk-timeout"),
			zod.z.literal("network"),
			zod.z.literal("auth"),
			zod.z.literal("invalid-request"),
			zod.z.literal("context-window"),
			zod.z.literal("empty-response"),
			zod.z.literal("stream-closed"),
			zod.z.literal("http-error"),
			zod.z.literal("unknown")
		]).readonly().optional().describe("Motivo estável da falha que motivou a espera."),
		"httpStatus": zod.z.union([zod.z.undefined(), zod.z.number()]).readonly().optional().describe("Status HTTP observado na falha que motivou a espera.")
	}),
	zod.z.object({
		"kind": zod.z.literal("reasoning-delta").readonly(),
		"text": zod.z.string().readonly()
	}),
	zod.z.object({
		"kind": zod.z.literal("text-delta").readonly(),
		"text": zod.z.string().readonly()
	}),
	zod.z.object({
		"kind": zod.z.literal("degraded").readonly(),
		"reason": zod.z.union([zod.z.literal("tool-call-attempt"), zod.z.literal("max-tokens")]).readonly()
	}),
	zod.z.object({
		"kind": zod.z.literal("usage").readonly(),
		"usage": zod.z.object({
			"inputTokens": zod.z.number().readonly(),
			"cacheReadTokens": zod.z.number().readonly(),
			"cacheWriteTokens": zod.z.number().readonly(),
			"outputTokens": zod.z.number().readonly(),
			"cacheHitRatio": zod.z.union([zod.z.literal(null), zod.z.number()]).readonly(),
			"costUsd": zod.z.union([zod.z.literal(null), zod.z.number()]).readonly()
		}).readonly()
	}),
	zod.z.object({
		"kind": zod.z.literal("done").readonly(),
		"exchange": zod.z.object({
			"id": zod.z.string().readonly(),
			"question": zod.z.string().readonly(),
			"answer": zod.z.string().readonly(),
			"reasoning": zod.z.union([zod.z.undefined(), zod.z.string()]).readonly().optional(),
			"at": zod.z.string().readonly(),
			"usage": zod.z.union([zod.z.undefined(), zod.z.object({
				"inputTokens": zod.z.number().readonly(),
				"cacheReadTokens": zod.z.number().readonly(),
				"cacheWriteTokens": zod.z.number().readonly(),
				"outputTokens": zod.z.number().readonly(),
				"cacheHitRatio": zod.z.union([zod.z.literal(null), zod.z.number()]).readonly(),
				"costUsd": zod.z.union([zod.z.literal(null), zod.z.number()]).readonly()
			})]).readonly().optional(),
			"degraded": zod.z.union([
				zod.z.undefined(),
				zod.z.literal("tool-call-attempt"),
				zod.z.literal("max-tokens")
			]).readonly().optional(),
			"openTurn": zod.z.boolean().readonly()
		}).readonly()
	}),
	zod.z.object({
		"kind": zod.z.literal("error").readonly(),
		"code": zod.z.union([
			zod.z.literal("btw/no-header"),
			zod.z.literal("btw/subagent-unsupported"),
			zod.z.literal("btw/busy"),
			zod.z.literal("btw/too-long"),
			zod.z.literal("btw/aborted"),
			zod.z.literal("btw/provider"),
			zod.z.literal("btw/invalid-request"),
			zod.z.literal("btw/compat"),
			zod.z.literal("btw/disabled"),
			zod.z.literal("btw/internal")
		]).readonly(),
		"message": zod.z.string().readonly(),
		"retryable": zod.z.boolean().readonly(),
		"reason": zod.z.union([
			zod.z.undefined(),
			zod.z.literal("rate-limit"),
			zod.z.literal("quota"),
			zod.z.literal("overloaded"),
			zod.z.literal("gateway-timeout"),
			zod.z.literal("server-error"),
			zod.z.literal("timeout"),
			zod.z.literal("first-chunk-timeout"),
			zod.z.literal("network"),
			zod.z.literal("auth"),
			zod.z.literal("invalid-request"),
			zod.z.literal("context-window"),
			zod.z.literal("empty-response"),
			zod.z.literal("stream-closed"),
			zod.z.literal("http-error"),
			zod.z.literal("unknown")
		]).readonly().optional().describe("Motivo estável (F4-03); aditivo e opcional — um Host antigo não o envia."),
		"httpStatus": zod.z.union([zod.z.undefined(), zod.z.number()]).readonly().optional().describe("Status HTTP observado, quando houver."),
		"retryAfterMs": zod.z.union([zod.z.undefined(), zod.z.number()]).readonly().optional().describe("`Retry-After` do provedor em ms, quando a UI deve mostrá-lo.")
	})
]);
let dsh_btw_sidecar_btw_cancel_parameter_0_strict$schema$value;
const dsh_btw_sidecar_btw_cancel_parameter_0_strict$schema = () => dsh_btw_sidecar_btw_cancel_parameter_0_strict$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_cancel_parameter_1_strict$schema$value;
const dsh_btw_sidecar_btw_cancel_parameter_1_strict$schema = () => dsh_btw_sidecar_btw_cancel_parameter_1_strict$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_clear_parameter_0_strict$schema$value;
const dsh_btw_sidecar_btw_clear_parameter_0_strict$schema = () => dsh_btw_sidecar_btw_clear_parameter_0_strict$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_list_parameter_0_strict$schema$value;
const dsh_btw_sidecar_btw_list_parameter_0_strict$schema = () => dsh_btw_sidecar_btw_list_parameter_0_strict$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_promote_parameter_0_strict$schema$value;
const dsh_btw_sidecar_btw_promote_parameter_0_strict$schema = () => dsh_btw_sidecar_btw_promote_parameter_0_strict$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_promote_parameter_1_strict$schema$value;
const dsh_btw_sidecar_btw_promote_parameter_1_strict$schema = () => dsh_btw_sidecar_btw_promote_parameter_1_strict$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_start_parameter_0_strict$schema$value;
const dsh_btw_sidecar_btw_start_parameter_0_strict$schema = () => dsh_btw_sidecar_btw_start_parameter_0_strict$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_start_parameter_1_strict$schema$value;
const dsh_btw_sidecar_btw_start_parameter_1_strict$schema = () => dsh_btw_sidecar_btw_start_parameter_1_strict$schema$value ??= zod.z.strictObject({
	"question": zod.z.string().readonly(),
	"clientRequestId": zod.z.string().readonly()
});
let dsh_btw_sidecar_btw_status_parameter_0_strict$schema$value;
const dsh_btw_sidecar_btw_status_parameter_0_strict$schema = () => dsh_btw_sidecar_btw_status_parameter_0_strict$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_watch_parameter_0_strict$schema$value;
const dsh_btw_sidecar_btw_watch_parameter_0_strict$schema = () => dsh_btw_sidecar_btw_watch_parameter_0_strict$schema$value ??= zod.z.string();
let dsh_btw_sidecar_btw_watch_parameter_1_strict$schema$value;
const dsh_btw_sidecar_btw_watch_parameter_1_strict$schema = () => dsh_btw_sidecar_btw_watch_parameter_1_strict$schema$value ??= zod.z.string();
const TYPERT_REMOTE = createTypertRemoteInfo({
	package: "dsh-btw-sidecar",
	methods: {
		"btw/cancel": {
			service: "btw",
			description: "Aborta a troca e libera o buffer (`false` se não existia).",
			invocation: { kind: "direct" },
			parameters: [{
				name: "sessionId",
				source: "json",
				codec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/cancel:sessionId",
					create: dsh_btw_sidecar_btw_cancel_parameter_0$schema,
					jsonSchema: { "type": "string" }
				},
				strictCodec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/cancel:sessionId",
					create: dsh_btw_sidecar_btw_cancel_parameter_0_strict$schema,
					jsonSchema: { "type": "string" }
				}
			}, {
				name: "exchangeId",
				source: "json",
				codec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/cancel:exchangeId",
					create: dsh_btw_sidecar_btw_cancel_parameter_1$schema,
					jsonSchema: { "type": "string" }
				},
				strictCodec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/cancel:exchangeId",
					create: dsh_btw_sidecar_btw_cancel_parameter_1_strict$schema,
					jsonSchema: { "type": "string" }
				}
			}],
			result: {
				mode: "strict",
				typeSymbol: "dsh-btw-sidecar#btw/cancel:result",
				create: dsh_btw_sidecar_btw_cancel_result$schema,
				jsonSchema: { "type": "boolean" }
			},
			sourceLocation: {
				"file": "packages/dsh-btw-sidecar/src/index.ts",
				"line": 420,
				"column": 3
			}
		},
		"btw/clear": {
			service: "btw",
			description: "Descarta o fio da sessão — nome de fio `clear` (API pública síncrona).",
			implementation: "remoteClear",
			invocation: { kind: "direct" },
			parameters: [{
				name: "sessionId",
				source: "json",
				codec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/clear:sessionId",
					create: dsh_btw_sidecar_btw_clear_parameter_0$schema,
					jsonSchema: { "type": "string" }
				},
				strictCodec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/clear:sessionId",
					create: dsh_btw_sidecar_btw_clear_parameter_0_strict$schema,
					jsonSchema: { "type": "string" }
				}
			}],
			result: {
				mode: "strict",
				typeSymbol: "dsh-btw-sidecar#btw/clear:result",
				create: dsh_btw_sidecar_btw_clear_result$schema,
				jsonSchemaError: "typert tool schema: unsupported void value"
			},
			sourceLocation: {
				"file": "packages/dsh-btw-sidecar/src/index.ts",
				"line": 435,
				"column": 3
			}
		},
		"btw/list": {
			service: "btw",
			description: "Trocas guardadas da sessão (fio da F3-01) — nome de FIO `list`. O nome TS difere do de fio porque `list` é a API pública síncrona (F4-01).",
			implementation: "remoteList",
			invocation: { kind: "direct" },
			parameters: [{
				name: "sessionId",
				source: "json",
				codec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/list:sessionId",
					create: dsh_btw_sidecar_btw_list_parameter_0$schema,
					jsonSchema: { "type": "string" }
				},
				strictCodec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/list:sessionId",
					create: dsh_btw_sidecar_btw_list_parameter_0_strict$schema,
					jsonSchema: { "type": "string" }
				}
			}],
			result: {
				mode: "strict",
				typeSymbol: "dsh-btw-sidecar#btw/list:result",
				create: dsh_btw_sidecar_btw_list_result$schema,
				jsonSchema: {
					"type": "array",
					"items": {
						"type": "object",
						"properties": {
							"id": { "type": "string" },
							"question": { "type": "string" },
							"answer": { "type": "string" },
							"reasoning": { "type": "string" },
							"at": { "type": "string" },
							"usage": {
								"type": "object",
								"properties": {
									"inputTokens": { "type": "number" },
									"cacheReadTokens": { "type": "number" },
									"cacheWriteTokens": { "type": "number" },
									"outputTokens": { "type": "number" },
									"cacheHitRatio": { "oneOf": [{
										"type": "null",
										"const": null
									}, { "type": "number" }] },
									"costUsd": { "oneOf": [{
										"type": "null",
										"const": null
									}, { "type": "number" }] }
								},
								"required": [
									"inputTokens",
									"cacheReadTokens",
									"cacheWriteTokens",
									"outputTokens",
									"cacheHitRatio",
									"costUsd"
								],
								"additionalProperties": true
							},
							"degraded": {
								"type": "string",
								"enum": ["tool-call-attempt", "max-tokens"]
							},
							"openTurn": { "type": "boolean" }
						},
						"required": [
							"id",
							"question",
							"answer",
							"at",
							"openTurn"
						],
						"additionalProperties": true
					}
				}
			},
			sourceLocation: {
				"file": "packages/dsh-btw-sidecar/src/index.ts",
				"line": 429,
				"column": 3
			}
		},
		"btw/promote": {
			service: "btw",
			description: "Promoção `f` pelo fio — nome de fio `promote` (API pública homônima).",
			implementation: "remotePromote",
			invocation: { kind: "direct" },
			parameters: [{
				name: "sessionId",
				source: "json",
				codec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/promote:sessionId",
					create: dsh_btw_sidecar_btw_promote_parameter_0$schema,
					jsonSchema: { "type": "string" }
				},
				strictCodec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/promote:sessionId",
					create: dsh_btw_sidecar_btw_promote_parameter_0_strict$schema,
					jsonSchema: { "type": "string" }
				}
			}, {
				name: "exchangeId",
				source: "json",
				codec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/promote:exchangeId",
					create: dsh_btw_sidecar_btw_promote_parameter_1$schema,
					jsonSchema: { "type": "string" }
				},
				strictCodec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/promote:exchangeId",
					create: dsh_btw_sidecar_btw_promote_parameter_1_strict$schema,
					jsonSchema: { "type": "string" }
				}
			}],
			result: {
				mode: "strict",
				typeSymbol: "dsh-btw-sidecar/types#BtwPromoteReceipt",
				create: dsh_btw_sidecar_btw_promote_result$schema,
				jsonSchema: {
					"type": "object",
					"properties": {
						"childId": { "type": "string" },
						"name": { "type": "string" }
					},
					"required": ["childId", "name"],
					"additionalProperties": true
				}
			},
			sourceLocation: {
				"file": "packages/dsh-btw-sidecar/src/index.ts",
				"line": 450,
				"column": 3
			}
		},
		"btw/start": {
			service: "btw",
			description: "Abre a troca em segundo plano e devolve o ACK (transporte `(b)`).",
			invocation: { kind: "direct" },
			parameters: [{
				name: "sessionId",
				source: "json",
				codec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/start:sessionId",
					create: dsh_btw_sidecar_btw_start_parameter_0$schema,
					jsonSchema: { "type": "string" }
				},
				strictCodec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/start:sessionId",
					create: dsh_btw_sidecar_btw_start_parameter_0_strict$schema,
					jsonSchema: { "type": "string" }
				}
			}, {
				name: "request",
				source: "json",
				codec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar/types#BtwAskRequest",
					create: dsh_btw_sidecar_btw_start_parameter_1$schema,
					jsonSchema: {
						"type": "object",
						"properties": {
							"question": { "type": "string" },
							"clientRequestId": { "type": "string" }
						},
						"required": ["question", "clientRequestId"],
						"additionalProperties": true
					}
				},
				strictCodec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar/types#BtwAskRequest",
					create: dsh_btw_sidecar_btw_start_parameter_1_strict$schema,
					jsonSchema: {
						"type": "object",
						"properties": {
							"question": { "type": "string" },
							"clientRequestId": { "type": "string" }
						},
						"required": ["question", "clientRequestId"],
						"additionalProperties": false
					}
				}
			}],
			result: {
				mode: "strict",
				typeSymbol: "dsh-btw-sidecar/types#BtwStartResult",
				create: dsh_btw_sidecar_btw_start_result$schema,
				jsonSchema: {
					"type": "object",
					"properties": {
						"exchangeId": { "type": "string" },
						"route": {
							"type": "object",
							"properties": {
								"provider": { "type": "string" },
								"model": { "type": "string" },
								"effort": { "type": "string" }
							},
							"required": ["provider", "model"],
							"additionalProperties": true
						},
						"openTurn": { "type": "boolean" }
					},
					"required": [
						"exchangeId",
						"route",
						"openTurn"
					],
					"additionalProperties": true
				}
			},
			sourceLocation: {
				"file": "packages/dsh-btw-sidecar/src/index.ts",
				"line": 408,
				"column": 3
			}
		},
		"btw/status": {
			service: "btw",
			description: "Estado observável do serviço no FIO (`BtwStatus` sem os campos públicos) — nome de fio `status`.",
			implementation: "remoteStatus",
			invocation: { kind: "direct" },
			parameters: [{
				name: "sessionId",
				source: "json",
				codec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/status:sessionId",
					create: dsh_btw_sidecar_btw_status_parameter_0$schema,
					jsonSchema: { "type": "string" }
				},
				strictCodec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/status:sessionId",
					create: dsh_btw_sidecar_btw_status_parameter_0_strict$schema,
					jsonSchema: { "type": "string" }
				}
			}],
			result: {
				mode: "strict",
				typeSymbol: "dsh-btw-sidecar/types#BtwStatus",
				create: dsh_btw_sidecar_btw_status_result$schema,
				jsonSchema: {
					"type": "object",
					"properties": {
						"enabled": { "type": "boolean" },
						"compat": {
							"type": "string",
							"enum": ["degraded", "ok"]
						},
						"busy": { "type": "boolean" },
						"persistence": {
							"type": "string",
							"enum": [
								"memory",
								"none",
								"private-jsonl"
							]
						},
						"promotion": {
							"type": "string",
							"enum": ["available", "unavailable"]
						},
						"history": {
							"type": "object",
							"properties": { "max": {
								"type": "number",
								"description": "Número máximo de trocas retidas por sessão (`config.history.maxExchanges`)."
							} },
							"required": ["max"],
							"additionalProperties": true
						},
						"promotionDelivery": {
							"type": "string",
							"enum": ["parent", "caller"]
						},
						"providerPolicy": {
							"type": "object",
							"properties": { "toolChoice": {
								"type": "string",
								"enum": [
									"unavailable",
									"off",
									"active"
								],
								"description": "Estado do opt-in experimental (`off` | `active` | `unavailable`)."
							} },
							"required": ["toolChoice"],
							"additionalProperties": true,
							"description": "Estado do opt-in de `tool_choice` por rota (F4-02; aditivo e opcional)."
						}
					},
					"required": [
						"enabled",
						"compat",
						"busy",
						"persistence",
						"promotion"
					],
					"additionalProperties": true
				}
			},
			sourceLocation: {
				"file": "packages/dsh-btw-sidecar/src/index.ts",
				"line": 444,
				"column": 3
			}
		},
		"btw/watch": {
			service: "btw",
			description: "Stream retomável: baseline do buffer + chunks ao vivo.",
			mode: "stream",
			invocation: { kind: "direct" },
			parameters: [{
				name: "sessionId",
				source: "json",
				codec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/watch:sessionId",
					create: dsh_btw_sidecar_btw_watch_parameter_0$schema,
					jsonSchema: { "type": "string" }
				},
				strictCodec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/watch:sessionId",
					create: dsh_btw_sidecar_btw_watch_parameter_0_strict$schema,
					jsonSchema: { "type": "string" }
				}
			}, {
				name: "exchangeId",
				source: "json",
				codec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/watch:exchangeId",
					create: dsh_btw_sidecar_btw_watch_parameter_1$schema,
					jsonSchema: { "type": "string" }
				},
				strictCodec: {
					mode: "strict",
					typeSymbol: "dsh-btw-sidecar#btw/watch:exchangeId",
					create: dsh_btw_sidecar_btw_watch_parameter_1_strict$schema,
					jsonSchema: { "type": "string" }
				}
			}],
			cancellation: { parameter: "signal" },
			result: {
				mode: "strict",
				typeSymbol: "dsh-btw-sidecar/types#BtwChunk",
				create: dsh_btw_sidecar_btw_watch_result$schema,
				jsonSchema: { "oneOf": [
					{
						"type": "object",
						"properties": {
							"kind": {
								"type": "string",
								"const": "accepted"
							},
							"exchangeId": { "type": "string" },
							"openTurn": { "type": "boolean" },
							"route": {
								"type": "object",
								"properties": {
									"provider": { "type": "string" },
									"model": { "type": "string" },
									"effort": { "type": "string" }
								},
								"required": ["provider", "model"],
								"additionalProperties": true
							}
						},
						"required": [
							"kind",
							"exchangeId",
							"openTurn",
							"route"
						],
						"additionalProperties": true
					},
					{
						"type": "object",
						"properties": {
							"kind": {
								"type": "string",
								"const": "status"
							},
							"state": {
								"type": "string",
								"enum": [
									"retrying",
									"queued",
									"waiting"
								]
							},
							"attempt": {
								"type": "number",
								"description": "Número da repetição (1 = 1.º retry); ausente em `queued`/`waiting`."
							},
							"maxAttempts": {
								"type": "number",
								"description": "Repetições efetivas (teto próprio da F1-08 aplicado); ausente fora de `retrying`."
							},
							"retryAfterMs": {
								"type": "number",
								"description": "Espera REAL decidida para a repetição, em ms."
							},
							"position": {
								"type": "number",
								"description": "Posição 1-based na fila (`queued`); reservado."
							},
							"elapsedMs": {
								"type": "number",
								"description": "Silêncio observado até agora em ms (`waiting`)."
							},
							"reason": {
								"type": "string",
								"enum": [
									"rate-limit",
									"quota",
									"overloaded",
									"gateway-timeout",
									"server-error",
									"timeout",
									"first-chunk-timeout",
									"network",
									"auth",
									"invalid-request",
									"context-window",
									"empty-response",
									"stream-closed",
									"http-error",
									"unknown"
								],
								"description": "Motivo estável da falha que motivou a espera."
							},
							"httpStatus": {
								"type": "number",
								"description": "Status HTTP observado na falha que motivou a espera."
							}
						},
						"required": ["kind", "state"],
						"additionalProperties": true
					},
					{
						"type": "object",
						"properties": {
							"kind": {
								"type": "string",
								"const": "reasoning-delta"
							},
							"text": { "type": "string" }
						},
						"required": ["kind", "text"],
						"additionalProperties": true
					},
					{
						"type": "object",
						"properties": {
							"kind": {
								"type": "string",
								"const": "text-delta"
							},
							"text": { "type": "string" }
						},
						"required": ["kind", "text"],
						"additionalProperties": true
					},
					{
						"type": "object",
						"properties": {
							"kind": {
								"type": "string",
								"const": "degraded"
							},
							"reason": {
								"type": "string",
								"enum": ["tool-call-attempt", "max-tokens"]
							}
						},
						"required": ["kind", "reason"],
						"additionalProperties": true
					},
					{
						"type": "object",
						"properties": {
							"kind": {
								"type": "string",
								"const": "usage"
							},
							"usage": {
								"type": "object",
								"properties": {
									"inputTokens": { "type": "number" },
									"cacheReadTokens": { "type": "number" },
									"cacheWriteTokens": { "type": "number" },
									"outputTokens": { "type": "number" },
									"cacheHitRatio": { "oneOf": [{
										"type": "null",
										"const": null
									}, { "type": "number" }] },
									"costUsd": { "oneOf": [{
										"type": "null",
										"const": null
									}, { "type": "number" }] }
								},
								"required": [
									"inputTokens",
									"cacheReadTokens",
									"cacheWriteTokens",
									"outputTokens",
									"cacheHitRatio",
									"costUsd"
								],
								"additionalProperties": true
							}
						},
						"required": ["kind", "usage"],
						"additionalProperties": true
					},
					{
						"type": "object",
						"properties": {
							"kind": {
								"type": "string",
								"const": "done"
							},
							"exchange": {
								"type": "object",
								"properties": {
									"id": { "type": "string" },
									"question": { "type": "string" },
									"answer": { "type": "string" },
									"reasoning": { "type": "string" },
									"at": { "type": "string" },
									"usage": {
										"type": "object",
										"properties": {
											"inputTokens": { "type": "number" },
											"cacheReadTokens": { "type": "number" },
											"cacheWriteTokens": { "type": "number" },
											"outputTokens": { "type": "number" },
											"cacheHitRatio": { "oneOf": [{
												"type": "null",
												"const": null
											}, { "type": "number" }] },
											"costUsd": { "oneOf": [{
												"type": "null",
												"const": null
											}, { "type": "number" }] }
										},
										"required": [
											"inputTokens",
											"cacheReadTokens",
											"cacheWriteTokens",
											"outputTokens",
											"cacheHitRatio",
											"costUsd"
										],
										"additionalProperties": true
									},
									"degraded": {
										"type": "string",
										"enum": ["tool-call-attempt", "max-tokens"]
									},
									"openTurn": { "type": "boolean" }
								},
								"required": [
									"id",
									"question",
									"answer",
									"at",
									"openTurn"
								],
								"additionalProperties": true
							}
						},
						"required": ["kind", "exchange"],
						"additionalProperties": true
					},
					{
						"type": "object",
						"properties": {
							"kind": {
								"type": "string",
								"const": "error"
							},
							"code": {
								"type": "string",
								"enum": [
									"btw/no-header",
									"btw/subagent-unsupported",
									"btw/busy",
									"btw/too-long",
									"btw/aborted",
									"btw/provider",
									"btw/invalid-request",
									"btw/compat",
									"btw/disabled",
									"btw/internal"
								]
							},
							"message": { "type": "string" },
							"retryable": { "type": "boolean" },
							"reason": {
								"type": "string",
								"enum": [
									"rate-limit",
									"quota",
									"overloaded",
									"gateway-timeout",
									"server-error",
									"timeout",
									"first-chunk-timeout",
									"network",
									"auth",
									"invalid-request",
									"context-window",
									"empty-response",
									"stream-closed",
									"http-error",
									"unknown"
								],
								"description": "Motivo estável (F4-03); aditivo e opcional — um Host antigo não o envia."
							},
							"httpStatus": {
								"type": "number",
								"description": "Status HTTP observado, quando houver."
							},
							"retryAfterMs": {
								"type": "number",
								"description": "`Retry-After` do provedor em ms, quando a UI deve mostrá-lo."
							}
						},
						"required": [
							"kind",
							"code",
							"message",
							"retryable"
						],
						"additionalProperties": true
					}
				] }
			},
			sourceLocation: {
				"file": "packages/dsh-btw-sidecar/src/index.ts",
				"line": 414,
				"column": 3
			}
		}
	}
}, zod.z);

// src/client/compat.ts
const BASE_SERVICES = [
	"remote",
	"slots",
	"locale"
];
const LATE_SERVICES = ["sessions", "inputTriggers"];
function isObjectLike$2(value) {
	return typeof value === "object" && value !== null || typeof value === "function";
}
function isFunction(value) {
	return typeof value === "function";
}
function readService(ctx, name) {
	if (!isObjectLike$2(ctx)) return void 0;
	try {
		const get = ctx.get;
		if (typeof get !== "function") return void 0;
		return get.call(ctx, name);
	} catch {
		return;
	}
}
function checkService(name, value) {
	const malformed = [];
	const warnings = [];
	if (!isObjectLike$2(value)) return {
		ok: false,
		malformed,
		warnings
	};
	const service = value;
	switch (name) {
		case "remote":
			if (!isFunction(service["$mount"])) malformed.push("remote.$mount");
			break;
		case "slots":
			if (!isFunction(service["inject"])) malformed.push("slots.inject");
			if (!isFunction(service["register"])) malformed.push("slots.register");
			break;
		case "locale":
			if (!isFunction(service["register"])) malformed.push("locale.register");
			if (!isFunction(service["bind"])) malformed.push("locale.bind");
			break;
		case "inputTriggers":
			if (!isFunction(service["registerSource"])) malformed.push("inputTriggers.registerSource");
			break;
		case "sessions": {
			const subagentAddress = service["subagentAddress"];
			if (!isFunction(subagentAddress)) warnings.push("sessions.subagentAddress");
			const list = service["list"];
			if (!(isObjectLike$2(list) && isFunction(list["getSnapshot"]) && isFunction(list["subscribe"]))) warnings.push("sessions.list");
			break;
		}
	}
	return {
		ok: malformed.length === 0,
		malformed,
		warnings
	};
}
function probeClient(ctx) {
	const services = {};
	const missing = [];
	const malformed = [];
	const warnings = [];
	const names = [...BASE_SERVICES, ...LATE_SERVICES];
	for (const name of names) {
		const value = readService(ctx, name);
		if (value === void 0) {
			missing.push(name);
			continue;
		}
		const check = checkService(name, value);
		for (const item of check.malformed) malformed.push(item);
		for (const item of check.warnings) warnings.push(item);
		if (!check.ok) continue;
		switch (name) {
			case "remote":
				services.remote = value;
				break;
			case "slots":
				services.slots = value;
				break;
			case "locale":
				services.locale = value;
				break;
			case "sessions":
				services.sessions = value;
				break;
			case "inputTriggers": services.inputTriggers = value;
		}
	}
	return {
		services,
		missing,
		malformed,
		warnings
	};
}
function isComplete(probe) {
	if (probe.missing.length > 0 || probe.malformed.length > 0) return false;
	const services = probe.services;
	return services.remote !== void 0 && services.slots !== void 0 && services.locale !== void 0 && services.sessions !== void 0 && services.inputTriggers !== void 0;
}
function createWarner(sink = (line) => {
	console.warn(line);
}) {
	let used = false;
	return (message) => {
		if (used) return;
		used = true;
		try {
			sink(`[dsh-btw] ${message}`);
		} catch {}
	};
}

// src/client/focus.ts
function verdictOf(pending) {
	return pending === void 0 ? "active" : "yield";
}
function defaultDefer(fn) {
	const frame = globalThis.requestAnimationFrame;
	if (typeof frame === "function") {
		frame(() => {
			frame(() => {
				fn();
			});
		});
		return;
	}
	setTimeout(fn, 0);
}
function pendingOf$1(source, sessionId) {
	try {
		return source.getSnapshot().get(sessionId);
	} catch {
		return;
	}
}
function createFocusCoordinator(source, sessionId, ports, defer = defaultDefer) {
	let verdict = verdictOf(pendingOf$1(source, sessionId));
	let ceded = false;
	let disposed = false;
	const onChange = () => {
		if (disposed) return;
		const next = verdictOf(pendingOf$1(source, sessionId));
		if (next === verdict) return;
		verdict = next;
		if (next === "yield") {
			ceded = ports.isOpen();
			if (!ceded) return;
			try {
				ports.close();
			} catch {}
			return;
		}
		if (!ceded) return;
		ceded = false;
		try {
			ports.reopen();
		} catch {}
		defer(() => {
			if (disposed) return;
			try {
				ports.restoreFocus();
			} catch {}
		});
	};
	let unsubscribe = () => {};
	try {
		unsubscribe = source.subscribe(onChange);
	} catch {
		unsubscribe = () => {};
	}
	return {
		get verdict() {
			return verdict;
		},
		get ceded() {
			return ceded;
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			try {
				unsubscribe();
			} catch {}
		}
	};
}
function findComposer(doc, sessionId) {
	const inputs = doc.querySelectorAll("[data-composer-input]");
	for (const input of inputs) {
		const scope = input.closest("[data-conversation-session]");
		if (scope !== null && scope.getAttribute("data-conversation-session") === sessionId) return input;
	}
	return null;
}
function restoreComposerFocus(doc, sessionId, own) {
	const composer = findComposer(doc, sessionId);
	if (composer === null) return false;
	if (composer.getAttribute("contenteditable") === "false") return false;
	const active = doc.activeElement;
	const outsideOwn = own === void 0 || own === null || !own.contains(active);
	if (active !== null && active !== doc.body && active !== composer && outsideOwn) return false;
	try {
		composer.focus({ preventScroll: true });
	} catch {
		try {
			composer.focus();
		} catch {
			return false;
		}
	}
	return true;
}

// src/client/icons.tsx
const ARTWORK = {
	side: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M4.25 2.75h5.5a2 2 0 0 1 2 2v2.5a2 2 0 0 1-2 2H7.1L4.75 11V9.25h-.5a2 2 0 0 1-2-2v-2.5a2 2 0 0 1 2-2z" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
		className: "dsh-btw-glyph-accent",
		d: "M9.75 7.75h2.5a2 2 0 0 1 2 2v1.5a2 2 0 0 1-2 2H12v1.5l-2-1.5h-.25a2 2 0 0 1-2-2v-1.5a2 2 0 0 1 2-2z",
		fill: "currentColor",
		stroke: "none"
	})] }),
	copy: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
		x: "2.25",
		y: "5.25",
		width: "8.5",
		height: "8.5",
		rx: "1.75"
	}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M5.25 5.25V4A1.75 1.75 0 0 1 7 2.25h5A1.75 1.75 0 0 1 13.75 4v5A1.75 1.75 0 0 1 12 10.75h-1.25" })] }),
	insert: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8 1.75v5.75" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M5.75 5.25L8 7.5l2.25-2.25" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
			x: "2.25",
			y: "9.5",
			width: "11.5",
			height: "4.75",
			rx: "1.5"
		}),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M4.75 11.875h4" })
	] }),
	trash: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M2.75 4.25h10.5" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M6.25 4.25V3c0-.41.34-.75.75-.75h2c.41 0 .75.34.75.75v1.25" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M4 4.25l.62 8.25c.06.7.64 1.25 1.35 1.25h4.06c.7 0 1.29-.55 1.35-1.25L12 4.25" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M6.75 7v4M9.25 7v4" })
	] }),
	branch: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M4 2.25v4.5a3.5 3.5 0 0 0 3.5 3.5h6" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M10.75 7.5l2.75 2.75L10.75 13" })] }),
	expand: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M9.5 2.75h3.75V6.5" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M13.25 2.75L9 7" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M6.5 13.25H2.75V9.5" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M2.75 13.25L7 9" })
	] }),
	collapse: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M9 3.25V7h3.75" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M13.25 2.75L9 7" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M7 12.75V9H3.25" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M2.75 13.25L7 9" })
	] }),
	hide: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M4 6.25l4 4 4-4" }),
	show: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M4 9.75l4-4 4 4" }),
	close: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M4 4l8 8M12 4l-8 8" }),
	stop: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
		x: "4.25",
		y: "4.25",
		width: "7.5",
		height: "7.5",
		rx: "1.5",
		fill: "currentColor",
		stroke: "none"
	}),
	retry: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M2.75 8a5.25 5.25 0 0 1 9.1-3.58l1.4 1.33" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M13.25 2.5v3.25H10" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M13.25 8a5.25 5.25 0 0 1-9.1 3.58l-1.4-1.33" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M2.75 13.5v-3.25H6" })
	] }),
	chevron: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M6.25 4l4 4-4 4" }),
	think: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M6.5 2.5c.35 2.6 1.4 3.65 4 4-2.6.35-3.65 1.4-4 4-.35-2.6-1.4-3.65-4-4 2.6-.35 3.65-1.4 4-4z" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M12 9.5c.17 1.2.65 1.68 1.85 1.85-1.2.17-1.68.65-1.85 1.85-.17-1.2-.65-1.68-1.85-1.85 1.2-.17 1.68-.65 1.85-1.85z" })] }),
	warning: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
			cx: "8",
			cy: "8",
			r: "5.75"
		}),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8 5v3.5" }),
		/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8 10.75v.25" })
	] }),
	check: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M3.25 8.5l3 3 6.5-7" }),
	open: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M5 11l6-6" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M6.25 5H11v4.75" })] }),
	send: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8 12.75V3.5" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M4.25 7.25L8 3.5l3.75 3.75" })] }),
	spinner: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8 2.25A5.75 5.75 0 1 0 13.75 8" })
};
function Glyph(props) {
	const size = props.size ?? 16;
	return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
		className: props.className === void 0 ? "dsh-btw-glyph" : `dsh-btw-glyph ${props.className}`,
		width: size,
		height: size,
		viewBox: "0 0 16 16",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: 1.25,
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true",
		"data-btw-glyph": props.name,
		children: ARTWORK[props.name]
	});
}

// src/client/keys.ts
const REPEATABLE_IGNORED = /* @__PURE__ */ new Set([
	"c",
	"x",
	"f"
]);
function isEditableTarget(target) {
	if (target === null || target === void 0) return false;
	if (typeof target !== "object") return false;
	const element = target;
	const tag = typeof element.tagName === "string" ? element.tagName.toLowerCase() : "";
	if (tag === "input" || tag === "textarea" || tag === "select") return true;
	if (element.isContentEditable === true) return true;
	if (typeof element.getAttribute === "function") try {
		if (element.getAttribute("role") === "textbox") return true;
	} catch {}
	return false;
}
function resolveKey(ev, ctx) {
	if (ev.defaultPrevented === true) return void 0;
	if (ev.isComposing === true || ev.keyCode === 229) return void 0;
	if (ev.key === "Escape") return ctx.streaming ? "cancel" : "hide";
	if (ctx.inEditable) return void 0;
	if (ev.repeat === true && REPEATABLE_IGNORED.has(ev.key)) return void 0;
	const plain = ev.ctrlKey !== true && ev.altKey !== true && ev.metaKey !== true && ev.shiftKey !== true;
	if (ev.key === "c" || ev.key === "x" || ev.key === "f") {
		if (!plain || !ctx.hasRows) return void 0;
		if (ev.key === "f") return ctx.canPromote ? "promote" : void 0;
		return ev.key === "c" ? "copy" : "clear";
	}
	if (ev.key === "[" || ev.key === "]") {
		if (ev.metaKey === true) return void 0;
		if (ev.shiftKey === true) return void 0;
		const altGraph = ev.ctrlKey === true && ev.altKey === true;
		if ((ev.ctrlKey === true || ev.altKey === true) && !altGraph) return void 0;
		return ev.key === "[" ? "prev" : "next";
	}
	if (ev.shiftKey === true) {
		if (ev.key === "ArrowLeft") return "prev";
		if (ev.key === "ArrowRight") return "next";
	}
}
async function copyText(text) {
	try {
		const clipboard = clipboardOf();
		if (clipboard !== void 0 && typeof clipboard.writeText === "function") try {
			await clipboard.writeText(text);
			return true;
		} catch {}
	} catch {}
	return execCommandCopy(text);
}
function clipboardOf() {
	try {
		if (typeof navigator === "undefined") return void 0;
		const candidate = navigator.clipboard;
		if (typeof candidate !== "object" || candidate === null) return void 0;
		return candidate;
	} catch {
		return;
	}
}
function execCommandCopy(text) {
	try {
		if (typeof document === "undefined") return false;
		const doc = document;
		const body = doc.body;
		if (body === null) return false;
		const active = doc.activeElement;
		const area = doc.createElement("textarea");
		area.value = text;
		area.setAttribute("readonly", "");
		area.setAttribute("aria-hidden", "true");
		area.style.position = "fixed";
		area.style.top = "-1000px";
		area.style.left = "-1000px";
		area.style.opacity = "0";
		body.append(area);
		try {
			try {
				area.focus({ preventScroll: true });
			} catch {
				area.focus();
			}
			area.select();
			const exec = doc.execCommand;
			return typeof exec === "function" && exec.call(doc, "copy") === true;
		} finally {
			area.remove();
			restoreFocus(active, doc);
		}
	} catch {
		return false;
	}
}
function restoreFocus(element, doc) {
	if (element === null || element === doc.body) return;
	if (!element.isConnected) return;
	const focusable = element;
	if (typeof focusable.focus !== "function") return;
	try {
		focusable.focus.call(element, { preventScroll: true });
	} catch {
		try {
			focusable.focus.call(element);
		} catch {}
	}
}
const BUSY_PHASES = /* @__PURE__ */ new Set([
	"adjudicating",
	"submitting",
	"sending"
]);
async function insertIntoDraft(text, actions, input) {
	const capture = actions?.captureInsertion;
	const insert = actions?.insertText;
	if (actions === void 0 || typeof capture !== "function" || typeof insert !== "function") return await copyText(text) ? "fallback" : "failed";
	if (input !== void 0 && typeof input.phase === "string" && BUSY_PHASES.has(input.phase)) return "busy";
	let span;
	try {
		span = capture.call(actions);
	} catch {
		return "busy";
	}
	try {
		return insert.call(actions, text, span) === true ? "inserted" : "busy";
	} catch {
		return "busy";
	}
}
const CLEAR_CONFIRM_MS = 3e3;
function createClearConfirm(options = {}) {
	const now = options.now ?? (() => Date.now());
	const schedule = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
	const cancelHandle = options.clearTimeout ?? ((handle) => {
		clearTimeout(handle);
	});
	const listeners = /* @__PURE__ */ new Set();
	let handle;
	let armedAt = 0;
	let armed = false;
	const notify = () => {
		for (const listener of [...listeners]) try {
			listener();
		} catch {}
	};
	const disarm = () => {
		if (!armed && handle === void 0) return;
		armed = false;
		armedAt = 0;
		if (handle !== void 0) {
			const pending = handle;
			handle = void 0;
			try {
				cancelHandle(pending);
			} catch {}
		}
		notify();
	};
	return {
		press(count) {
			if ((Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0) <= 1) {
				disarm();
				return "cleared";
			}
			if (armed && now() - armedAt > 3e3) disarm();
			if (armed) {
				disarm();
				return "cleared";
			}
			armed = true;
			armedAt = now();
			handle = schedule(() => {
				handle = void 0;
				if (!armed) return;
				armed = false;
				armedAt = 0;
				notify();
			}, CLEAR_CONFIRM_MS);
			notify();
			return "armed";
		},
		disarm,
		isArmed() {
			return armed;
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		}
	};
}

// src/client/locales.ts
const NS = "dsh-btw";
const en = {
	"btw.placeholder": "Side question — doesn't interrupt the agent",
	"btw.status.accepting": "Sending…",
	"btw.status.streaming": "Answering…",
	"btw.status.retrying": "Retrying ({n}/{max})…",
	"btw.status.waiting": "Waiting for capacity (concurrency limit)…",
	"btw.status.retryingAfter": "Retrying ({n}/{max}) in {seconds}s…",
	"btw.status.queued": "Waiting for a free slot (position {position})…",
	"btw.status.stalled": "Waiting for the provider ({seconds}s without a response)…",
	"btw.footer.usage": "{in} in · {out} out · cache {hit}% · ≈ ${cost}",
	"btw.reasoning.toggle": "Reasoning ({tokens} tokens)",
	"btw.degraded.tool": "This question needs tools. Press f to continue in a sub-agent.",
	"btw.degraded.maxTokens": "The answer was cut off by the length limit.",
	"btw.error.noHeader": "There is no history to consult yet: send the agent a message first.",
	"btw.error.subagent": "/btw isn't available in sub-agent sessions.",
	"btw.error.busy": "A side question is already running in this session.",
	"btw.error.tooLong": "Question too long (max {max} characters).",
	"btw.error.attachments": "Side questions don't accept attachments.",
	"btw.error.provider": "The provider refused or failed ({code}). {hint}",
	"btw.error.quota": "Insufficient balance or quota (402). Add credit and try again.",
	"btw.error.rate-limit": "Rate or concurrency limit reached on your account (429). Try again in a moment.",
	"btw.error.overloaded": "The provider is overloaded (503). Try again shortly.",
	"btw.error.gateway-timeout": "The provider took too long to respond (504). Try again.",
	"btw.error.server-error": "The provider failed while answering (5xx). Try again.",
	"btw.error.timeout": "The provider did not answer in time. Try again.",
	"btw.error.first-chunk-timeout": "The provider stayed silent too long before answering. Try again.",
	"btw.error.network": "The connection to the provider dropped. Check the network and try again.",
	"btw.error.auth": "The provider rejected the credentials (401/403). Check the API key or sign-in.",
	"btw.error.invalid-request": "The provider rejected this side question. Edit it and try again.",
	"btw.error.context-window": "This conversation exceeds the model's context window. Compact the session and ask again.",
	"btw.error.empty-response": "The provider returned an empty answer. Try again.",
	"btw.error.stream-closed": "The provider closed the answer stream before it finished. Try again.",
	"btw.error.http-error": "The provider refused the request (HTTP error). Try again.",
	"btw.error.unknown": "The side question failed for an unknown reason. Try again.",
	"btw.error.partialNote": "The partial answer above is what arrived before the failure.",
	"btw.error.compat": "/btw plugin in degraded mode: {problem}. See the DSH log.",
	"btw.error.disabled": "/btw is disabled in the configuration.",
	"btw.action.copy": "Copy (c)",
	"btw.action.clear": "Clear (x)",
	"btw.action.hide": "Hide (Esc)",
	"btw.action.insert": "Insert into draft",
	"btw.action.promote": "Continue in a sub-agent (f)",
	"btw.action.stop": "Stop",
	"btw.action.retry": "Try again",
	"btw.promote.warning": "The sub-agent can't ask for approvals: actions that need approval will fail.",
	"btw.promote.parentWakes": "The result will come back as a message in the main thread.",
	"btw.promote.snapshot": "The main agent is mid-turn: the sub-agent gets a text summary of the step in progress.",
	"btw.promote.created": "Sub-agent created: {name}",
	"btw.promote.unavailable": "Promotion isn't available in this profile.",
	"btw.promote.promoting": "Creating the sub-agent…",
	"btw.promote.open": "Open sub-agent",
	"btw.promote.callerResult": "The result will stay in the sub-agent conversation; the main thread will not be notified.",
	"btw.promote.error.depth": "Can't promote: the sub-agent depth limit was reached.",
	"btw.promote.error.capacity": "The sub-agent capacity is full. Try again in a moment.",
	"btw.promote.error.busy": "The service is busy right now. Try again in a moment.",
	"btw.promote.error.parentRunning": "The main agent is busy; try again in a moment.",
	"btw.promote.error.persistence": "The sub-agent couldn't be persisted. Try promotion.delivery: 'caller' in the configuration.",
	"btw.promote.error.notLive": "The parent session is no longer live; promotion is not possible.",
	"btw.promote.error.notFound": "That side exchange was not found; it may have been cleared.",
	"btw.promote.error.generic": "Promotion failed. {hint}",
	"btw.keys.hintPromote": "f promote",
	"btw.thread.counter": "{n}/{max}",
	"btw.thread.older": "{k} earlier exchanges",
	"btw.confirm.clear": "Clear {n} exchanges? Click Clear or press x again.",
	"btw.copy.done": "Copied the answer to the clipboard.",
	"btw.copy.failed": "Couldn't copy the answer to the clipboard.",
	"btw.insert.done": "Inserted the answer into the draft.",
	"btw.insert.busy": "The composer is busy; the answer wasn't inserted.",
	"btw.insert.fallback": "Couldn't insert it; the answer was copied — paste it into the draft.",
	"btw.thread.none": "Nothing is kept in this mode (persistence: none).",
	"btw.thread.position": "Exchange {i} of {n}",
	"btw.keys.hint": "c copy · x clear (twice) · [ ] navigate · Esc hide",
	"btw.followup.label": "Follow-up side question",
	"btw.followup.placeholder": "Ask a follow-up…",
	"btw.followup.send": "Send follow-up (Enter)",
	"btw.card.actions": "Answer actions",
	"btw.indicator.reopen": "Show the side question",
	"btw.command": "Side question",
	"btw.command.description": "Ask about this conversation without interrupting the agent or writing to the session",
	"btw.card.title": "Side question",
	"btw.card.region": "Side question answer",
	"btw.card.empty": "No side question yet. Type /btw followed by your question.",
	"btw.card.openTurn": "Asked while the agent was working",
	"btw.card.cancelled": "Interrupted",
	"btw.card.thinking": "Thinking…",
	"btw.card.expand": "Expand",
	"btw.expanded.title": "Side question (expanded)",
	"btw.expanded.close": "Collapse",
	"btw.indicator.running": "BTW running…",
	"btw.footer.usageNoCost": "{in} in · {out} out · cache {hit}%",
	"btw.footer.usageNoCache": "{in} in · {out} out · ≈ ${cost}",
	"btw.footer.usageBasic": "{in} in · {out} out",
	"btw.error.invalidRequest": "The side question could not be sent: {message}",
	"btw.error.aborted": "The side question was cancelled.",
	"btw.error.internal": "Something went wrong in the /btw service: {message}",
	"btw.error.context": "The conversation no longer fits the model context window.",
	"btw.error.denied": "You do not have access to side questions in this session.",
	"btw.error.transport": "The connection to the Host was lost.",
	"btw.error.ackTimeout": "The Host did not confirm the side question in time.",
	"btw.error.interrupted": "The answer was interrupted before it finished.",
	"btw.error.generic": "The side question failed."
};
const pt = {
	"btw.placeholder": "Pergunta lateral — não interrompe o agente",
	"btw.status.accepting": "Enviando…",
	"btw.status.streaming": "Respondendo…",
	"btw.status.retrying": "Tentando de novo ({n}/{max})…",
	"btw.status.waiting": "Aguardando vaga (limite de concorrência)…",
	"btw.status.retryingAfter": "Tentando de novo ({n}/{max}) em {seconds} s…",
	"btw.status.queued": "Aguardando vaga na fila (posição {position})…",
	"btw.status.stalled": "Aguardando o provedor ({seconds} s sem resposta)…",
	"btw.footer.usage": "{in} entrada · {out} saída · cache {hit}% · ≈ US$ {cost}",
	"btw.reasoning.toggle": "Raciocínio ({tokens} tokens)",
	"btw.degraded.tool": "Esta pergunta exige acesso a ferramentas. Pressione f para continuar num subagente.",
	"btw.degraded.maxTokens": "A resposta foi cortada pelo limite de tamanho.",
	"btw.error.noHeader": "Ainda não há histórico para consultar: envie uma mensagem ao agente primeiro.",
	"btw.error.subagent": "/btw não está disponível em sessões de subagente.",
	"btw.error.busy": "Já há uma pergunta lateral em andamento nesta sessão.",
	"btw.error.tooLong": "Pergunta longa demais (máx. {max} caracteres).",
	"btw.error.attachments": "Perguntas laterais não aceitam anexos.",
	"btw.error.provider": "O provedor recusou ou falhou ({code}). {hint}",
	"btw.error.quota": "Saldo ou cota insuficiente (402). Recarregue e tente de novo.",
	"btw.error.rate-limit": "Limite de requisições ou de concorrência da conta atingido (429). Tente de novo em instantes.",
	"btw.error.overloaded": "O provedor está sobrecarregado (503). Tente de novo em instantes.",
	"btw.error.gateway-timeout": "O provedor demorou demais para responder (504). Tente de novo.",
	"btw.error.server-error": "O provedor falhou ao responder (5xx). Tente de novo.",
	"btw.error.timeout": "O provedor não respondeu a tempo. Tente de novo.",
	"btw.error.first-chunk-timeout": "O provedor ficou em silêncio demais antes de responder. Tente de novo.",
	"btw.error.network": "A conexão com o provedor caiu. Verifique a rede e tente de novo.",
	"btw.error.auth": "O provedor recusou as credenciais (401/403). Verifique a chave de API ou o login.",
	"btw.error.invalid-request": "O provedor recusou esta pergunta lateral. Edite e tente de novo.",
	"btw.error.context-window": "A conversa excede a janela de contexto do modelo. Compacte a sessão e pergunte de novo.",
	"btw.error.empty-response": "O provedor devolveu uma resposta vazia. Tente de novo.",
	"btw.error.stream-closed": "O provedor encerrou o stream da resposta antes de terminar. Tente de novo.",
	"btw.error.http-error": "O provedor recusou o pedido (erro HTTP). Tente de novo.",
	"btw.error.unknown": "A pergunta lateral falhou por um motivo desconhecido. Tente de novo.",
	"btw.error.partialNote": "A resposta parcial acima é o que chegou antes da falha.",
	"btw.error.compat": "Plugin /btw em modo degradado: {problem}. Veja o log do DSH.",
	"btw.error.disabled": "O /btw está desativado na configuração.",
	"btw.action.copy": "Copiar (c)",
	"btw.action.clear": "Limpar (x)",
	"btw.action.hide": "Ocultar (Esc)",
	"btw.action.insert": "Inserir no rascunho",
	"btw.action.promote": "Continuar num subagente (f)",
	"btw.action.stop": "Parar",
	"btw.action.retry": "Tentar de novo",
	"btw.promote.warning": "O subagente não pode pedir aprovações: ações que exigem aprovação falharão.",
	"btw.promote.parentWakes": "O resultado voltará como mensagem no fio principal.",
	"btw.promote.snapshot": "O agente principal está no meio de um turno: o subagente recebe um resumo textual do passo em curso.",
	"btw.promote.created": "Subagente criado: {name}",
	"btw.promote.unavailable": "Promoção indisponível neste perfil.",
	"btw.promote.promoting": "Criando o subagente…",
	"btw.promote.open": "Abrir subagente",
	"btw.promote.callerResult": "O resultado ficará na conversa do subagente; o fio principal não será notificado.",
	"btw.promote.error.depth": "Não é possível promover: o limite de profundidade de subagentes foi atingido.",
	"btw.promote.error.capacity": "A capacidade de subagentes está cheia. Tente de novo em instantes.",
	"btw.promote.error.busy": "O serviço está ocupado agora. Tente de novo em instantes.",
	"btw.promote.error.parentRunning": "O agente principal está ocupado; tente de novo em instantes.",
	"btw.promote.error.persistence": "Não foi possível persistir o subagente. Tente promotion.delivery: 'caller' na configuração.",
	"btw.promote.error.notLive": "A sessão-pai não está mais viva; não é possível promover.",
	"btw.promote.error.notFound": "Essa troca lateral não foi encontrada; ela pode ter sido limpa.",
	"btw.promote.error.generic": "A promoção falhou. {hint}",
	"btw.keys.hintPromote": "f promover",
	"btw.thread.counter": "{n}/{max}",
	"btw.thread.older": "{k} trocas anteriores",
	"btw.confirm.clear": "Limpar {n} trocas? Clique em Limpar ou pressione x de novo.",
	"btw.copy.done": "Resposta copiada para a área de transferência.",
	"btw.copy.failed": "Não foi possível copiar a resposta.",
	"btw.insert.done": "Resposta inserida no rascunho.",
	"btw.insert.busy": "O compositor está ocupado; a resposta não foi inserida.",
	"btw.insert.fallback": "Não foi possível inserir — a resposta foi copiada; cole no rascunho.",
	"btw.thread.none": "Nada é retido neste modo (persistência: none).",
	"btw.thread.position": "Troca {i} de {n}",
	"btw.keys.hint": "c copiar · x limpar (duas vezes) · [ ] navegar · Esc ocultar",
	"btw.followup.label": "Pergunta lateral de acompanhamento",
	"btw.followup.placeholder": "Pergunte mais sobre isto…",
	"btw.followup.send": "Enviar follow-up (Enter)",
	"btw.card.actions": "Ações da resposta",
	"btw.indicator.reopen": "Mostrar a pergunta lateral",
	"btw.command": "Pergunta lateral",
	"btw.command.description": "Pergunte sobre esta conversa sem interromper o agente nem escrever na sessão",
	"btw.card.title": "Pergunta lateral",
	"btw.card.region": "Resposta da pergunta lateral",
	"btw.card.empty": "Nenhuma pergunta lateral ainda. Digite /btw seguido da sua pergunta.",
	"btw.card.openTurn": "Perguntado enquanto o agente trabalhava",
	"btw.card.cancelled": "Interrompida",
	"btw.card.thinking": "Pensando…",
	"btw.card.expand": "Expandir",
	"btw.expanded.title": "Pergunta lateral (expandida)",
	"btw.expanded.close": "Recolher",
	"btw.indicator.running": "BTW em andamento…",
	"btw.footer.usageNoCost": "{in} entrada · {out} saída · cache {hit}%",
	"btw.footer.usageNoCache": "{in} entrada · {out} saída · ≈ US$ {cost}",
	"btw.footer.usageBasic": "{in} entrada · {out} saída",
	"btw.error.invalidRequest": "Não foi possível enviar a pergunta lateral: {message}",
	"btw.error.aborted": "A pergunta lateral foi cancelada.",
	"btw.error.internal": "Algo deu errado no serviço /btw: {message}",
	"btw.error.context": "A conversa não cabe mais na janela de contexto do modelo.",
	"btw.error.denied": "Você não tem acesso a perguntas laterais nesta sessão.",
	"btw.error.transport": "A conexão com o Host foi perdida.",
	"btw.error.ackTimeout": "O Host não confirmou a pergunta lateral a tempo.",
	"btw.error.interrupted": "A resposta foi interrompida antes de terminar.",
	"btw.error.generic": "A pergunta lateral falhou."
};
const zh = {
	"btw.placeholder": "侧问 — 不会打断智能体",
	"btw.status.accepting": "正在发送…",
	"btw.status.streaming": "正在回答…",
	"btw.status.retrying": "正在重试（{n}/{max}）…",
	"btw.status.waiting": "正在等待可用名额（并发上限）…",
	"btw.status.retryingAfter": "{seconds} 秒后重试（{n}/{max}）…",
	"btw.status.queued": "正在等待可用名额（队列位置 {position}）…",
	"btw.status.stalled": "正在等待提供方（已 {seconds} 秒无响应）…",
	"btw.footer.usage": "{in} 输入 · {out} 输出 · 缓存 {hit}% · ≈ US$ {cost}",
	"btw.reasoning.toggle": "推理（{tokens} tokens）",
	"btw.degraded.tool": "此问题需要工具权限。按 f 在子代理中继续。",
	"btw.degraded.maxTokens": "回答因长度限制被截断。",
	"btw.error.noHeader": "还没有可查询的历史：请先给智能体发送一条消息。",
	"btw.error.subagent": "/btw 在子代理会话中不可用。",
	"btw.error.busy": "此会话中已有侧问在进行。",
	"btw.error.tooLong": "问题过长（最多 {max} 个字符）。",
	"btw.error.attachments": "侧问不接受附件。",
	"btw.error.provider": "提供方拒绝或失败（{code}）。{hint}",
	"btw.error.quota": "余额或配额不足（402）。请充值后重试。",
	"btw.error.rate-limit": "账户的请求或并发上限已达到（429）。请稍后重试。",
	"btw.error.overloaded": "提供方过载（503）。请稍后重试。",
	"btw.error.gateway-timeout": "提供方响应过慢（504）。请重试。",
	"btw.error.server-error": "提供方在回答时失败（5xx）。请重试。",
	"btw.error.timeout": "提供方未能及时响应。请重试。",
	"btw.error.first-chunk-timeout": "提供方在回答前沉默过久。请重试。",
	"btw.error.network": "与提供方的连接中断。请检查网络后重试。",
	"btw.error.auth": "提供方拒绝了凭据（401/403）。请检查 API 密钥或登录状态。",
	"btw.error.invalid-request": "提供方拒绝了该侧问。请修改后重试。",
	"btw.error.context-window": "该对话超出模型的上下文窗口。请压缩会话后重新提问。",
	"btw.error.empty-response": "提供方返回了空回答。请重试。",
	"btw.error.stream-closed": "提供方在完成前关闭了回答流。请重试。",
	"btw.error.http-error": "提供方拒绝了请求（HTTP 错误）。请重试。",
	"btw.error.unknown": "侧问因未知原因失败。请重试。",
	"btw.error.partialNote": "上方的部分回答是失败前收到的内容。",
	"btw.error.compat": "/btw 插件处于降级模式：{problem}。请查看 DSH 日志。",
	"btw.error.disabled": "/btw 已在配置中禁用。",
	"btw.action.copy": "复制 (c)",
	"btw.action.clear": "清除 (x)",
	"btw.action.hide": "隐藏 (Esc)",
	"btw.action.insert": "插入草稿",
	"btw.action.promote": "在子代理中继续 (f)",
	"btw.action.stop": "停止",
	"btw.action.retry": "重试",
	"btw.promote.warning": "子代理无法请求审批：需要审批的操作将失败。",
	"btw.promote.parentWakes": "结果将作为消息回到主线程。",
	"btw.promote.snapshot": "主智能体正在回合中：子代理会收到当前步骤的文字摘要。",
	"btw.promote.created": "子代理已创建：{name}",
	"btw.promote.unavailable": "当前配置不支持提升。",
	"btw.promote.promoting": "正在创建子代理…",
	"btw.promote.open": "打开子代理",
	"btw.promote.callerResult": "结果将保留在子代理对话中；主线程不会收到通知。",
	"btw.promote.error.depth": "无法提升：已达到子代理深度上限。",
	"btw.promote.error.capacity": "子代理容量已满，请稍后重试。",
	"btw.promote.error.busy": "服务当前繁忙，请稍后重试。",
	"btw.promote.error.parentRunning": "主代理当前正忙，请稍后重试。",
	"btw.promote.error.persistence": "无法持久化子代理。请尝试在配置中使用 promotion.delivery: 'caller'。",
	"btw.promote.error.notLive": "父会话已不再运行，无法提升。",
	"btw.promote.error.notFound": "未找到该侧问交流，可能已被清除。",
	"btw.promote.error.generic": "提升失败。{hint}",
	"btw.keys.hintPromote": "f 提升",
	"btw.thread.counter": "{n}/{max}",
	"btw.thread.older": "{k} 条更早的交流",
	"btw.confirm.clear": "清除 {n} 条交流？再次点击“清除”或按 x。",
	"btw.copy.done": "回答已复制到剪贴板。",
	"btw.copy.failed": "无法复制回答。",
	"btw.insert.done": "回答已插入草稿。",
	"btw.insert.busy": "输入框正忙，回答未能插入。",
	"btw.insert.fallback": "无法插入 — 回答已复制，请粘贴到草稿。",
	"btw.thread.none": "此模式不保留任何内容（persistence: none）。",
	"btw.thread.position": "第 {i} 条交流，共 {n} 条",
	"btw.keys.hint": "c 复制 · x 清除（两次）· [ ] 导航 · Esc 隐藏",
	"btw.followup.label": "后续侧问",
	"btw.followup.placeholder": "继续追问…",
	"btw.followup.send": "发送追问（Enter）",
	"btw.card.actions": "回答操作",
	"btw.indicator.reopen": "显示侧问",
	"btw.command": "侧问",
	"btw.command.description": "针对当前对话提问，不打断智能体，也不写入会话",
	"btw.card.title": "侧问",
	"btw.card.region": "侧问回答",
	"btw.card.empty": "还没有侧问。输入 /btw 后跟上你的问题。",
	"btw.card.openTurn": "在智能体工作时提问",
	"btw.card.cancelled": "已中断",
	"btw.card.thinking": "思考中…",
	"btw.card.expand": "展开",
	"btw.expanded.title": "侧问（展开）",
	"btw.expanded.close": "收起",
	"btw.indicator.running": "BTW 进行中…",
	"btw.footer.usageNoCost": "{in} 输入 · {out} 输出 · 缓存 {hit}%",
	"btw.footer.usageNoCache": "{in} 输入 · {out} 输出 · ≈ US$ {cost}",
	"btw.footer.usageBasic": "{in} 输入 · {out} 输出",
	"btw.error.invalidRequest": "无法发送侧问：{message}",
	"btw.error.aborted": "侧问已取消。",
	"btw.error.internal": "/btw 服务出错：{message}",
	"btw.error.context": "对话已超出模型上下文窗口。",
	"btw.error.denied": "你没有权限在此会话中使用侧问。",
	"btw.error.transport": "与 Host 的连接已断开。",
	"btw.error.ackTimeout": "Host 未能及时确认侧问。",
	"btw.error.interrupted": "回答在完成前被中断。",
	"btw.error.generic": "侧问失败。"
};
const dictionaries = {
	en,
	pt,
	zh
};
const CONTEXT_HINT = /contexto|context|janela|window/i;
const ERROR_KEYS = {
	"btw/no-header": "btw.error.noHeader",
	"btw/subagent-unsupported": "btw.error.subagent",
	"btw/busy": "btw.error.busy",
	"btw/too-long": "btw.error.tooLong",
	"btw/aborted": "btw.error.aborted",
	"btw/provider": "btw.error.provider",
	"btw/invalid-request": "btw.error.invalidRequest",
	"btw/compat": "btw.error.compat",
	"btw/disabled": "btw.error.disabled",
	"btw/internal": "btw.error.internal",
	"remote-access/denied": "btw.error.denied"
};
function errorKeyOf(code) {
	const direct = ERROR_KEYS[code];
	if (direct !== void 0) return direct;
	if (code.startsWith("gateway/") || code.startsWith("session/")) return "btw.error.transport";
	return "btw.error.generic";
}
const FAILURE_REASON_KEYS = {
	"rate-limit": "btw.error.rate-limit",
	quota: "btw.error.quota",
	overloaded: "btw.error.overloaded",
	"gateway-timeout": "btw.error.gateway-timeout",
	"server-error": "btw.error.server-error",
	timeout: "btw.error.timeout",
	"first-chunk-timeout": "btw.error.first-chunk-timeout",
	network: "btw.error.network",
	auth: "btw.error.auth",
	"invalid-request": "btw.error.invalid-request",
	"context-window": "btw.error.context-window",
	"empty-response": "btw.error.empty-response",
	"stream-closed": "btw.error.stream-closed",
	"http-error": "btw.error.http-error",
	unknown: "btw.error.unknown"
};
function reasonKeyOf(reason) {
	return FAILURE_REASON_KEYS[reason] ?? "btw.error.unknown";
}
function providerTokenOf(message) {
	const parenthesized = /\(([A-Za-z0-9_-]{2,64})\)/.exec(message);
	if (parenthesized !== null && parenthesized[1] !== void 0) return parenthesized[1];
	const upper = /\b([A-Z][A-Z0-9_]{1,63})\b/.exec(message);
	if (upper !== null && upper[1] !== void 0) return upper[1];
	const status = /\b(\d{3})\b/.exec(message);
	if (status !== null && status[1] !== void 0) return status[1];
	return "provider";
}
function clip(text, max) {
	if (text.length <= max) return text;
	return text.slice(0, max);
}
function describeError(code, hostMessage, t, reason) {
	if (reason !== void 0) return t(reasonKeyOf(reason));
	switch (code) {
		case "btw/provider": return t("btw.error.provider", {
			code: providerTokenOf(hostMessage),
			hint: clip(hostMessage, 160)
		});
		case "btw/compat": return t("btw.error.compat", { problem: hostMessage });
		case "btw/invalid-request": return t("btw.error.invalidRequest", { message: hostMessage });
		case "btw/internal": return t("btw.error.internal", { message: hostMessage });
		case "btw/too-long": return CONTEXT_HINT.test(hostMessage) ? t("btw.error.context") : t("btw.error.tooLong", { max: 8e3 });
		default: return t(errorKeyOf(code));
	}
}

// node_modules/.pnpm/mdast-util-to-string@4.0.0/node_modules/mdast-util-to-string/lib/index.js
const emptyOptions = {};
function toString(value, options) {
	const settings = options || emptyOptions;
	return one(value, typeof settings.includeImageAlt === "boolean" ? settings.includeImageAlt : true, typeof settings.includeHtml === "boolean" ? settings.includeHtml : true);
}
function one(value, includeImageAlt, includeHtml) {
	if (node(value)) {
		if ("value" in value) return value.type === "html" && !includeHtml ? "" : value.value;
		if (includeImageAlt && "alt" in value && value.alt) return value.alt;
		if ("children" in value) return all(value.children, includeImageAlt, includeHtml);
	}
	if (Array.isArray(value)) return all(value, includeImageAlt, includeHtml);
	return "";
}
function all(values, includeImageAlt, includeHtml) {
	const result = [];
	let index = -1;
	while (++index < values.length) result[index] = one(values[index], includeImageAlt, includeHtml);
	return result.join("");
}
function node(value) {
	return Boolean(value && typeof value === "object");
}

// node_modules/.pnpm/decode-named-character-reference@1.3.0/node_modules/decode-named-character-reference/index.dom.js
const element = document.createElement("i");
function decodeNamedCharacterReference(value) {
	const characterReference = "&" + value + ";";
	element.innerHTML = characterReference;
	const character = element.textContent;
	if (character.charCodeAt(character.length - 1) === 59 && value !== "semi") return false;
	return character === characterReference ? false : character;
}

// node_modules/.pnpm/micromark-util-chunked@2.0.1/node_modules/micromark-util-chunked/index.js
function splice(list, start, remove, items) {
	const end = list.length;
	let chunkStart = 0;
	let parameters;
	if (start < 0) start = -start > end ? 0 : end + start;
	else start = start > end ? end : start;
	remove = remove > 0 ? remove : 0;
	if (items.length < 1e4) {
		parameters = Array.from(items);
		parameters.unshift(start, remove);
		list.splice(...parameters);
	} else {
		if (remove) list.splice(start, remove);
		while (chunkStart < items.length) {
			parameters = items.slice(chunkStart, chunkStart + 1e4);
			parameters.unshift(start, 0);
			list.splice(...parameters);
			chunkStart += 1e4;
			start += 1e4;
		}
	}
}
function push(list, items) {
	if (list.length > 0) {
		splice(list, list.length, 0, items);
		return list;
	}
	return items;
}

// node_modules/.pnpm/micromark-util-combine-extensions@2.0.1/node_modules/micromark-util-combine-extensions/index.js
const hasOwnProperty = {}.hasOwnProperty;
function combineExtensions(extensions) {
	const all = {};
	let index = -1;
	while (++index < extensions.length) syntaxExtension(all, extensions[index]);
	return all;
}
function syntaxExtension(all, extension) {
	let hook;
	for (hook in extension) {
		const left = (hasOwnProperty.call(all, hook) ? all[hook] : void 0) || (all[hook] = {});
		const right = extension[hook];
		let code;
		if (right) for (code in right) {
			if (!hasOwnProperty.call(left, code)) left[code] = [];
			const value = right[code];
			constructs(left[code], Array.isArray(value) ? value : value ? [value] : []);
		}
	}
}
function constructs(existing, list) {
	let index = -1;
	const before = [];
	while (++index < list.length) (list[index].add === "after" ? existing : before).push(list[index]);
	splice(existing, 0, 0, before);
}

// node_modules/.pnpm/micromark-util-decode-numeric-character-reference@2.0.2/node_modules/micromark-util-decode-numeric-character-reference/index.js
function decodeNumericCharacterReference(value, base) {
	const code = Number.parseInt(value, base);
	if (code < 9 || code === 11 || code > 13 && code < 32 || code > 126 && code < 160 || code > 55295 && code < 57344 || code > 64975 && code < 65008 || (code & 65535) === 65535 || (code & 65535) === 65534 || code > 1114111) return "�";
	return String.fromCodePoint(code);
}

// node_modules/.pnpm/micromark-util-normalize-identifier@2.0.1/node_modules/micromark-util-normalize-identifier/index.js
function normalizeIdentifier(value) {
	return value.replace(/[\t\n\r ]+/g, " ").replace(/^ | $/g, "").toLowerCase().toUpperCase();
}

// node_modules/.pnpm/micromark-util-character@2.1.1/node_modules/micromark-util-character/index.js
const asciiAlpha = regexCheck(/[A-Za-z]/);
const asciiAlphanumeric = regexCheck(/[\dA-Za-z]/);
const asciiAtext = regexCheck(/[#-'*+\--9=?A-Z^-~]/);
function asciiControl(code) {
	return code !== null && (code < 32 || code === 127);
}
const asciiDigit = regexCheck(/\d/);
const asciiHexDigit = regexCheck(/[\dA-Fa-f]/);
const asciiPunctuation = regexCheck(/[!-/:-@[-`{-~]/);
function markdownLineEnding(code) {
	return code !== null && code < -2;
}
function markdownLineEndingOrSpace(code) {
	return code !== null && (code < 0 || code === 32);
}
function markdownSpace(code) {
	return code === -2 || code === -1 || code === 32;
}
const unicodePunctuation = regexCheck(/\p{P}|\p{S}/u);
const unicodeWhitespace = regexCheck(/\s/);
function regexCheck(regex) {
	return check;
	function check(code) {
		return code !== null && code > -1 && regex.test(String.fromCharCode(code));
	}
}

// node_modules/.pnpm/micromark-factory-space@2.1.0/node_modules/micromark-factory-space/index.js
function factorySpace(effects, ok, type, max) {
	const limit = max ? max - 1 : Infinity;
	let size = 0;
	return start;
	function start(code) {
		if (markdownSpace(code)) {
			effects.enter(type);
			return prefix(code);
		}
		return ok(code);
	}
	function prefix(code) {
		if (markdownSpace(code) && size++ < limit) {
			effects.consume(code);
			return prefix;
		}
		effects.exit(type);
		return ok(code);
	}
}
function factorySpaceMinMax(effects, ok, nok, type, min, max) {
	let size = 0;
	return start;
	function start(code) {
		if (max > 0 && markdownSpace(code)) {
			effects.enter(type);
			return prefix(code);
		}
		return after(code);
	}
	function prefix(code) {
		if (markdownSpace(code) && size < max) {
			effects.consume(code);
			size++;
			return prefix;
		}
		effects.exit(type);
		return after(code);
	}
	function after(code) {
		return size >= min ? ok(code) : nok(code);
	}
}

// node_modules/.pnpm/micromark@4.0.3/node_modules/micromark/lib/initialize/content.js
const content$1 = { tokenize: initializeContent };
function initializeContent(effects) {
	const contentStart = effects.attempt(this.parser.constructs.contentInitial, afterContentStartConstruct, paragraphInitial);
	let previous;
	return contentStart;
	function afterContentStartConstruct(code) {
		if (code === null) {
			effects.consume(code);
			return;
		}
		effects.enter("lineEnding");
		effects.consume(code);
		effects.exit("lineEnding");
		return factorySpace(effects, contentStart, "linePrefix");
	}
	function paragraphInitial(code) {
		effects.enter("paragraph");
		return lineStart(code);
	}
	function lineStart(code) {
		const token = effects.enter("chunkText", {
			contentType: "text",
			previous
		});
		if (previous) previous.next = token;
		previous = token;
		return data(code);
	}
	function data(code) {
		if (code === null) {
			effects.exit("chunkText");
			effects.exit("paragraph");
			effects.consume(code);
			return;
		}
		if (markdownLineEnding(code)) {
			effects.consume(code);
			effects.exit("chunkText");
			return lineStart;
		}
		effects.consume(code);
		return data;
	}
}

// node_modules/.pnpm/micromark-util-edit-map@1.0.0/node_modules/micromark-util-edit-map/index.js
var EditMap$1 = class {
	constructor() {
		this.index = /* @__PURE__ */ new Map();
		this.map = [];
	}
	add(index, remove, add) {
		addImplementation$1(this, index, remove, add, false);
	}
	addBefore(index, remove, add) {
		addImplementation$1(this, index, remove, add, true);
	}
	consume(events) {
		this.map.sort(function(a, b) {
			return a[0] - b[0];
		});
		if (this.map.length === 0) return;
		let index = this.map.length;
		const vecs = [];
		while (index > 0) {
			index -= 1;
			vecs.push(events.slice(this.map[index][0] + this.map[index][1]), this.map[index][2]);
			events.length = this.map[index][0];
		}
		vecs.push(events.slice());
		events.length = 0;
		let slice = vecs.pop();
		while (slice) {
			for (const element of slice) events.push(element);
			slice = vecs.pop();
		}
		this.map.length = 0;
		this.index.clear();
	}
};
function addImplementation$1(editMap, at, remove, add, before) {
	if (remove === 0 && add.length === 0) return;
	const existing = editMap.index.get(at);
	if (existing) {
		existing[1] += remove;
		if (before) {
			add.push(...existing[2]);
			existing[2] = add;
		} else existing[2].push(...add);
		return;
	}
	const change = [
		at,
		remove,
		add
	];
	editMap.map.push(change);
	editMap.index.set(at, change);
}

// node_modules/.pnpm/micromark@4.0.3/node_modules/micromark/lib/initialize/document.js
const document$2 = { tokenize: initializeDocument };
const containerConstruct = { tokenize: tokenizeContainer };
function initializeDocument(effects) {
	const self = this;
	const stack = [];
	let continued = 0;
	let childFlow;
	let childToken;
	let lineStartOffset;
	return start;
	function start(code) {
		if (continued < stack.length) {
			const item = stack[continued];
			self.containerState = item[1];
			return effects.attempt(item[0].continuation, documentContinue, checkNewContainers)(code);
		}
		return checkNewContainers(code);
	}
	function documentContinue(code) {
		continued++;
		if (self.containerState._closeFlow) {
			self.containerState._closeFlow = void 0;
			if (childFlow) closeFlow();
			const indexBeforeExits = self.events.length;
			let indexBeforeFlow = indexBeforeExits;
			let point;
			while (indexBeforeFlow--) if (self.events[indexBeforeFlow][0] === "exit" && self.events[indexBeforeFlow][1].type === "chunkFlow") {
				point = self.events[indexBeforeFlow][1].end;
				break;
			}
			exitContainers(continued);
			let index = indexBeforeExits;
			while (index < self.events.length) {
				self.events[index][1].end = { ...point };
				index++;
			}
			const editMap = new EditMap$1();
			editMap.add(indexBeforeFlow + 1, 0, self.events.slice(indexBeforeExits));
			editMap.add(indexBeforeExits, index - indexBeforeExits, []);
			editMap.consume(self.events);
			return checkNewContainers(code);
		}
		return start(code);
	}
	function checkNewContainers(code) {
		if (continued === stack.length) {
			if (!childFlow) return documentContinued(code);
			if (childFlow.currentConstruct && childFlow.currentConstruct.concrete) return flowStart(code);
			self.interrupt = Boolean(childFlow.currentConstruct && !childFlow._gfmTableDynamicInterruptHack);
		}
		self.containerState = {};
		return effects.check(containerConstruct, thereIsANewContainer, thereIsNoNewContainer)(code);
	}
	function thereIsANewContainer(code) {
		if (childFlow) closeFlow();
		exitContainers(continued);
		return documentContinued(code);
	}
	function thereIsNoNewContainer(code) {
		self.parser.lazy[self.now().line] = continued !== stack.length;
		lineStartOffset = self.now().offset;
		return flowStart(code);
	}
	function documentContinued(code) {
		self.containerState = {};
		return effects.attempt(containerConstruct, containerContinue, flowStart)(code);
	}
	function containerContinue(code) {
		continued++;
		stack.push([self.currentConstruct, self.containerState]);
		return documentContinued(code);
	}
	function flowStart(code) {
		if (code === null) {
			if (childFlow) closeFlow();
			exitContainers(0);
			effects.consume(code);
			return;
		}
		childFlow = childFlow || self.parser.flow(self.now());
		effects.enter("chunkFlow", {
			_tokenizer: childFlow,
			contentType: "flow",
			previous: childToken
		});
		return flowContinue(code);
	}
	function flowContinue(code) {
		if (code === null) {
			writeToChild(effects.exit("chunkFlow"), true);
			exitContainers(0);
			effects.consume(code);
			return;
		}
		if (markdownLineEnding(code)) {
			effects.consume(code);
			writeToChild(effects.exit("chunkFlow"));
			continued = 0;
			self.interrupt = void 0;
			return start;
		}
		effects.consume(code);
		return flowContinue;
	}
	function writeToChild(token, endOfFile) {
		const stream = self.sliceStream(token);
		if (endOfFile) stream.push(null);
		token.previous = childToken;
		if (childToken) childToken.next = token;
		childToken = token;
		childFlow.defineSkip(token.start);
		childFlow.write(stream);
		if (self.parser.lazy[token.start.line]) {
			let index = childFlow.events.length;
			while (index--) if (childFlow.events[index][1].start.offset < lineStartOffset && (!childFlow.events[index][1].end || childFlow.events[index][1].end.offset > lineStartOffset)) return;
			const indexBeforeExits = self.events.length;
			let indexBeforeFlow = indexBeforeExits;
			let seen;
			let point;
			while (indexBeforeFlow--) if (self.events[indexBeforeFlow][0] === "exit" && self.events[indexBeforeFlow][1].type === "chunkFlow") {
				if (seen) {
					point = self.events[indexBeforeFlow][1].end;
					break;
				}
				seen = true;
			}
			exitContainers(continued);
			index = indexBeforeExits;
			while (index < self.events.length) {
				self.events[index][1].end = { ...point };
				index++;
			}
			const editMap = new EditMap$1();
			editMap.add(indexBeforeFlow + 1, 0, self.events.slice(indexBeforeExits));
			editMap.add(indexBeforeExits, index - indexBeforeExits, []);
			editMap.consume(self.events);
		}
	}
	function exitContainers(size) {
		let index = stack.length;
		while (index-- > size) {
			const entry = stack[index];
			self.containerState = entry[1];
			entry[0].exit.call(self, effects);
		}
		stack.length = size;
	}
	function closeFlow() {
		childFlow.write([null]);
		childToken = void 0;
		childFlow = void 0;
		self.containerState._closeFlow = void 0;
	}
}
function tokenizeContainer(effects, ok, nok) {
	return factorySpace(effects, effects.attempt(this.parser.constructs.document, ok, nok), "linePrefix", this.parser.constructs.disable.null.includes("codeIndented") ? void 0 : 4);
}

// node_modules/.pnpm/micromark-util-classify-character@2.0.1/node_modules/micromark-util-classify-character/index.js
function classifyCharacter(code) {
	if (code === null || markdownLineEndingOrSpace(code) || unicodeWhitespace(code)) return 1;
	if (unicodePunctuation(code)) return 2;
}

// node_modules/.pnpm/micromark-util-resolve-all@2.0.1/node_modules/micromark-util-resolve-all/index.js
function resolveAll(constructs, events, context) {
	const called = [];
	let index = -1;
	while (++index < constructs.length) {
		const resolve = constructs[index].resolveAll;
		if (resolve && !called.includes(resolve)) {
			events = resolve(events, context);
			called.push(resolve);
		}
	}
	return events;
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/attention.js
const attention = {
	name: "attention",
	resolveAll: resolveAllAttention,
	tokenize: tokenizeAttention
};
function resolveAllAttention(events, context) {
	let index = -1;
	let nextEvents;
	while (++index < events.length) if (events[index][0] === "enter" && events[index][1].type === "attentionSequence" && events[index][1]._close) {
		let open = index;
		while (open--) if (events[open][0] === "exit" && events[open][1].type === "attentionSequence" && events[open][1]._open && context.sliceSerialize(events[open][1]).charCodeAt(0) === context.sliceSerialize(events[index][1]).charCodeAt(0)) {
			if ((events[open][1]._close || events[index][1]._open) && (events[index][1].end.offset - events[index][1].start.offset) % 3 && !((events[open][1].end.offset - events[open][1].start.offset + events[index][1].end.offset - events[index][1].start.offset) % 3)) continue;
			const use = events[open][1].end.offset - events[open][1].start.offset > 1 && events[index][1].end.offset - events[index][1].start.offset > 1 ? 2 : 1;
			const start = { ...events[open][1].end };
			const end = { ...events[index][1].start };
			movePoint(start, -use);
			movePoint(end, use);
			const openingSequence = {
				type: use > 1 ? "strongSequence" : "emphasisSequence",
				start,
				end: { ...events[open][1].end }
			};
			const closingSequence = {
				type: use > 1 ? "strongSequence" : "emphasisSequence",
				start: { ...events[index][1].start },
				end
			};
			const text = {
				type: use > 1 ? "strongText" : "emphasisText",
				start: { ...events[open][1].end },
				end: { ...events[index][1].start }
			};
			const group = {
				type: use > 1 ? "strong" : "emphasis",
				start: { ...openingSequence.start },
				end: { ...closingSequence.end }
			};
			events[open][1].end = { ...openingSequence.start };
			events[index][1].start = { ...closingSequence.end };
			nextEvents = [];
			if (events[open][1].end.offset - events[open][1].start.offset) nextEvents = push(nextEvents, [[
				"enter",
				events[open][1],
				context
			], [
				"exit",
				events[open][1],
				context
			]]);
			nextEvents = push(nextEvents, [
				[
					"enter",
					group,
					context
				],
				[
					"enter",
					openingSequence,
					context
				],
				[
					"exit",
					openingSequence,
					context
				],
				[
					"enter",
					text,
					context
				]
			]);
			nextEvents = push(nextEvents, resolveAll(context.parser.constructs.insideSpan.null, events.slice(open + 1, index), context));
			nextEvents = push(nextEvents, [
				[
					"exit",
					text,
					context
				],
				[
					"enter",
					closingSequence,
					context
				],
				[
					"exit",
					closingSequence,
					context
				],
				[
					"exit",
					group,
					context
				]
			]);
			let offset = 0;
			if (events[index][1].end.offset - events[index][1].start.offset) {
				offset = 2;
				nextEvents = push(nextEvents, [[
					"enter",
					events[index][1],
					context
				], [
					"exit",
					events[index][1],
					context
				]]);
			}
			splice(events, open - 1, index - open + 3, nextEvents);
			index = open + nextEvents.length - offset - 2;
			break;
		}
	}
	index = -1;
	while (++index < events.length) if (events[index][1].type === "attentionSequence") events[index][1].type = "data";
	return events;
}
function tokenizeAttention(effects, ok) {
	const attentionMarkers = this.parser.constructs.attentionMarkers.null;
	const previous = this.previous;
	const before = classifyCharacter(previous);
	let marker;
	return start;
	function start(code) {
		marker = code;
		effects.enter("attentionSequence");
		return inside(code);
	}
	function inside(code) {
		if (code === marker) {
			effects.consume(code);
			return inside;
		}
		const token = effects.exit("attentionSequence");
		const after = classifyCharacter(code);
		const open = !after || after === 2 && before || attentionMarkers.includes(code) && code !== 42 && code !== 95;
		const close = !before || before === 2 && after || attentionMarkers.includes(previous) && previous !== 42 && previous !== 95;
		token._open = Boolean(marker === 42 ? open : open && (before || !close));
		token._close = Boolean(marker === 42 ? close : close && (after || !open));
		return ok(code);
	}
}
function movePoint(point, offset) {
	point.column += offset;
	point.offset += offset;
	point._bufferIndex += offset;
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/autolink.js
const autolink = {
	name: "autolink",
	tokenize: tokenizeAutolink
};
function tokenizeAutolink(effects, ok, nok) {
	let size = 0;
	return start;
	function start(code) {
		effects.enter("autolink");
		effects.enter("autolinkMarker");
		effects.consume(code);
		effects.exit("autolinkMarker");
		effects.enter("autolinkProtocol");
		return open;
	}
	function open(code) {
		if (asciiAlpha(code)) {
			effects.consume(code);
			return schemeOrEmailAtext;
		}
		if (code === 64) return nok(code);
		return emailAtext(code);
	}
	function schemeOrEmailAtext(code) {
		if (code === 43 || code === 45 || code === 46 || asciiAlphanumeric(code)) {
			size = 1;
			return schemeInsideOrEmailAtext(code);
		}
		return emailAtext(code);
	}
	function schemeInsideOrEmailAtext(code) {
		if (code === 58) {
			effects.consume(code);
			size = 0;
			return urlInside;
		}
		if ((code === 43 || code === 45 || code === 46 || asciiAlphanumeric(code)) && size++ < 32) {
			effects.consume(code);
			return schemeInsideOrEmailAtext;
		}
		size = 0;
		return emailAtext(code);
	}
	function urlInside(code) {
		if (code === 62) {
			effects.exit("autolinkProtocol");
			effects.enter("autolinkMarker");
			effects.consume(code);
			effects.exit("autolinkMarker");
			effects.exit("autolink");
			return ok;
		}
		if (code === null || code === 32 || code === 60 || asciiControl(code)) return nok(code);
		effects.consume(code);
		return urlInside;
	}
	function emailAtext(code) {
		if (code === 64) {
			effects.consume(code);
			return emailAtSignOrDot;
		}
		if (asciiAtext(code)) {
			effects.consume(code);
			return emailAtext;
		}
		return nok(code);
	}
	function emailAtSignOrDot(code) {
		return asciiAlphanumeric(code) ? emailLabel(code) : nok(code);
	}
	function emailLabel(code) {
		if (code === 46) {
			effects.consume(code);
			size = 0;
			return emailAtSignOrDot;
		}
		if (code === 62) {
			effects.exit("autolinkProtocol").type = "autolinkEmail";
			effects.enter("autolinkMarker");
			effects.consume(code);
			effects.exit("autolinkMarker");
			effects.exit("autolink");
			return ok;
		}
		return emailValue(code);
	}
	function emailValue(code) {
		if ((code === 45 || asciiAlphanumeric(code)) && size++ < 63) {
			const next = code === 45 ? emailValue : emailLabel;
			effects.consume(code);
			return next;
		}
		return nok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/blank-line.js
const blankLine = {
	partial: true,
	tokenize: tokenizeBlankLine
};
function tokenizeBlankLine(effects, ok, nok) {
	return start;
	function start(code) {
		return markdownSpace(code) ? factorySpace(effects, after, "linePrefix")(code) : after(code);
	}
	function after(code) {
		return code === null || markdownLineEnding(code) ? ok(code) : nok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/block-quote.js
const blockQuote = {
	continuation: { tokenize: tokenizeBlockQuoteContinuation },
	exit: exit$1,
	name: "blockQuote",
	tokenize: tokenizeBlockQuoteStart
};
function tokenizeBlockQuoteStart(effects, ok, nok) {
	const self = this;
	return start;
	function start(code) {
		if (code === 62) {
			const state = self.containerState;
			if (!state.open) {
				effects.enter("blockQuote", { _container: true });
				state.open = true;
			}
			effects.enter("blockQuotePrefix");
			effects.enter("blockQuoteMarker");
			effects.consume(code);
			effects.exit("blockQuoteMarker");
			return after;
		}
		return nok(code);
	}
	function after(code) {
		if (markdownSpace(code)) {
			effects.enter("blockQuotePrefixWhitespace");
			effects.consume(code);
			effects.exit("blockQuotePrefixWhitespace");
			effects.exit("blockQuotePrefix");
			return ok;
		}
		effects.exit("blockQuotePrefix");
		return ok(code);
	}
}
function tokenizeBlockQuoteContinuation(effects, ok, nok) {
	const self = this;
	return contStart;
	function contStart(code) {
		if (markdownSpace(code)) return factorySpace(effects, contBefore, "linePrefix", self.parser.constructs.disable.null.includes("codeIndented") ? void 0 : 4)(code);
		return contBefore(code);
	}
	function contBefore(code) {
		return effects.attempt(blockQuote, ok, nok)(code);
	}
}
function exit$1(effects) {
	effects.exit("blockQuote");
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/character-escape.js
const characterEscape = {
	name: "characterEscape",
	tokenize: tokenizeCharacterEscape
};
function tokenizeCharacterEscape(effects, ok, nok) {
	return start;
	function start(code) {
		effects.enter("characterEscape");
		effects.enter("escapeMarker");
		effects.consume(code);
		effects.exit("escapeMarker");
		return inside;
	}
	function inside(code) {
		if (asciiPunctuation(code)) {
			effects.enter("characterEscapeValue");
			effects.consume(code);
			effects.exit("characterEscapeValue");
			effects.exit("characterEscape");
			return ok;
		}
		return nok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/character-reference.js
const characterReference = {
	name: "characterReference",
	tokenize: tokenizeCharacterReference
};
function tokenizeCharacterReference(effects, ok, nok) {
	const self = this;
	let size = 0;
	let max;
	let test;
	return start;
	function start(code) {
		effects.enter("characterReference");
		effects.enter("characterReferenceMarker");
		effects.consume(code);
		effects.exit("characterReferenceMarker");
		return open;
	}
	function open(code) {
		if (code === 35) {
			effects.enter("characterReferenceMarkerNumeric");
			effects.consume(code);
			effects.exit("characterReferenceMarkerNumeric");
			return numeric;
		}
		effects.enter("characterReferenceValue");
		max = 31;
		test = asciiAlphanumeric;
		return value(code);
	}
	function numeric(code) {
		if (code === 88 || code === 120) {
			effects.enter("characterReferenceMarkerHexadecimal");
			effects.consume(code);
			effects.exit("characterReferenceMarkerHexadecimal");
			effects.enter("characterReferenceValue");
			max = 6;
			test = asciiHexDigit;
			return value;
		}
		effects.enter("characterReferenceValue");
		max = 7;
		test = asciiDigit;
		return value(code);
	}
	function value(code) {
		if (code === 59 && size) {
			const token = effects.exit("characterReferenceValue");
			if (test === asciiAlphanumeric && !decodeNamedCharacterReference(self.sliceSerialize(token))) return nok(code);
			effects.enter("characterReferenceMarker");
			effects.consume(code);
			effects.exit("characterReferenceMarker");
			effects.exit("characterReference");
			return ok;
		}
		if (test(code) && size++ < max) {
			effects.consume(code);
			return value;
		}
		return nok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/partial-non-lazy-continuation.js
const nonLazyContinuation = {
	partial: true,
	tokenize: tokenizeNonLazyContinuation
};
function tokenizeNonLazyContinuation(effects, ok, nok) {
	const self = this;
	return start;
	function start(code) {
		if (code === null) return nok(code);
		effects.enter("lineEnding");
		effects.consume(code);
		effects.exit("lineEnding");
		return after;
	}
	function after(code) {
		return self.parser.lazy[self.now().line] ? nok(code) : ok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/code-fenced.js
const codeFenced = {
	concrete: true,
	name: "codeFenced",
	tokenize: tokenizeCodeFenced
};
function tokenizeCodeFenced(effects, ok, nok) {
	const self = this;
	const closeStart = {
		partial: true,
		tokenize: tokenizeCloseStart
	};
	let initialPrefix = 0;
	let sizeOpen = 0;
	let marker;
	return start;
	function start(code) {
		return beforeSequenceOpen(code);
	}
	function beforeSequenceOpen(code) {
		const tail = self.events[self.events.length - 1];
		initialPrefix = tail && tail[1].type === "linePrefix" ? tail[2].sliceSerialize(tail[1], true).length : 0;
		marker = code;
		effects.enter("codeFenced");
		effects.enter("codeFencedFence");
		effects.enter("codeFencedFenceSequence");
		return sequenceOpen(code);
	}
	function sequenceOpen(code) {
		if (code === marker) {
			sizeOpen++;
			effects.consume(code);
			return sequenceOpen;
		}
		if (sizeOpen < 3) return nok(code);
		effects.exit("codeFencedFenceSequence");
		return markdownSpace(code) ? factorySpace(effects, infoBefore, "whitespace")(code) : infoBefore(code);
	}
	function infoBefore(code) {
		if (code === null || markdownLineEnding(code)) {
			effects.exit("codeFencedFence");
			return self.interrupt ? ok(code) : effects.check(nonLazyContinuation, atNonLazyBreak, after)(code);
		}
		effects.enter("codeFencedFenceInfo");
		effects.enter("chunkString", { contentType: "string" });
		return info(code);
	}
	function info(code) {
		if (code === null || markdownLineEnding(code)) {
			effects.exit("chunkString");
			effects.exit("codeFencedFenceInfo");
			return infoBefore(code);
		}
		if (markdownSpace(code)) {
			effects.exit("chunkString");
			effects.exit("codeFencedFenceInfo");
			return factorySpace(effects, metaBefore, "whitespace")(code);
		}
		if (code === 96 && code === marker) return nok(code);
		effects.consume(code);
		return info;
	}
	function metaBefore(code) {
		if (code === null || markdownLineEnding(code)) return infoBefore(code);
		effects.enter("codeFencedFenceMeta");
		effects.enter("chunkString", { contentType: "string" });
		return meta(code);
	}
	function meta(code) {
		if (code === null || markdownLineEnding(code)) {
			effects.exit("chunkString");
			effects.exit("codeFencedFenceMeta");
			return infoBefore(code);
		}
		if (code === 96 && code === marker) return nok(code);
		effects.consume(code);
		return meta;
	}
	function atNonLazyBreak(code) {
		return effects.attempt(closeStart, after, contentBefore)(code);
	}
	function contentBefore(code) {
		effects.enter("lineEnding");
		effects.consume(code);
		effects.exit("lineEnding");
		return contentStart;
	}
	function contentStart(code) {
		return initialPrefix > 0 && markdownSpace(code) ? factorySpace(effects, beforeContentChunk, "linePrefix", initialPrefix + 1)(code) : beforeContentChunk(code);
	}
	function beforeContentChunk(code) {
		if (code === null || markdownLineEnding(code)) return effects.check(nonLazyContinuation, atNonLazyBreak, after)(code);
		effects.enter("codeFlowValue");
		return contentChunk(code);
	}
	function contentChunk(code) {
		if (code === null || markdownLineEnding(code)) {
			effects.exit("codeFlowValue");
			return beforeContentChunk(code);
		}
		effects.consume(code);
		return contentChunk;
	}
	function after(code) {
		effects.exit("codeFenced");
		return ok(code);
	}
	function tokenizeCloseStart(effects, ok, nok) {
		let size = 0;
		return startBefore;
		function startBefore(code) {
			effects.enter("lineEnding");
			effects.consume(code);
			effects.exit("lineEnding");
			return start;
		}
		function start(code) {
			effects.enter("codeFencedFence");
			return markdownSpace(code) ? factorySpace(effects, beforeSequenceClose, "linePrefix", self.parser.constructs.disable.null.includes("codeIndented") ? void 0 : 4)(code) : beforeSequenceClose(code);
		}
		function beforeSequenceClose(code) {
			if (code === marker) {
				effects.enter("codeFencedFenceSequence");
				return sequenceClose(code);
			}
			return nok(code);
		}
		function sequenceClose(code) {
			if (code === marker) {
				size++;
				effects.consume(code);
				return sequenceClose;
			}
			if (size >= sizeOpen) {
				effects.exit("codeFencedFenceSequence");
				return markdownSpace(code) ? factorySpace(effects, sequenceCloseAfter, "whitespace")(code) : sequenceCloseAfter(code);
			}
			return nok(code);
		}
		function sequenceCloseAfter(code) {
			if (code === null || markdownLineEnding(code)) {
				effects.exit("codeFencedFence");
				return ok(code);
			}
			return nok(code);
		}
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/code-indented.js
const codeIndented = {
	name: "codeIndented",
	tokenize: tokenizeCodeIndented
};
const furtherStart = {
	partial: true,
	tokenize: tokenizeFurtherStart
};
function tokenizeCodeIndented(effects, ok, nok) {
	return start;
	function start(code) {
		effects.enter("codeIndented");
		return factorySpaceMinMax(effects, atBreak, nok, "linePrefix", 4, 4)(code);
	}
	function atBreak(code) {
		if (code === null) return after(code);
		if (markdownLineEnding(code)) return effects.attempt(furtherStart, atBreak, after)(code);
		effects.enter("codeFlowValue");
		return inside(code);
	}
	function inside(code) {
		if (code === null || markdownLineEnding(code)) {
			effects.exit("codeFlowValue");
			return atBreak(code);
		}
		effects.consume(code);
		return inside;
	}
	function after(code) {
		effects.exit("codeIndented");
		return ok(code);
	}
}
function tokenizeFurtherStart(effects, ok, nok) {
	const self = this;
	return furtherStart;
	function furtherStart(code) {
		if (self.parser.lazy[self.now().line]) return nok(code);
		if (markdownLineEnding(code)) {
			effects.enter("lineEnding");
			effects.consume(code);
			effects.exit("lineEnding");
			return furtherStart;
		}
		return factorySpaceMinMax(effects, ok, onNotEnoughPrefix, "linePrefix", 4, 4)(code);
	}
	function onNotEnoughPrefix(code) {
		return markdownLineEnding(code) ? furtherStart(code) : nok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/code-text.js
const codeText = {
	name: "codeText",
	previous: previous$1,
	resolve: resolveCodeText,
	tokenize: tokenizeCodeText
};
function resolveCodeText(events) {
	let tailExitIndex = events.length - 4;
	let headEnterIndex = 3;
	let index;
	let enter;
	if ((events[headEnterIndex][1].type === "lineEnding" || events[headEnterIndex][1].type === "space") && (events[tailExitIndex][1].type === "lineEnding" || events[tailExitIndex][1].type === "space")) {
		index = headEnterIndex;
		while (++index < tailExitIndex) if (events[index][1].type === "codeTextData") {
			events[headEnterIndex][1].type = "codeTextPadding";
			events[tailExitIndex][1].type = "codeTextPadding";
			headEnterIndex += 2;
			tailExitIndex -= 2;
			break;
		}
	}
	index = headEnterIndex - 1;
	tailExitIndex++;
	while (++index <= tailExitIndex) if (enter === void 0) {
		if (index !== tailExitIndex && events[index][1].type !== "lineEnding") enter = index;
	} else if (index === tailExitIndex || events[index][1].type === "lineEnding") {
		events[enter][1].type = "codeTextData";
		if (index !== enter + 2) {
			events[enter][1].end = events[index - 1][1].end;
			events.splice(enter + 2, index - enter - 2);
			tailExitIndex -= index - enter - 2;
			index = enter + 2;
		}
		enter = void 0;
	}
	return events;
}
function previous$1(code) {
	return code !== 96 || this.events[this.events.length - 1][1].type === "characterEscape";
}
function tokenizeCodeText(effects, ok, nok) {
	let sizeOpen = 0;
	let size;
	let token;
	return start;
	function start(code) {
		effects.enter("codeText");
		effects.enter("codeTextSequence");
		return sequenceOpen(code);
	}
	function sequenceOpen(code) {
		if (code === 96) {
			effects.consume(code);
			sizeOpen++;
			return sequenceOpen;
		}
		effects.exit("codeTextSequence");
		return between(code);
	}
	function between(code) {
		if (code === null) return nok(code);
		if (code === 32) {
			effects.enter("space");
			effects.consume(code);
			effects.exit("space");
			return between;
		}
		if (code === 96) {
			token = effects.enter("codeTextSequence");
			size = 0;
			return sequenceClose(code);
		}
		if (markdownLineEnding(code)) {
			effects.enter("lineEnding");
			effects.consume(code);
			effects.exit("lineEnding");
			return between;
		}
		effects.enter("codeTextData");
		return data(code);
	}
	function data(code) {
		if (code === null || code === 32 || code === 96 || markdownLineEnding(code)) {
			effects.exit("codeTextData");
			return between(code);
		}
		effects.consume(code);
		return data;
	}
	function sequenceClose(code) {
		if (code === 96) {
			effects.consume(code);
			size++;
			return sequenceClose;
		}
		if (size === sizeOpen) {
			effects.exit("codeTextSequence");
			effects.exit("codeText");
			return ok(code);
		}
		token.type = "codeTextData";
		return data(code);
	}
}

// node_modules/.pnpm/micromark-util-subtokenize@2.1.0/node_modules/micromark-util-subtokenize/lib/splice-buffer.js
var SpliceBuffer = class {
	constructor(initial) {
		this.left = initial ? [...initial] : [];
		this.right = [];
	}
	get(index) {
		if (index < 0 || index >= this.left.length + this.right.length) throw new RangeError("Cannot access index `" + index + "` in a splice buffer of size `" + (this.left.length + this.right.length) + "`");
		if (index < this.left.length) return this.left[index];
		return this.right[this.right.length - index + this.left.length - 1];
	}
	get length() {
		return this.left.length + this.right.length;
	}
	shift() {
		this.setCursor(0);
		return this.right.pop();
	}
	slice(start, end) {
		const stop = end === null || end === void 0 ? Number.POSITIVE_INFINITY : end;
		if (stop < this.left.length) return this.left.slice(start, stop);
		if (start > this.left.length) return this.right.slice(this.right.length - stop + this.left.length, this.right.length - start + this.left.length).reverse();
		return this.left.slice(start).concat(this.right.slice(this.right.length - stop + this.left.length).reverse());
	}
	splice(start, deleteCount, items) {
		const count = deleteCount || 0;
		this.setCursor(Math.trunc(start));
		const removed = this.right.splice(this.right.length - count, Number.POSITIVE_INFINITY);
		if (items) chunkedPush(this.left, items);
		return removed.reverse();
	}
	pop() {
		this.setCursor(Number.POSITIVE_INFINITY);
		return this.left.pop();
	}
	push(item) {
		this.setCursor(Number.POSITIVE_INFINITY);
		this.left.push(item);
	}
	pushMany(items) {
		this.setCursor(Number.POSITIVE_INFINITY);
		chunkedPush(this.left, items);
	}
	unshift(item) {
		this.setCursor(0);
		this.right.push(item);
	}
	unshiftMany(items) {
		this.setCursor(0);
		chunkedPush(this.right, items.reverse());
	}
	setCursor(n) {
		if (n === this.left.length || n > this.left.length && this.right.length === 0 || n < 0 && this.left.length === 0) return;
		if (n < this.left.length) {
			const removed = this.left.splice(n, Number.POSITIVE_INFINITY);
			chunkedPush(this.right, removed.reverse());
		} else {
			const removed = this.right.splice(this.left.length + this.right.length - n, Number.POSITIVE_INFINITY);
			chunkedPush(this.left, removed.reverse());
		}
	}
};
function chunkedPush(list, right) {
	let chunkStart = 0;
	if (right.length < 1e4) list.push(...right);
	else while (chunkStart < right.length) {
		list.push(...right.slice(chunkStart, chunkStart + 1e4));
		chunkStart += 1e4;
	}
}

// node_modules/.pnpm/micromark-util-subtokenize@2.1.0/node_modules/micromark-util-subtokenize/index.js
function subtokenize(eventsArray) {
	const jumps = {};
	let index = -1;
	let event;
	let lineIndex;
	let otherIndex;
	let otherEvent;
	let parameters;
	let subevents;
	let more;
	const events = new SpliceBuffer(eventsArray);
	while (++index < events.length) {
		while (index in jumps) index = jumps[index];
		event = events.get(index);
		if (index && event[1].type === "chunkFlow" && events.get(index - 1)[1].type === "listItemPrefix") {
			subevents = event[1]._tokenizer.events;
			otherIndex = 0;
			if (otherIndex < subevents.length && subevents[otherIndex][1].type === "lineEndingBlank") otherIndex += 2;
			if (otherIndex < subevents.length && subevents[otherIndex][1].type === "content") while (++otherIndex < subevents.length) {
				if (subevents[otherIndex][1].type === "content") break;
				if (subevents[otherIndex][1].type === "chunkText") {
					subevents[otherIndex][1]._isInFirstContentOfListItem = true;
					otherIndex++;
				}
			}
		}
		if (event[0] === "enter") {
			if (event[1].contentType) {
				Object.assign(jumps, subcontent(events, index));
				index = jumps[index];
				more = true;
			}
		} else if (event[1]._container) {
			otherIndex = index;
			lineIndex = void 0;
			while (otherIndex--) {
				otherEvent = events.get(otherIndex);
				if (otherEvent[1].type === "lineEnding" || otherEvent[1].type === "lineEndingBlank") {
					if (otherEvent[0] === "enter") {
						if (lineIndex) events.get(lineIndex)[1].type = "lineEndingBlank";
						otherEvent[1].type = "lineEnding";
						lineIndex = otherIndex;
					}
				} else if (otherEvent[1].type === "linePrefix" || otherEvent[1].type === "listItemIndent") {} else break;
			}
			if (lineIndex) {
				event[1].end = { ...events.get(lineIndex)[1].start };
				parameters = events.slice(lineIndex, index);
				parameters.unshift(event);
				events.splice(lineIndex, index - lineIndex + 1, parameters);
			}
		}
	}
	splice(eventsArray, 0, Number.POSITIVE_INFINITY, events.slice(0));
	return !more;
}
function subcontent(events, eventIndex) {
	const token = events.get(eventIndex)[1];
	const context = events.get(eventIndex)[2];
	let startPosition = eventIndex - 1;
	const startPositions = [];
	let tokenizer = token._tokenizer;
	if (!tokenizer) {
		tokenizer = context.parser[token.contentType](token.start);
		if (token._contentTypeTextTrailing) tokenizer._contentTypeTextTrailing = true;
	}
	const childEvents = tokenizer.events;
	const jumps = [];
	const gaps = {};
	let stream;
	let previous;
	let index = -1;
	let current = token;
	let adjust = 0;
	let start = 0;
	const breaks = [start];
	while (current) {
		while (events.get(++startPosition)[1] !== current);
		startPositions.push(startPosition);
		if (!current._tokenizer) {
			stream = context.sliceStream(current);
			if (!current.next) stream.push(null);
			if (previous) tokenizer.defineSkip(current.start);
			if (current._isInFirstContentOfListItem) tokenizer._gfmTasklistFirstContentOfListItem = true;
			tokenizer.write(stream);
			if (current._isInFirstContentOfListItem) tokenizer._gfmTasklistFirstContentOfListItem = void 0;
		}
		previous = current;
		current = current.next;
	}
	current = token;
	while (++index < childEvents.length) if (childEvents[index][0] === "exit" && childEvents[index - 1][0] === "enter" && childEvents[index][1].type === childEvents[index - 1][1].type && childEvents[index][1].start.line !== childEvents[index][1].end.line) {
		start = index + 1;
		breaks.push(start);
		current._tokenizer = void 0;
		current.previous = void 0;
		current = current.next;
	}
	tokenizer.events = [];
	if (current) {
		current._tokenizer = void 0;
		current.previous = void 0;
	} else breaks.pop();
	index = breaks.length;
	while (index--) {
		const slice = childEvents.slice(breaks[index], breaks[index + 1]);
		const start = startPositions.pop();
		jumps.push([start, start + slice.length - 1]);
		events.splice(start, 2, slice);
	}
	jumps.reverse();
	index = -1;
	while (++index < jumps.length) {
		gaps[adjust + jumps[index][0]] = adjust + jumps[index][1];
		adjust += jumps[index][1] - jumps[index][0] - 1;
	}
	return gaps;
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/content.js
const content = {
	resolve: resolveContent,
	tokenize: tokenizeContent
};
const continuationConstruct = {
	partial: true,
	tokenize: tokenizeContinuation
};
function resolveContent(events) {
	subtokenize(events);
	return events;
}
function tokenizeContent(effects, ok) {
	let previous;
	return chunkStart;
	function chunkStart(code) {
		effects.enter("content");
		previous = effects.enter("chunkContent", { contentType: "content" });
		return chunkInside(code);
	}
	function chunkInside(code) {
		if (code === null) return contentEnd(code);
		if (markdownLineEnding(code)) return effects.check(continuationConstruct, contentContinue, contentEnd)(code);
		effects.consume(code);
		return chunkInside;
	}
	function contentEnd(code) {
		effects.exit("chunkContent");
		effects.exit("content");
		return ok(code);
	}
	function contentContinue(code) {
		effects.consume(code);
		effects.exit("chunkContent");
		previous.next = effects.enter("chunkContent", {
			contentType: "content",
			previous
		});
		previous = previous.next;
		return chunkInside;
	}
}
function tokenizeContinuation(effects, ok, nok) {
	const self = this;
	return startLookahead;
	function startLookahead(code) {
		effects.exit("chunkContent");
		effects.enter("lineEnding");
		effects.consume(code);
		effects.exit("lineEnding");
		return factorySpace(effects, prefixed, "linePrefix");
	}
	function prefixed(code) {
		if (code === null || markdownLineEnding(code)) return nok(code);
		const tail = self.events[self.events.length - 1];
		if (!self.parser.constructs.disable.null.includes("codeIndented") && tail && tail[1].type === "linePrefix" && tail[2].sliceSerialize(tail[1], true).length >= 4) return ok(code);
		return effects.interrupt(self.parser.constructs.flow, nok, ok)(code);
	}
}

// node_modules/.pnpm/micromark-factory-destination@2.0.1/node_modules/micromark-factory-destination/index.js
function factoryDestination(effects, ok, nok, type, literalType, literalMarkerType, rawType, stringType, max) {
	const limit = max || Number.POSITIVE_INFINITY;
	let balance = 0;
	return start;
	function start(code) {
		if (code === 60) {
			effects.enter(type);
			effects.enter(literalType);
			effects.enter(literalMarkerType);
			effects.consume(code);
			effects.exit(literalMarkerType);
			return enclosedBefore;
		}
		if (code === null || code === 32 || code === 41 || asciiControl(code)) return nok(code);
		effects.enter(type);
		effects.enter(rawType);
		effects.enter(stringType);
		effects.enter("chunkString", { contentType: "string" });
		return raw(code);
	}
	function enclosedBefore(code) {
		if (code === 62) {
			effects.enter(literalMarkerType);
			effects.consume(code);
			effects.exit(literalMarkerType);
			effects.exit(literalType);
			effects.exit(type);
			return ok;
		}
		effects.enter(stringType);
		effects.enter("chunkString", { contentType: "string" });
		return enclosed(code);
	}
	function enclosed(code) {
		if (code === 62) {
			effects.exit("chunkString");
			effects.exit(stringType);
			return enclosedBefore(code);
		}
		if (code === null || code === 60 || markdownLineEnding(code)) return nok(code);
		effects.consume(code);
		return code === 92 ? enclosedEscape : enclosed;
	}
	function enclosedEscape(code) {
		if (code === 60 || code === 62 || code === 92) {
			effects.consume(code);
			return enclosed;
		}
		return enclosed(code);
	}
	function raw(code) {
		if (!balance && (code === null || code === 41 || markdownLineEndingOrSpace(code))) {
			effects.exit("chunkString");
			effects.exit(stringType);
			effects.exit(rawType);
			effects.exit(type);
			return ok(code);
		}
		if (balance < limit && code === 40) {
			effects.consume(code);
			balance++;
			return raw;
		}
		if (code === 41) {
			effects.consume(code);
			balance--;
			return raw;
		}
		if (code === null || code === 32 || code === 40 || asciiControl(code)) return nok(code);
		effects.consume(code);
		return code === 92 ? rawEscape : raw;
	}
	function rawEscape(code) {
		if (code === 40 || code === 41 || code === 92) {
			effects.consume(code);
			return raw;
		}
		return raw(code);
	}
}

// node_modules/.pnpm/micromark-factory-label@2.0.1/node_modules/micromark-factory-label/index.js
function factoryLabel(effects, ok, nok, type, markerType, stringType) {
	const self = this;
	let size = 0;
	let seen;
	return start;
	function start(code) {
		effects.enter(type);
		effects.enter(markerType);
		effects.consume(code);
		effects.exit(markerType);
		effects.enter(stringType);
		return atBreak;
	}
	function atBreak(code) {
		if (size > 999 || code === null || code === 91 || code === 93 && !seen || 
		/* c8 ignore next 3 */
		code === 94 && !size && "_hiddenFootnoteSupport" in self.parser.constructs) return nok(code);
		if (code === 93) {
			effects.exit(stringType);
			effects.enter(markerType);
			effects.consume(code);
			effects.exit(markerType);
			effects.exit(type);
			return ok;
		}
		if (markdownLineEnding(code)) {
			effects.enter("lineEnding");
			effects.consume(code);
			effects.exit("lineEnding");
			return atBreak;
		}
		effects.enter("chunkString", { contentType: "string" });
		return labelInside(code);
	}
	function labelInside(code) {
		if (code === null || code === 91 || code === 93 || markdownLineEnding(code) || size++ > 999) {
			effects.exit("chunkString");
			return atBreak(code);
		}
		effects.consume(code);
		if (!seen) seen = !markdownSpace(code);
		return code === 92 ? labelEscape : labelInside;
	}
	function labelEscape(code) {
		if (code === 91 || code === 92 || code === 93) {
			effects.consume(code);
			size++;
			return labelInside;
		}
		return labelInside(code);
	}
}

// node_modules/.pnpm/micromark-factory-title@2.0.1/node_modules/micromark-factory-title/index.js
function factoryTitle(effects, ok, nok, type, markerType, stringType) {
	let marker;
	return start;
	function start(code) {
		if (code === 34 || code === 39 || code === 40) {
			effects.enter(type);
			effects.enter(markerType);
			effects.consume(code);
			effects.exit(markerType);
			marker = code === 40 ? 41 : code;
			return begin;
		}
		return nok(code);
	}
	function begin(code) {
		if (code === marker) {
			effects.enter(markerType);
			effects.consume(code);
			effects.exit(markerType);
			effects.exit(type);
			return ok;
		}
		effects.enter(stringType);
		return atBreak(code);
	}
	function atBreak(code) {
		if (code === marker) {
			effects.exit(stringType);
			return begin(marker);
		}
		if (code === null) return nok(code);
		if (markdownLineEnding(code)) {
			effects.enter("lineEnding");
			effects.consume(code);
			effects.exit("lineEnding");
			return factorySpace(effects, atBreak, "linePrefix");
		}
		effects.enter("chunkString", { contentType: "string" });
		return inside(code);
	}
	function inside(code) {
		if (code === marker || code === null || markdownLineEnding(code)) {
			effects.exit("chunkString");
			return atBreak(code);
		}
		effects.consume(code);
		return code === 92 ? escape : inside;
	}
	function escape(code) {
		if (code === marker || code === 92) {
			effects.consume(code);
			return inside;
		}
		return inside(code);
	}
}

// node_modules/.pnpm/micromark-factory-whitespace@2.0.1/node_modules/micromark-factory-whitespace/index.js
function factoryWhitespace(effects, ok) {
	let seen;
	return start;
	function start(code) {
		if (markdownLineEnding(code)) {
			effects.enter("lineEnding");
			effects.consume(code);
			effects.exit("lineEnding");
			seen = true;
			return start;
		}
		if (markdownSpace(code)) return factorySpace(effects, start, seen ? "linePrefix" : "lineSuffix")(code);
		return ok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/definition.js
const definition = {
	name: "definition",
	tokenize: tokenizeDefinition
};
const titleBefore = {
	partial: true,
	tokenize: tokenizeTitleBefore
};
function tokenizeDefinition(effects, ok, nok) {
	const self = this;
	let identifier;
	return start;
	function start(code) {
		effects.enter("definition");
		return before(code);
	}
	function before(code) {
		return factoryLabel.call(self, effects, labelAfter, nok, "definitionLabel", "definitionLabelMarker", "definitionLabelString")(code);
	}
	function labelAfter(code) {
		identifier = normalizeIdentifier(self.sliceSerialize(self.events[self.events.length - 1][1]).slice(1, -1));
		if (code === 58) {
			effects.enter("definitionMarker");
			effects.consume(code);
			effects.exit("definitionMarker");
			return markerAfter;
		}
		return nok(code);
	}
	function markerAfter(code) {
		return markdownLineEndingOrSpace(code) ? factoryWhitespace(effects, destinationBefore)(code) : destinationBefore(code);
	}
	function destinationBefore(code) {
		return factoryDestination(effects, destinationAfter, nok, "definitionDestination", "definitionDestinationLiteral", "definitionDestinationLiteralMarker", "definitionDestinationRaw", "definitionDestinationString")(code);
	}
	function destinationAfter(code) {
		return effects.attempt(titleBefore, after, after)(code);
	}
	function after(code) {
		return markdownSpace(code) ? factorySpace(effects, afterWhitespace, "whitespace")(code) : afterWhitespace(code);
	}
	function afterWhitespace(code) {
		if (code === null || markdownLineEnding(code)) {
			effects.exit("definition");
			self.parser.defined.push(identifier);
			return ok(code);
		}
		return nok(code);
	}
}
function tokenizeTitleBefore(effects, ok, nok) {
	return titleBefore;
	function titleBefore(code) {
		return markdownLineEndingOrSpace(code) ? factoryWhitespace(effects, beforeMarker)(code) : nok(code);
	}
	function beforeMarker(code) {
		return factoryTitle(effects, titleAfter, nok, "definitionTitle", "definitionTitleMarker", "definitionTitleString")(code);
	}
	function titleAfter(code) {
		return markdownSpace(code) ? factorySpace(effects, titleAfterOptionalWhitespace, "whitespace")(code) : titleAfterOptionalWhitespace(code);
	}
	function titleAfterOptionalWhitespace(code) {
		return code === null || markdownLineEnding(code) ? ok(code) : nok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/hard-break-escape.js
const hardBreakEscape = {
	name: "hardBreakEscape",
	tokenize: tokenizeHardBreakEscape
};
function tokenizeHardBreakEscape(effects, ok, nok) {
	return start;
	function start(code) {
		effects.enter("hardBreakEscape");
		effects.consume(code);
		return after;
	}
	function after(code) {
		if (markdownLineEnding(code)) {
			effects.exit("hardBreakEscape");
			return ok(code);
		}
		return nok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/heading-atx.js
const headingAtx = {
	name: "headingAtx",
	resolve: resolveHeadingAtx,
	tokenize: tokenizeHeadingAtx
};
function resolveHeadingAtx(events, context) {
	let contentEnd = events.length - 2;
	let contentStart = 3;
	if (events[contentStart][1].type === "whitespace") contentStart += 2;
	if (contentEnd - 2 > contentStart && events[contentEnd][1].type === "whitespace") contentEnd -= 2;
	if (events[contentEnd][1].type === "atxHeadingSequence" && (contentStart === contentEnd - 1 || contentEnd - 4 > contentStart && events[contentEnd - 2][1].type === "whitespace")) contentEnd -= contentStart + 1 === contentEnd ? 2 : 4;
	if (contentEnd > contentStart) {
		const content = {
			type: "atxHeadingText",
			start: events[contentStart][1].start,
			end: events[contentEnd][1].end
		};
		const text = {
			type: "chunkText",
			start: events[contentStart][1].start,
			end: events[contentEnd][1].end,
			contentType: "text"
		};
		splice(events, contentStart, contentEnd - contentStart + 1, [
			[
				"enter",
				content,
				context
			],
			[
				"enter",
				text,
				context
			],
			[
				"exit",
				text,
				context
			],
			[
				"exit",
				content,
				context
			]
		]);
	}
	return events;
}
function tokenizeHeadingAtx(effects, ok, nok) {
	let size = 0;
	return start;
	function start(code) {
		effects.enter("atxHeading");
		return before(code);
	}
	function before(code) {
		effects.enter("atxHeadingSequence");
		return sequenceOpen(code);
	}
	function sequenceOpen(code) {
		if (code === 35 && size++ < 6) {
			effects.consume(code);
			return sequenceOpen;
		}
		if (code === null || markdownLineEndingOrSpace(code)) {
			effects.exit("atxHeadingSequence");
			return atBreak(code);
		}
		return nok(code);
	}
	function atBreak(code) {
		if (code === 35) {
			effects.enter("atxHeadingSequence");
			return sequenceFurther(code);
		}
		if (code === null || markdownLineEnding(code)) {
			effects.exit("atxHeading");
			return ok(code);
		}
		if (markdownSpace(code)) return factorySpace(effects, atBreak, "whitespace")(code);
		effects.enter("atxHeadingText");
		return data(code);
	}
	function sequenceFurther(code) {
		if (code === 35) {
			effects.consume(code);
			return sequenceFurther;
		}
		effects.exit("atxHeadingSequence");
		return atBreak(code);
	}
	function data(code) {
		if (code === null || code === 35 || markdownLineEndingOrSpace(code)) {
			effects.exit("atxHeadingText");
			return atBreak(code);
		}
		effects.consume(code);
		return data;
	}
}

// node_modules/.pnpm/micromark-util-html-tag-name@2.0.1/node_modules/micromark-util-html-tag-name/index.js
const htmlBlockNames = [
	"address",
	"article",
	"aside",
	"base",
	"basefont",
	"blockquote",
	"body",
	"caption",
	"center",
	"col",
	"colgroup",
	"dd",
	"details",
	"dialog",
	"dir",
	"div",
	"dl",
	"dt",
	"fieldset",
	"figcaption",
	"figure",
	"footer",
	"form",
	"frame",
	"frameset",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"head",
	"header",
	"hr",
	"html",
	"iframe",
	"legend",
	"li",
	"link",
	"main",
	"menu",
	"menuitem",
	"nav",
	"noframes",
	"ol",
	"optgroup",
	"option",
	"p",
	"param",
	"search",
	"section",
	"summary",
	"table",
	"tbody",
	"td",
	"tfoot",
	"th",
	"thead",
	"title",
	"tr",
	"track",
	"ul"
];
const htmlRawNames = [
	"pre",
	"script",
	"style",
	"textarea"
];

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/html-flow.js
const htmlFlow = {
	concrete: true,
	name: "htmlFlow",
	resolveTo: resolveToHtmlFlow,
	tokenize: tokenizeHtmlFlow
};
const blankLineBefore = {
	partial: true,
	tokenize: tokenizeBlankLineBefore
};
function resolveToHtmlFlow(events) {
	let index = events.length;
	while (index--) if (events[index][0] === "enter" && events[index][1].type === "htmlFlow") break;
	if (index > 1 && events[index - 2][1].type === "linePrefix") {
		events[index][1].start = events[index - 2][1].start;
		events[index + 1][1].start = events[index - 2][1].start;
		events.splice(index - 2, 2);
	}
	return events;
}
function tokenizeHtmlFlow(effects, ok, nok) {
	const self = this;
	let marker;
	let closingTag;
	let buffer;
	let index;
	let markerB;
	return start;
	function start(code) {
		return before(code);
	}
	function before(code) {
		effects.enter("htmlFlow");
		effects.enter("htmlFlowData");
		effects.consume(code);
		return open;
	}
	function open(code) {
		if (code === 33) {
			effects.consume(code);
			return declarationOpen;
		}
		if (code === 47) {
			effects.consume(code);
			closingTag = true;
			return tagCloseStart;
		}
		if (code === 63) {
			effects.consume(code);
			marker = 3;
			return self.interrupt ? ok : continuationDeclarationInside;
		}
		if (asciiAlpha(code)) {
			effects.consume(code);
			buffer = String.fromCharCode(code);
			return tagName;
		}
		return nok(code);
	}
	function declarationOpen(code) {
		if (code === 45) {
			effects.consume(code);
			marker = 2;
			return commentOpenInside;
		}
		if (code === 91) {
			effects.consume(code);
			marker = 5;
			index = 0;
			return cdataOpenInside;
		}
		if (asciiAlpha(code)) {
			effects.consume(code);
			marker = 4;
			return self.interrupt ? ok : continuationDeclarationInside;
		}
		return nok(code);
	}
	function commentOpenInside(code) {
		if (code === 45) {
			effects.consume(code);
			return self.interrupt ? ok : continuationDeclarationInside;
		}
		return nok(code);
	}
	function cdataOpenInside(code) {
		if (code === "CDATA[".charCodeAt(index++)) {
			effects.consume(code);
			if (index === 6) return self.interrupt ? ok : continuation;
			return cdataOpenInside;
		}
		return nok(code);
	}
	function tagCloseStart(code) {
		if (asciiAlpha(code)) {
			effects.consume(code);
			buffer = String.fromCharCode(code);
			return tagName;
		}
		return nok(code);
	}
	function tagName(code) {
		if (code === null || code === 47 || code === 62 || markdownLineEndingOrSpace(code)) {
			const slash = code === 47;
			const name = buffer.toLowerCase();
			if (!slash && !closingTag && htmlRawNames.includes(name)) {
				marker = 1;
				return self.interrupt ? ok(code) : continuation(code);
			}
			if (htmlBlockNames.includes(buffer.toLowerCase())) {
				marker = 6;
				if (slash) {
					effects.consume(code);
					return basicSelfClosing;
				}
				return self.interrupt ? ok(code) : continuation(code);
			}
			marker = 7;
			return self.interrupt && !self.parser.lazy[self.now().line] ? nok(code) : closingTag ? completeClosingTagAfter(code) : completeAttributeNameBefore(code);
		}
		if (code === 45 || asciiAlphanumeric(code)) {
			effects.consume(code);
			buffer += String.fromCharCode(code);
			return tagName;
		}
		return nok(code);
	}
	function basicSelfClosing(code) {
		if (code === 62) {
			effects.consume(code);
			return self.interrupt ? ok : continuation;
		}
		return nok(code);
	}
	function completeClosingTagAfter(code) {
		if (markdownSpace(code)) {
			effects.consume(code);
			return completeClosingTagAfter;
		}
		return completeEnd(code);
	}
	function completeAttributeNameBefore(code) {
		if (code === 47) {
			effects.consume(code);
			return completeEnd;
		}
		if (code === 58 || code === 95 || asciiAlpha(code)) {
			effects.consume(code);
			return completeAttributeName;
		}
		if (markdownSpace(code)) {
			effects.consume(code);
			return completeAttributeNameBefore;
		}
		return completeEnd(code);
	}
	function completeAttributeName(code) {
		if (code === 45 || code === 46 || code === 58 || code === 95 || asciiAlphanumeric(code)) {
			effects.consume(code);
			return completeAttributeName;
		}
		return completeAttributeNameAfter(code);
	}
	function completeAttributeNameAfter(code) {
		if (code === 61) {
			effects.consume(code);
			return completeAttributeValueBefore;
		}
		if (markdownSpace(code)) {
			effects.consume(code);
			return completeAttributeNameAfter;
		}
		return completeAttributeNameBefore(code);
	}
	function completeAttributeValueBefore(code) {
		if (code === null || code === 60 || code === 61 || code === 62 || code === 96) return nok(code);
		if (code === 34 || code === 39) {
			effects.consume(code);
			markerB = code;
			return completeAttributeValueQuoted;
		}
		if (markdownSpace(code)) {
			effects.consume(code);
			return completeAttributeValueBefore;
		}
		return completeAttributeValueUnquoted(code);
	}
	function completeAttributeValueQuoted(code) {
		if (code === markerB) {
			effects.consume(code);
			markerB = null;
			return completeAttributeValueQuotedAfter;
		}
		if (code === null || markdownLineEnding(code)) return nok(code);
		effects.consume(code);
		return completeAttributeValueQuoted;
	}
	function completeAttributeValueUnquoted(code) {
		if (code === null || code === 34 || code === 39 || code === 47 || code === 60 || code === 61 || code === 62 || code === 96 || markdownLineEndingOrSpace(code)) return completeAttributeNameAfter(code);
		effects.consume(code);
		return completeAttributeValueUnquoted;
	}
	function completeAttributeValueQuotedAfter(code) {
		if (code === 47 || code === 62 || markdownSpace(code)) return completeAttributeNameBefore(code);
		return nok(code);
	}
	function completeEnd(code) {
		if (code === 62) {
			effects.consume(code);
			return completeAfter;
		}
		return nok(code);
	}
	function completeAfter(code) {
		if (code === null || markdownLineEnding(code)) return continuation(code);
		if (markdownSpace(code)) {
			effects.consume(code);
			return completeAfter;
		}
		return nok(code);
	}
	function continuation(code) {
		if (code === 45 && marker === 2) {
			effects.consume(code);
			return continuationCommentInside;
		}
		if (code === 60 && marker === 1) {
			effects.consume(code);
			return continuationRawTagOpen;
		}
		if (code === 62 && marker === 4) {
			effects.consume(code);
			return continuationClose;
		}
		if (code === 63 && marker === 3) {
			effects.consume(code);
			return continuationDeclarationInside;
		}
		if (code === 93 && marker === 5) {
			effects.consume(code);
			return continuationCdataInside;
		}
		if (markdownLineEnding(code) && (marker === 6 || marker === 7)) {
			effects.exit("htmlFlowData");
			return effects.check(blankLineBefore, continuationAfter, continuationStart)(code);
		}
		if (code === null || markdownLineEnding(code)) {
			effects.exit("htmlFlowData");
			return continuationStart(code);
		}
		effects.consume(code);
		return continuation;
	}
	function continuationStart(code) {
		return effects.check(nonLazyContinuation, continuationStartNonLazy, continuationAfter)(code);
	}
	function continuationStartNonLazy(code) {
		effects.enter("lineEnding");
		effects.consume(code);
		effects.exit("lineEnding");
		return continuationBefore;
	}
	function continuationBefore(code) {
		if (code === null || markdownLineEnding(code)) return continuationStart(code);
		effects.enter("htmlFlowData");
		return continuation(code);
	}
	function continuationCommentInside(code) {
		if (code === 45) {
			effects.consume(code);
			return continuationDeclarationInside;
		}
		return continuation(code);
	}
	function continuationRawTagOpen(code) {
		if (code === 47) {
			effects.consume(code);
			buffer = "";
			return continuationRawEndTag;
		}
		return continuation(code);
	}
	function continuationRawEndTag(code) {
		if (code === 62) {
			const name = buffer.toLowerCase();
			if (htmlRawNames.includes(name)) {
				effects.consume(code);
				return continuationClose;
			}
			return continuation(code);
		}
		if (asciiAlpha(code) && buffer.length < 8) {
			effects.consume(code);
			buffer += String.fromCharCode(code);
			return continuationRawEndTag;
		}
		return continuation(code);
	}
	function continuationCdataInside(code) {
		if (code === 93) {
			effects.consume(code);
			return continuationDeclarationInside;
		}
		return continuation(code);
	}
	function continuationDeclarationInside(code) {
		if (code === 62) {
			effects.consume(code);
			return continuationClose;
		}
		if (code === 45 && marker === 2) {
			effects.consume(code);
			return continuationDeclarationInside;
		}
		return continuation(code);
	}
	function continuationClose(code) {
		if (code === null || markdownLineEnding(code)) {
			effects.exit("htmlFlowData");
			return continuationAfter(code);
		}
		effects.consume(code);
		return continuationClose;
	}
	function continuationAfter(code) {
		effects.exit("htmlFlow");
		return ok(code);
	}
}
function tokenizeBlankLineBefore(effects, ok, nok) {
	return start;
	function start(code) {
		effects.enter("lineEnding");
		effects.consume(code);
		effects.exit("lineEnding");
		return effects.attempt(blankLine, ok, nok);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/html-text.js
const htmlText = {
	name: "htmlText",
	tokenize: tokenizeHtmlText
};
function tokenizeHtmlText(effects, ok, nok) {
	const self = this;
	let marker;
	let index;
	let returnState;
	return start;
	function start(code) {
		effects.enter("htmlText");
		effects.enter("htmlTextData");
		effects.consume(code);
		return open;
	}
	function open(code) {
		if (code === 33) {
			effects.consume(code);
			return declarationOpen;
		}
		if (code === 47) {
			effects.consume(code);
			return tagCloseStart;
		}
		if (code === 63) {
			effects.consume(code);
			return instruction;
		}
		if (asciiAlpha(code)) {
			effects.consume(code);
			return tagOpen;
		}
		return nok(code);
	}
	function declarationOpen(code) {
		if (code === 45) {
			effects.consume(code);
			return commentOpenInside;
		}
		if (code === 91) {
			effects.consume(code);
			index = 0;
			return cdataOpenInside;
		}
		if (asciiAlpha(code)) {
			effects.consume(code);
			return declaration;
		}
		return nok(code);
	}
	function commentOpenInside(code) {
		if (code === 45) {
			effects.consume(code);
			return commentEnd;
		}
		return nok(code);
	}
	function comment(code) {
		if (code === null) return nok(code);
		if (code === 45) {
			effects.consume(code);
			return commentClose;
		}
		if (markdownLineEnding(code)) {
			returnState = comment;
			return lineEndingBefore(code);
		}
		effects.consume(code);
		return comment;
	}
	function commentClose(code) {
		if (code === 45) {
			effects.consume(code);
			return commentEnd;
		}
		return comment(code);
	}
	function commentEnd(code) {
		return code === 62 ? end(code) : code === 45 ? commentClose(code) : comment(code);
	}
	function cdataOpenInside(code) {
		if (code === "CDATA[".charCodeAt(index++)) {
			effects.consume(code);
			return index === 6 ? cdata : cdataOpenInside;
		}
		return nok(code);
	}
	function cdata(code) {
		if (code === null) return nok(code);
		if (code === 93) {
			effects.consume(code);
			return cdataClose;
		}
		if (markdownLineEnding(code)) {
			returnState = cdata;
			return lineEndingBefore(code);
		}
		effects.consume(code);
		return cdata;
	}
	function cdataClose(code) {
		if (code === 93) {
			effects.consume(code);
			return cdataEnd;
		}
		return cdata(code);
	}
	function cdataEnd(code) {
		if (code === 62) return end(code);
		if (code === 93) {
			effects.consume(code);
			return cdataEnd;
		}
		return cdata(code);
	}
	function declaration(code) {
		if (code === null || code === 62) return end(code);
		if (markdownLineEnding(code)) {
			returnState = declaration;
			return lineEndingBefore(code);
		}
		effects.consume(code);
		return declaration;
	}
	function instruction(code) {
		if (code === null) return nok(code);
		if (code === 63) {
			effects.consume(code);
			return instructionClose;
		}
		if (markdownLineEnding(code)) {
			returnState = instruction;
			return lineEndingBefore(code);
		}
		effects.consume(code);
		return instruction;
	}
	function instructionClose(code) {
		return code === 62 ? end(code) : instruction(code);
	}
	function tagCloseStart(code) {
		if (asciiAlpha(code)) {
			effects.consume(code);
			return tagClose;
		}
		return nok(code);
	}
	function tagClose(code) {
		if (code === 45 || asciiAlphanumeric(code)) {
			effects.consume(code);
			return tagClose;
		}
		return tagCloseBetween(code);
	}
	function tagCloseBetween(code) {
		if (markdownLineEnding(code)) {
			returnState = tagCloseBetween;
			return lineEndingBefore(code);
		}
		if (markdownSpace(code)) {
			effects.consume(code);
			return tagCloseBetween;
		}
		return end(code);
	}
	function tagOpen(code) {
		if (code === 45 || asciiAlphanumeric(code)) {
			effects.consume(code);
			return tagOpen;
		}
		if (code === 47 || code === 62 || markdownLineEndingOrSpace(code)) return tagOpenBetween(code);
		return nok(code);
	}
	function tagOpenBetween(code) {
		if (code === 47) {
			effects.consume(code);
			return end;
		}
		if (code === 58 || code === 95 || asciiAlpha(code)) {
			effects.consume(code);
			return tagOpenAttributeName;
		}
		if (markdownLineEnding(code)) {
			returnState = tagOpenBetween;
			return lineEndingBefore(code);
		}
		if (markdownSpace(code)) {
			effects.consume(code);
			return tagOpenBetween;
		}
		return end(code);
	}
	function tagOpenAttributeName(code) {
		if (code === 45 || code === 46 || code === 58 || code === 95 || asciiAlphanumeric(code)) {
			effects.consume(code);
			return tagOpenAttributeName;
		}
		return tagOpenAttributeNameAfter(code);
	}
	function tagOpenAttributeNameAfter(code) {
		if (code === 61) {
			effects.consume(code);
			return tagOpenAttributeValueBefore;
		}
		if (markdownLineEnding(code)) {
			returnState = tagOpenAttributeNameAfter;
			return lineEndingBefore(code);
		}
		if (markdownSpace(code)) {
			effects.consume(code);
			return tagOpenAttributeNameAfter;
		}
		return tagOpenBetween(code);
	}
	function tagOpenAttributeValueBefore(code) {
		if (code === null || code === 60 || code === 61 || code === 62 || code === 96) return nok(code);
		if (code === 34 || code === 39) {
			effects.consume(code);
			marker = code;
			return tagOpenAttributeValueQuoted;
		}
		if (markdownLineEnding(code)) {
			returnState = tagOpenAttributeValueBefore;
			return lineEndingBefore(code);
		}
		if (markdownSpace(code)) {
			effects.consume(code);
			return tagOpenAttributeValueBefore;
		}
		effects.consume(code);
		return tagOpenAttributeValueUnquoted;
	}
	function tagOpenAttributeValueQuoted(code) {
		if (code === marker) {
			effects.consume(code);
			marker = void 0;
			return tagOpenAttributeValueQuotedAfter;
		}
		if (code === null) return nok(code);
		if (markdownLineEnding(code)) {
			returnState = tagOpenAttributeValueQuoted;
			return lineEndingBefore(code);
		}
		effects.consume(code);
		return tagOpenAttributeValueQuoted;
	}
	function tagOpenAttributeValueUnquoted(code) {
		if (code === null || code === 34 || code === 39 || code === 60 || code === 61 || code === 96) return nok(code);
		if (code === 47 || code === 62 || markdownLineEndingOrSpace(code)) return tagOpenBetween(code);
		effects.consume(code);
		return tagOpenAttributeValueUnquoted;
	}
	function tagOpenAttributeValueQuotedAfter(code) {
		if (code === 47 || code === 62 || markdownLineEndingOrSpace(code)) return tagOpenBetween(code);
		return nok(code);
	}
	function end(code) {
		if (code === 62) {
			effects.consume(code);
			effects.exit("htmlTextData");
			effects.exit("htmlText");
			return ok;
		}
		return nok(code);
	}
	function lineEndingBefore(code) {
		effects.exit("htmlTextData");
		effects.enter("lineEnding");
		effects.consume(code);
		effects.exit("lineEnding");
		return lineEndingAfter;
	}
	function lineEndingAfter(code) {
		return markdownSpace(code) ? factorySpace(effects, lineEndingAfterPrefix, "linePrefix", self.parser.constructs.disable.null.includes("codeIndented") ? void 0 : 4)(code) : lineEndingAfterPrefix(code);
	}
	function lineEndingAfterPrefix(code) {
		effects.enter("htmlTextData");
		return returnState(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/label-end.js
const labelEnd = {
	name: "labelEnd",
	resolveAll: resolveAllLabelEnd,
	resolveTo: resolveToLabelEnd,
	tokenize: tokenizeLabelEnd
};
const resourceConstruct = { tokenize: tokenizeResource };
const referenceFullConstruct = { tokenize: tokenizeReferenceFull };
const referenceCollapsedConstruct = { tokenize: tokenizeReferenceCollapsed };
function resolveAllLabelEnd(events) {
	let index = -1;
	const newEvents = [];
	while (++index < events.length) {
		const token = events[index][1];
		newEvents.push(events[index]);
		if (token.type === "labelImage" || token.type === "labelLink" || token.type === "labelEnd") {
			const offset = token.type === "labelImage" ? 4 : 2;
			token.type = "data";
			index += offset;
		}
	}
	if (events.length !== newEvents.length) splice(events, 0, events.length, newEvents);
	return events;
}
function resolveToLabelEnd(events, context) {
	let index = events.length;
	let offset = 0;
	let open;
	let close;
	let media;
	while (index--) {
		const token = events[index][1];
		if (open) {
			if (token.type === "link" || token.type === "labelLink" && token._inactive) break;
			if (events[index][0] === "enter" && token.type === "labelLink") token._inactive = true;
		} else if (close) {
			if (events[index][0] === "enter" && (token.type === "labelImage" || token.type === "labelLink") && !token._balanced) {
				open = index;
				if (token.type !== "labelLink") {
					offset = 2;
					break;
				}
			}
		} else if (token.type === "labelEnd") close = index;
	}
	const group = {
		type: events[open][1].type === "labelLink" ? "link" : "image",
		start: { ...events[open][1].start },
		end: { ...events[events.length - 1][1].end }
	};
	const label = {
		type: "label",
		start: { ...events[open][1].start },
		end: { ...events[close][1].end }
	};
	const text = {
		type: "labelText",
		start: { ...events[open + offset + 2][1].end },
		end: { ...events[close - 2][1].start }
	};
	media = [[
		"enter",
		group,
		context
	], [
		"enter",
		label,
		context
	]];
	media = push(media, events.slice(open + 1, open + offset + 3));
	media = push(media, [[
		"enter",
		text,
		context
	]]);
	media = push(media, resolveAll(context.parser.constructs.insideSpan.null, events.slice(open + offset + 4, close - 3), context));
	media = push(media, [
		[
			"exit",
			text,
			context
		],
		events[close - 2],
		events[close - 1],
		[
			"exit",
			label,
			context
		]
	]);
	media = push(media, events.slice(close + 1));
	media = push(media, [[
		"exit",
		group,
		context
	]]);
	splice(events, open, events.length, media);
	return events;
}
function tokenizeLabelEnd(effects, ok, nok) {
	const self = this;
	const labelStarts = self._labelStarts;
	let labelStart;
	let defined;
	if (labelStarts) {
		while (labelStarts.length > 0 && labelStarts[labelStarts.length - 1]._balanced) labelStarts.pop();
		labelStart = labelStarts[labelStarts.length - 1];
	}
	return start;
	function start(code) {
		if (!labelStart) return nok(code);
		if (labelStart._inactive) return labelEndNok(code);
		defined = self.parser.defined.includes(normalizeIdentifier(self.sliceSerialize({
			start: labelStart.end,
			end: self.now()
		})));
		effects.enter("labelEnd");
		effects.enter("labelMarker");
		effects.consume(code);
		effects.exit("labelMarker");
		effects.exit("labelEnd");
		return after;
	}
	function after(code) {
		if (code === 40) return effects.attempt(resourceConstruct, labelEndOk, defined ? labelEndOk : labelEndNok)(code);
		if (code === 91) return effects.attempt(referenceFullConstruct, labelEndOk, defined ? referenceNotFull : labelEndNok)(code);
		return defined ? labelEndOk(code) : labelEndNok(code);
	}
	function referenceNotFull(code) {
		return effects.attempt(referenceCollapsedConstruct, labelEndOk, labelEndNok)(code);
	}
	function labelEndOk(code) {
		labelStarts.pop();
		return ok(code);
	}
	function labelEndNok(code) {
		labelStart._balanced = true;
		return nok(code);
	}
}
function tokenizeResource(effects, ok, nok) {
	return resourceStart;
	function resourceStart(code) {
		effects.enter("resource");
		effects.enter("resourceMarker");
		effects.consume(code);
		effects.exit("resourceMarker");
		return resourceBefore;
	}
	function resourceBefore(code) {
		return markdownLineEndingOrSpace(code) ? factoryWhitespace(effects, resourceOpen)(code) : resourceOpen(code);
	}
	function resourceOpen(code) {
		if (code === 41) return resourceEnd(code);
		return factoryDestination(effects, resourceDestinationAfter, resourceDestinationMissing, "resourceDestination", "resourceDestinationLiteral", "resourceDestinationLiteralMarker", "resourceDestinationRaw", "resourceDestinationString", 32)(code);
	}
	function resourceDestinationAfter(code) {
		return markdownLineEndingOrSpace(code) ? factoryWhitespace(effects, resourceBetween)(code) : resourceEnd(code);
	}
	function resourceDestinationMissing(code) {
		return nok(code);
	}
	function resourceBetween(code) {
		if (code === 34 || code === 39 || code === 40) return factoryTitle(effects, resourceTitleAfter, nok, "resourceTitle", "resourceTitleMarker", "resourceTitleString")(code);
		return resourceEnd(code);
	}
	function resourceTitleAfter(code) {
		return markdownLineEndingOrSpace(code) ? factoryWhitespace(effects, resourceEnd)(code) : resourceEnd(code);
	}
	function resourceEnd(code) {
		if (code === 41) {
			effects.enter("resourceMarker");
			effects.consume(code);
			effects.exit("resourceMarker");
			effects.exit("resource");
			return ok;
		}
		return nok(code);
	}
}
function tokenizeReferenceFull(effects, ok, nok) {
	const self = this;
	return referenceFull;
	function referenceFull(code) {
		return factoryLabel.call(self, effects, referenceFullAfter, referenceFullMissing, "reference", "referenceMarker", "referenceString")(code);
	}
	function referenceFullAfter(code) {
		return self.parser.defined.includes(normalizeIdentifier(self.sliceSerialize(self.events[self.events.length - 1][1]).slice(1, -1))) ? ok(code) : nok(code);
	}
	function referenceFullMissing(code) {
		return nok(code);
	}
}
function tokenizeReferenceCollapsed(effects, ok, nok) {
	return referenceCollapsedStart;
	function referenceCollapsedStart(code) {
		effects.enter("reference");
		effects.enter("referenceMarker");
		effects.consume(code);
		effects.exit("referenceMarker");
		return referenceCollapsedOpen;
	}
	function referenceCollapsedOpen(code) {
		if (code === 93) {
			effects.enter("referenceMarker");
			effects.consume(code);
			effects.exit("referenceMarker");
			effects.exit("reference");
			return ok;
		}
		return nok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/label-start-image.js
const labelStartImage = {
	name: "labelStartImage",
	resolveAll: labelEnd.resolveAll,
	tokenize: tokenizeLabelStartImage
};
function tokenizeLabelStartImage(effects, ok, nok) {
	const self = this;
	let labelImage;
	return start;
	function start(code) {
		effects.enter("labelImage");
		effects.enter("labelImageMarker");
		effects.consume(code);
		effects.exit("labelImageMarker");
		return open;
	}
	function open(code) {
		if (code === 91) {
			effects.enter("labelMarker");
			effects.consume(code);
			effects.exit("labelMarker");
			labelImage = effects.exit("labelImage");
			return after;
		}
		return nok(code);
	}
	function after(code) {
		/* c8 ignore next 6 */
		if (code === 94 && "_hiddenFootnoteSupport" in self.parser.constructs) return nok(code);
		self._labelStarts = self._labelStarts || [];
		self._labelStarts.push(labelImage);
		return ok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/label-start-link.js
const labelStartLink = {
	name: "labelStartLink",
	resolveAll: labelEnd.resolveAll,
	tokenize: tokenizeLabelStartLink
};
function tokenizeLabelStartLink(effects, ok, nok) {
	const self = this;
	let labelLink;
	return start;
	function start(code) {
		effects.enter("labelLink");
		effects.enter("labelMarker");
		effects.consume(code);
		effects.exit("labelMarker");
		labelLink = effects.exit("labelLink");
		return after;
	}
	function after(code) {
		/* c8 ignore next 6 */
		if (code === 94 && "_hiddenFootnoteSupport" in self.parser.constructs) return nok(code);
		self._labelStarts = self._labelStarts || [];
		self._labelStarts.push(labelLink);
		return ok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/line-ending.js
const lineEnding = {
	name: "lineEnding",
	tokenize: tokenizeLineEnding
};
function tokenizeLineEnding(effects, ok) {
	return start;
	function start(code) {
		effects.enter("lineEnding");
		effects.consume(code);
		effects.exit("lineEnding");
		return factorySpace(effects, ok, "linePrefix");
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/thematic-break.js
const thematicBreak = {
	name: "thematicBreak",
	tokenize: tokenizeThematicBreak
};
function tokenizeThematicBreak(effects, ok, nok) {
	let size = 0;
	let marker;
	return start;
	function start(code) {
		effects.enter("thematicBreak");
		return before(code);
	}
	function before(code) {
		marker = code;
		return atBreak(code);
	}
	function atBreak(code) {
		if (code === marker) {
			effects.enter("thematicBreakSequence");
			return sequence(code);
		}
		if (size >= 3 && (code === null || markdownLineEnding(code))) {
			effects.exit("thematicBreak");
			return ok(code);
		}
		return nok(code);
	}
	function sequence(code) {
		if (code === marker) {
			effects.consume(code);
			size++;
			return sequence;
		}
		effects.exit("thematicBreakSequence");
		return markdownSpace(code) ? factorySpace(effects, atBreak, "whitespace")(code) : atBreak(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/list.js
const list = {
	continuation: { tokenize: tokenizeListContinuation },
	exit: tokenizeListEnd,
	name: "list",
	tokenize: tokenizeListStart
};
const listItemPrefixWhitespaceConstruct = {
	partial: true,
	tokenize: tokenizeListItemPrefixWhitespace
};
const indentConstruct = {
	partial: true,
	tokenize: tokenizeIndent$1
};
function tokenizeListStart(effects, ok, nok) {
	const self = this;
	const tail = self.events[self.events.length - 1];
	let initialSize = tail && tail[1].type === "linePrefix" ? tail[2].sliceSerialize(tail[1], true).length : 0;
	let size = 0;
	return start;
	function start(code) {
		const kind = self.containerState.type || (code === 42 || code === 43 || code === 45 ? "listUnordered" : "listOrdered");
		if (kind === "listUnordered" ? !self.containerState.marker || code === self.containerState.marker : asciiDigit(code)) {
			if (!self.containerState.type) {
				self.containerState.type = kind;
				effects.enter(kind, { _container: true });
			}
			if (kind === "listUnordered") {
				effects.enter("listItemPrefix");
				return code === 42 || code === 45 ? effects.check(thematicBreak, nok, atMarker)(code) : atMarker(code);
			}
			if (!self.interrupt || code === 49) {
				effects.enter("listItemPrefix");
				effects.enter("listItemValue");
				return inside(code);
			}
		}
		return nok(code);
	}
	function inside(code) {
		if (asciiDigit(code) && ++size < 10) {
			effects.consume(code);
			return inside;
		}
		if ((!self.interrupt || size < 2) && (self.containerState.marker ? code === self.containerState.marker : code === 41 || code === 46)) {
			effects.exit("listItemValue");
			return atMarker(code);
		}
		return nok(code);
	}
	function atMarker(code) {
		effects.enter("listItemMarker");
		effects.consume(code);
		effects.exit("listItemMarker");
		self.containerState.marker = self.containerState.marker || code;
		return effects.check(blankLine, self.interrupt ? nok : onBlank, effects.attempt(listItemPrefixWhitespaceConstruct, endOfPrefix, otherPrefix));
	}
	function onBlank(code) {
		self.containerState.initialBlankLine = true;
		initialSize++;
		return endOfPrefix(code);
	}
	function otherPrefix(code) {
		if (markdownSpace(code)) {
			effects.enter("listItemPrefixWhitespace");
			effects.consume(code);
			effects.exit("listItemPrefixWhitespace");
			return endOfPrefix;
		}
		return nok(code);
	}
	function endOfPrefix(code) {
		self.containerState.size = initialSize + self.sliceSerialize(effects.exit("listItemPrefix"), true).length;
		return ok(code);
	}
}
function tokenizeListContinuation(effects, ok, nok) {
	const self = this;
	self.containerState._closeFlow = void 0;
	return effects.check(blankLine, onBlank, notBlank);
	function onBlank(code) {
		self.containerState.furtherBlankLines = self.containerState.furtherBlankLines || self.containerState.initialBlankLine;
		return factorySpace(effects, ok, "listItemIndent", self.containerState.size + 1)(code);
	}
	function notBlank(code) {
		if (self.containerState.furtherBlankLines || !markdownSpace(code)) {
			self.containerState.furtherBlankLines = void 0;
			self.containerState.initialBlankLine = void 0;
			return notInCurrentItem(code);
		}
		self.containerState.furtherBlankLines = void 0;
		self.containerState.initialBlankLine = void 0;
		return effects.attempt(indentConstruct, ok, notInCurrentItem)(code);
	}
	function notInCurrentItem(code) {
		self.containerState._closeFlow = true;
		self.interrupt = void 0;
		return factorySpace(effects, effects.attempt(list, ok, nok), "linePrefix", self.parser.constructs.disable.null.includes("codeIndented") ? void 0 : 4)(code);
	}
}
function tokenizeIndent$1(effects, ok, nok) {
	const self = this;
	return factorySpace(effects, afterPrefix, "listItemIndent", self.containerState.size + 1);
	function afterPrefix(code) {
		const tail = self.events[self.events.length - 1];
		return tail && tail[1].type === "listItemIndent" && tail[2].sliceSerialize(tail[1], true).length === self.containerState.size ? ok(code) : nok(code);
	}
}
function tokenizeListEnd(effects) {
	effects.exit(this.containerState.type);
}
function tokenizeListItemPrefixWhitespace(effects, ok, nok) {
	const self = this;
	return factorySpace(effects, afterPrefix, "listItemPrefixWhitespace", self.parser.constructs.disable.null.includes("codeIndented") ? void 0 : 5);
	function afterPrefix(code) {
		const tail = self.events[self.events.length - 1];
		return !markdownSpace(code) && tail && tail[1].type === "listItemPrefixWhitespace" ? ok(code) : nok(code);
	}
}

// node_modules/.pnpm/micromark-core-commonmark@2.0.4/node_modules/micromark-core-commonmark/lib/setext-underline.js
const setextUnderline = {
	name: "setextUnderline",
	resolveTo: resolveToSetextUnderline,
	tokenize: tokenizeSetextUnderline
};
function resolveToSetextUnderline(events, context) {
	const editMap = new EditMap$1();
	let index = events.length;
	let content;
	let text;
	let definition;
	while (index--) if (events[index][0] === "enter") {
		if (events[index][1].type === "content") {
			content = index;
			break;
		}
		if (events[index][1].type === "paragraph") text = index;
	} else {
		if (events[index][1].type === "content") editMap.add(index, 1, []);
		if (!definition && events[index][1].type === "definition") definition = index;
	}
	const heading = {
		type: "setextHeading",
		start: { ...events[content][1].start },
		end: { ...events[events.length - 1][1].end }
	};
	events[text][1].type = "setextHeadingText";
	if (definition) {
		editMap.add(text, 0, [[
			"enter",
			heading,
			context
		]]);
		editMap.add(definition + 1, 0, [[
			"exit",
			events[content][1],
			context
		]]);
		events[content][1].end = { ...events[definition][1].end };
	} else events[content][1] = heading;
	editMap.add(events.length, 0, [[
		"exit",
		heading,
		context
	]]);
	editMap.consume(events);
	return events;
}
function tokenizeSetextUnderline(effects, ok, nok) {
	const self = this;
	let marker;
	return start;
	function start(code) {
		let index = self.events.length;
		let paragraph;
		while (index--) if (self.events[index][1].type !== "lineEnding" && self.events[index][1].type !== "linePrefix" && self.events[index][1].type !== "content") {
			paragraph = self.events[index][1].type === "paragraph";
			break;
		}
		if (!self.parser.lazy[self.now().line] && (self.interrupt || paragraph)) {
			effects.enter("setextHeadingLine");
			marker = code;
			return before(code);
		}
		return nok(code);
	}
	function before(code) {
		effects.enter("setextHeadingLineSequence");
		return inside(code);
	}
	function inside(code) {
		if (code === marker) {
			effects.consume(code);
			return inside;
		}
		effects.exit("setextHeadingLineSequence");
		return markdownSpace(code) ? factorySpace(effects, after, "lineSuffix")(code) : after(code);
	}
	function after(code) {
		if (code === null || markdownLineEnding(code)) {
			effects.exit("setextHeadingLine");
			return ok(code);
		}
		return nok(code);
	}
}

// node_modules/.pnpm/micromark@4.0.3/node_modules/micromark/lib/initialize/flow.js
const flow$1 = { tokenize: initializeFlow };
function initializeFlow(effects) {
	const self = this;
	const initial = effects.attempt(blankLine, atBlankEnding, effects.attempt(this.parser.constructs.flowInitial, afterConstruct, factorySpace(effects, effects.attempt(this.parser.constructs.flow, afterConstruct, effects.attempt(content, afterConstruct)), "linePrefix")));
	return initial;
	function atBlankEnding(code) {
		if (code === null) {
			effects.consume(code);
			return;
		}
		effects.enter("lineEndingBlank");
		effects.consume(code);
		effects.exit("lineEndingBlank");
		self.currentConstruct = void 0;
		return initial;
	}
	function afterConstruct(code) {
		if (code === null) {
			effects.consume(code);
			return;
		}
		effects.enter("lineEnding");
		effects.consume(code);
		effects.exit("lineEnding");
		self.currentConstruct = void 0;
		return initial;
	}
}

// node_modules/.pnpm/micromark@4.0.3/node_modules/micromark/lib/initialize/text.js
const resolver = { resolveAll: createResolver() };
const string$1 = initializeFactory("string");
const text$2 = initializeFactory("text");
function initializeFactory(field) {
	return {
		resolveAll: createResolver(field === "text" ? resolveAllLineSuffixes : void 0),
		tokenize: initializeText
	};
	function initializeText(effects) {
		const self = this;
		const constructs = this.parser.constructs[field];
		const text = effects.attempt(constructs, start, notText);
		return start;
		function start(code) {
			return atBreak(code) ? text(code) : notText(code);
		}
		function notText(code) {
			if (code === null) {
				effects.consume(code);
				return;
			}
			effects.enter("data");
			effects.consume(code);
			return data;
		}
		function data(code) {
			if (atBreak(code)) {
				effects.exit("data");
				return text(code);
			}
			effects.consume(code);
			return data;
		}
		function atBreak(code) {
			if (code === null) return true;
			const list = constructs[code];
			let index = -1;
			if (list) while (++index < list.length) {
				const item = list[index];
				if (!item.previous || item.previous.call(self, self.previous)) return true;
			}
			return false;
		}
	}
}
function createResolver(extraResolver) {
	return resolveAllText;
	function resolveAllText(events, context) {
		let index = -1;
		let enter;
		while (++index <= events.length) if (enter === void 0) {
			if (events[index] && events[index][1].type === "data") {
				enter = index;
				index++;
			}
		} else if (!events[index] || events[index][1].type !== "data") {
			if (index !== enter + 2) {
				events[enter][1].end = events[index - 1][1].end;
				events.splice(enter + 2, index - enter - 2);
				index = enter + 2;
			}
			enter = void 0;
		}
		return extraResolver ? extraResolver(events, context) : events;
	}
}
function resolveAllLineSuffixes(events, context) {
	const editMap = new EditMap$1();
	let eventIndex = 0;
	while (++eventIndex <= events.length) if ((eventIndex === events.length || events[eventIndex][1].type === "lineEnding") && events[eventIndex - 1][1].type === "data") {
		const data = events[eventIndex - 1][1];
		const chunks = context.sliceStream(data);
		let index = chunks.length;
		let bufferIndex = -1;
		let size = 0;
		let tabs;
		while (index--) {
			const chunk = chunks[index];
			if (typeof chunk === "string") {
				bufferIndex = chunk.length;
				while (chunk.charCodeAt(bufferIndex - 1) === 32) {
					size++;
					bufferIndex--;
				}
				if (bufferIndex) break;
				bufferIndex = -1;
			} else if (chunk === -2) {
				tabs = true;
				size++;
			} else if (chunk === -1) {} else {
				index++;
				break;
			}
		}
		if (context._contentTypeTextTrailing && eventIndex === events.length) size = 0;
		if (size) {
			const token = {
				type: eventIndex === events.length || tabs || size < 2 ? "lineSuffix" : "hardBreakTrailing",
				start: {
					_bufferIndex: index ? bufferIndex : data.start._bufferIndex + bufferIndex,
					_index: data.start._index + index,
					line: data.end.line,
					column: data.end.column - size,
					offset: data.end.offset - size
				},
				end: { ...data.end }
			};
			data.end = { ...token.start };
			if (data.start.offset === data.end.offset) Object.assign(data, token);
			else editMap.add(eventIndex, 0, [[
				"enter",
				token,
				context
			], [
				"exit",
				token,
				context
			]]);
		}
		eventIndex++;
	}
	editMap.consume(events);
	return events;
}

// node_modules/.pnpm/micromark@4.0.3/node_modules/micromark/lib/constructs.js
var constructs_exports = /* @__PURE__ */ __exportAll({
	attentionMarkers: () => attentionMarkers,
	contentInitial: () => contentInitial,
	disable: () => disable,
	document: () => document$1,
	flow: () => flow,
	flowInitial: () => flowInitial,
	insideSpan: () => insideSpan,
	string: () => string,
	text: () => text$1
});
const document$1 = {
	[42]: list,
	[43]: list,
	[45]: list,
	[48]: list,
	[49]: list,
	[50]: list,
	[51]: list,
	[52]: list,
	[53]: list,
	[54]: list,
	[55]: list,
	[56]: list,
	[57]: list,
	[62]: blockQuote
};
const contentInitial = { [91]: definition };
const flowInitial = {
	[-2]: codeIndented,
	[-1]: codeIndented,
	[32]: codeIndented
};
const flow = {
	[35]: headingAtx,
	[42]: thematicBreak,
	[45]: [setextUnderline, thematicBreak],
	[60]: htmlFlow,
	[61]: setextUnderline,
	[95]: thematicBreak,
	[96]: codeFenced,
	[126]: codeFenced
};
const string = {
	[38]: characterReference,
	[92]: characterEscape
};
const text$1 = {
	[-5]: lineEnding,
	[-4]: lineEnding,
	[-3]: lineEnding,
	[33]: labelStartImage,
	[38]: characterReference,
	[42]: attention,
	[60]: [autolink, htmlText],
	[91]: labelStartLink,
	[92]: [hardBreakEscape, characterEscape],
	[93]: labelEnd,
	[95]: attention,
	[96]: codeText
};
const insideSpan = { null: [attention, resolver] };
const attentionMarkers = { null: [42, 95] };
const disable = { null: [] };

// node_modules/.pnpm/micromark@4.0.3/node_modules/micromark/lib/create-tokenizer.js
function createTokenizer(parser, initialize, from) {
	let point = {
		_bufferIndex: -1,
		_index: 0,
		line: from && from.line || 1,
		column: from && from.column || 1,
		offset: from && from.offset || 0
	};
	const columnStart = {};
	const resolveAllConstructs = [];
	let chunks = [];
	let stack = [];
	const effects = {
		attempt: constructFactory(onsuccessfulconstruct),
		check: constructFactory(onsuccessfulcheck),
		consume,
		enter,
		exit,
		interrupt: constructFactory(onsuccessfulcheck, { interrupt: true })
	};
	const context = {
		code: null,
		containerState: {},
		defineSkip,
		events: [],
		now,
		parser,
		previous: null,
		sliceSerialize,
		sliceStream,
		write
	};
	let state = initialize.tokenize.call(context, effects);
	if (initialize.resolveAll) resolveAllConstructs.push(initialize);
	return context;
	function write(slice) {
		chunks = push(chunks, slice);
		main();
		if (chunks[chunks.length - 1] !== null) return [];
		addResult(initialize, 0);
		context.events = resolveAll(resolveAllConstructs, context.events, context);
		return context.events;
	}
	function sliceSerialize(token, expandTabs) {
		return serializeChunks(sliceStream(token), expandTabs);
	}
	function sliceStream(token) {
		return sliceChunks(chunks, token);
	}
	function now() {
		const { _bufferIndex, _index, line, column, offset } = point;
		return {
			_bufferIndex,
			_index,
			line,
			column,
			offset
		};
	}
	function defineSkip(value) {
		columnStart[value.line] = value.column;
		accountForPotentialSkip();
	}
	function main() {
		while (point._index < chunks.length) {
			const chunk = chunks[point._index];
			if (typeof chunk === "string") {
				const chunkIndex = point._index;
				if (point._bufferIndex < 0) point._bufferIndex = 0;
				while (point._index === chunkIndex && point._bufferIndex < chunk.length) go(chunk.charCodeAt(point._bufferIndex));
			} else go(chunk);
		}
	}
	function go(code) {
		state = state(code);
	}
	function consume(code) {
		if (markdownLineEnding(code)) {
			point.line++;
			point.column = 1;
			point.offset += code === -3 ? 2 : 1;
			accountForPotentialSkip();
		} else if (code !== -1) {
			point.column++;
			point.offset++;
		}
		if (point._bufferIndex < 0) point._index++;
		else {
			point._bufferIndex++;
			if (point._bufferIndex === chunks[point._index].length) {
				point._bufferIndex = -1;
				point._index++;
			}
		}
		context.previous = code;
	}
	function enter(type, fields) {
		const token = fields || {};
		token.type = type;
		token.start = now();
		context.events.push([
			"enter",
			token,
			context
		]);
		stack.push(token);
		return token;
	}
	function exit(type) {
		const token = stack.pop();
		token.end = now();
		context.events.push([
			"exit",
			token,
			context
		]);
		return token;
	}
	function onsuccessfulconstruct(construct, info) {
		addResult(construct, info.from);
	}
	function onsuccessfulcheck(_, info) {
		info.restore();
	}
	function constructFactory(onreturn, fields) {
		return hook;
		function hook(constructs, returnState, bogusState) {
			let listOfConstructs;
			let constructIndex;
			let currentConstruct;
			let info;
			return Array.isArray(constructs) ? handleListOfConstructs(constructs) : "tokenize" in constructs ? handleListOfConstructs([constructs]) : handleMapOfConstructs(constructs);
			function handleMapOfConstructs(map) {
				return start;
				function start(code) {
					const left = code !== null && map[code];
					const all = code !== null && map.null;
					return handleListOfConstructs([...Array.isArray(left) ? left : left ? [left] : [], ...Array.isArray(all) ? all : all ? [all] : []])(code);
				}
			}
			function handleListOfConstructs(list) {
				listOfConstructs = list;
				constructIndex = 0;
				if (list.length === 0) return bogusState;
				return handleConstruct(list[constructIndex]);
			}
			function handleConstruct(construct) {
				return start;
				function start(code) {
					info = store();
					currentConstruct = construct;
					if (!construct.partial) context.currentConstruct = construct;
					if (construct.name && context.parser.constructs.disable.null.includes(construct.name)) return nok(code);
					return construct.tokenize.call(fields ? Object.assign(Object.create(context), fields) : context, effects, ok, nok)(code);
				}
			}
			function ok(code) {
				onreturn(currentConstruct, info);
				return returnState;
			}
			function nok(code) {
				info.restore();
				if (++constructIndex < listOfConstructs.length) return handleConstruct(listOfConstructs[constructIndex]);
				return bogusState;
			}
		}
	}
	function addResult(construct, from) {
		if (construct.resolveAll && !resolveAllConstructs.includes(construct)) resolveAllConstructs.push(construct);
		if (construct.resolve) splice(context.events, from, context.events.length - from, construct.resolve(context.events.slice(from), context));
		if (construct.resolveTo) context.events = construct.resolveTo(context.events, context);
	}
	function store() {
		const startPoint = now();
		const startPrevious = context.previous;
		const startCurrentConstruct = context.currentConstruct;
		const startEventsIndex = context.events.length;
		const startStack = Array.from(stack);
		return {
			from: startEventsIndex,
			restore
		};
		function restore() {
			point = startPoint;
			context.previous = startPrevious;
			context.currentConstruct = startCurrentConstruct;
			context.events.length = startEventsIndex;
			stack = startStack;
			accountForPotentialSkip();
		}
	}
	function accountForPotentialSkip() {
		if (point.line in columnStart && point.column < 2) {
			point.column = columnStart[point.line];
			point.offset += columnStart[point.line] - 1;
		}
	}
}
function sliceChunks(chunks, token) {
	const startIndex = token.start._index;
	const startBufferIndex = token.start._bufferIndex;
	const endIndex = token.end._index;
	const endBufferIndex = token.end._bufferIndex;
	let view;
	if (startIndex === endIndex) view = [chunks[startIndex].slice(startBufferIndex, endBufferIndex)];
	else {
		view = chunks.slice(startIndex, endIndex);
		if (startBufferIndex > -1) {
			const head = view[0];
			if (typeof head === "string") view[0] = head.slice(startBufferIndex);
			else view.shift();
		}
		if (endBufferIndex > 0) view.push(chunks[endIndex].slice(0, endBufferIndex));
	}
	return view;
}
function serializeChunks(chunks, expandTabs) {
	let index = -1;
	const result = [];
	let atTab;
	while (++index < chunks.length) {
		const chunk = chunks[index];
		let value;
		if (typeof chunk === "string") value = chunk;
		else switch (chunk) {
			case -5:
				value = "\r";
				break;
			case -4:
				value = "\n";
				break;
			case -3:
				value = "\r\n";
				break;
			case -2:
				value = expandTabs ? " " : "	";
				break;
			case -1:
				if (!expandTabs && atTab) continue;
				value = " ";
				break;
			default: value = String.fromCharCode(chunk);
		}
		atTab = chunk === -2;
		result.push(value);
	}
	return result.join("");
}

// node_modules/.pnpm/micromark@4.0.3/node_modules/micromark/lib/parse.js
function parse(options) {
	const parser = {
		constructs: combineExtensions([constructs_exports, ...(options || {}).extensions || []]),
		content: create(content$1),
		defined: [],
		document: create(document$2),
		flow: create(flow$1),
		lazy: {},
		string: create(string$1),
		text: create(text$2)
	};
	return parser;
	function create(initial) {
		return creator;
		function creator(from) {
			return createTokenizer(parser, initial, from);
		}
	}
}

// node_modules/.pnpm/micromark@4.0.3/node_modules/micromark/lib/postprocess.js
function postprocess(events) {
	while (!subtokenize(events));
	return events;
}

// node_modules/.pnpm/micromark@4.0.3/node_modules/micromark/lib/preprocess.js
const search = /[\0\t\n\r]/g;
function preprocess() {
	let column = 1;
	let buffer = "";
	let start = true;
	let atCarriageReturn;
	return preprocessor;
	function preprocessor(value, encoding, end) {
		value = buffer + (typeof value === "string" ? value.toString() : new TextDecoder(encoding || void 0).decode(value));
		const chunks = [];
		let startPosition = 0;
		buffer = "";
		if (start) {
			if (value.charCodeAt(0) === 65279) startPosition++;
			start = void 0;
		}
		while (startPosition < value.length) {
			search.lastIndex = startPosition;
			const match = search.exec(value);
			const endPosition = match && match.index !== void 0 ? match.index : value.length;
			const code = value.charCodeAt(endPosition);
			if (!match) {
				buffer = value.slice(startPosition);
				break;
			}
			if (code === 10 && startPosition === endPosition && atCarriageReturn) {
				chunks.push(-3);
				atCarriageReturn = void 0;
			} else {
				if (atCarriageReturn) {
					chunks.push(-5);
					atCarriageReturn = void 0;
				}
				if (startPosition < endPosition) {
					chunks.push(value.slice(startPosition, endPosition));
					column += endPosition - startPosition;
				}
				switch (code) {
					case 0:
						chunks.push(65533);
						column++;
						break;
					case 9: {
						const next = Math.ceil(column / 4) * 4;
						chunks.push(-2);
						while (column++ < next) chunks.push(-1);
						break;
					}
					case 10:
						chunks.push(-4);
						column = 1;
						break;
					default:
						atCarriageReturn = true;
						column = 1;
				}
			}
			startPosition = endPosition + 1;
		}
		if (end) {
			if (atCarriageReturn) chunks.push(-5);
			if (buffer) chunks.push(buffer);
			chunks.push(null);
		}
		return chunks;
	}
}

// node_modules/.pnpm/micromark-util-decode-string@2.0.1/node_modules/micromark-util-decode-string/index.js
const characterEscapeOrReference = /\\([!-/:-@[-`{-~])|&(#(?:\d{1,7}|x[\da-f]{1,6})|[\da-z]{1,31});/gi;
function decodeString(value) {
	return value.replace(characterEscapeOrReference, decode);
}
function decode($0, $1, $2) {
	if ($1) return $1;
	if ($2.charCodeAt(0) === 35) {
		const head = $2.charCodeAt(1);
		const hex = head === 120 || head === 88;
		return decodeNumericCharacterReference($2.slice(hex ? 2 : 1), hex ? 16 : 10);
	}
	return decodeNamedCharacterReference($2) || $0;
}

// node_modules/.pnpm/unist-util-stringify-position@4.0.0/node_modules/unist-util-stringify-position/lib/index.js
function stringifyPosition(value) {
	if (!value || typeof value !== "object") return "";
	if ("position" in value || "type" in value) return position(value.position);
	if ("start" in value || "end" in value) return position(value);
	if ("line" in value || "column" in value) return point$1(value);
	return "";
}
function point$1(point) {
	return index(point && point.line) + ":" + index(point && point.column);
}
function position(pos) {
	return point$1(pos && pos.start) + "-" + point$1(pos && pos.end);
}
function index(value) {
	return value && typeof value === "number" ? value : 1;
}

// node_modules/.pnpm/mdast-util-from-markdown@2.1.0/node_modules/mdast-util-from-markdown/lib/index.js
const own = {}.hasOwnProperty;
function fromMarkdown(value, encoding, options) {
	if (encoding && typeof encoding === "object") {
		options = encoding;
		encoding = void 0;
	}
	return compiler(options)(postprocess(parse(options).document().write(preprocess()(value, encoding, true))));
}
function compiler(options) {
	const config = {
		afterExit: [],
		beforeEnter: [],
		transforms: [],
		canContainEols: [
			"emphasis",
			"fragment",
			"heading",
			"paragraph",
			"strong"
		],
		enter: {
			autolink: opener(link),
			autolinkProtocol: onenterdata,
			autolinkEmail: onenterdata,
			atxHeading: opener(heading),
			blockQuote: opener(blockQuote),
			characterEscape: onenterdata,
			characterReference: onenterdata,
			codeFenced: opener(codeFlow),
			codeFencedFenceInfo: buffer,
			codeFencedFenceMeta: buffer,
			codeIndented: opener(codeFlow, buffer),
			codeText: opener(codeText, buffer),
			codeTextData: onenterdata,
			data: onenterdata,
			codeFlowValue: onenterdata,
			definition: opener(definition),
			definitionDestinationString: buffer,
			definitionLabelString: buffer,
			definitionTitleString: buffer,
			emphasis: opener(emphasis),
			hardBreakEscape: opener(hardBreak),
			hardBreakTrailing: opener(hardBreak),
			htmlFlow: opener(html, buffer),
			htmlFlowData: onenterdata,
			htmlText: opener(html, buffer),
			htmlTextData: onenterdata,
			image: opener(image),
			label: buffer,
			link: opener(link),
			listItem: opener(listItem),
			listItemValue: onenterlistitemvalue,
			listOrdered: opener(list, onenterlistordered),
			listUnordered: opener(list),
			paragraph: opener(paragraph),
			reference: onenterreference,
			referenceString: buffer,
			resourceDestinationString: buffer,
			resourceTitleString: buffer,
			setextHeading: opener(heading),
			strong: opener(strong),
			thematicBreak: opener(thematicBreak)
		},
		exit: {
			atxHeading: closer(),
			atxHeadingSequence: onexitatxheadingsequence,
			autolink: closer(),
			autolinkEmail: onexitautolinkemail,
			autolinkProtocol: onexitautolinkprotocol,
			blockQuote: closer(),
			characterEscapeValue: onexitdata,
			characterReferenceMarkerHexadecimal: onexitcharacterreferencemarker,
			characterReferenceMarkerNumeric: onexitcharacterreferencemarker,
			characterReferenceValue: onexitcharacterreferencevalue,
			characterReference: onexitcharacterreference,
			codeFenced: closer(onexitcodefenced),
			codeFencedFence: onexitcodefencedfence,
			codeFencedFenceInfo: onexitcodefencedfenceinfo,
			codeFencedFenceMeta: onexitcodefencedfencemeta,
			codeFlowValue: onexitdata,
			codeIndented: closer(onexitcodeindented),
			codeText: closer(onexitcodetext),
			codeTextData: onexitdata,
			data: onexitdata,
			definition: closer(),
			definitionDestinationString: onexitdefinitiondestinationstring,
			definitionLabelString: onexitdefinitionlabelstring,
			definitionTitleString: onexitdefinitiontitlestring,
			emphasis: closer(),
			hardBreakEscape: closer(onexithardbreak),
			hardBreakTrailing: closer(onexithardbreak),
			htmlFlow: closer(onexithtmlflow),
			htmlFlowData: onexitdata,
			htmlText: closer(onexithtmltext),
			htmlTextData: onexitdata,
			image: closer(onexitimage),
			label: onexitlabel,
			labelText: onexitlabeltext,
			lineEnding: onexitlineending,
			link: closer(onexitlink),
			listItem: closer(),
			listOrdered: closer(),
			listUnordered: closer(),
			paragraph: closer(),
			referenceString: onexitreferencestring,
			resourceDestinationString: onexitresourcedestinationstring,
			resourceTitleString: onexitresourcetitlestring,
			resource: onexitresource,
			setextHeading: closer(onexitsetextheading),
			setextHeadingLineSequence: onexitsetextheadinglinesequence,
			setextHeadingText: onexitsetextheadingtext,
			strong: closer(),
			thematicBreak: closer()
		}
	};
	configure(config, (options || {}).mdastExtensions || []);
	const data = {};
	return compile;
	function compile(events) {
		let tree = {
			type: "root",
			children: [],
			position: void 0
		};
		const context = {
			stack: [tree],
			tokenStack: [],
			config,
			enter,
			exit,
			buffer,
			resume,
			data
		};
		const listStack = [];
		const prepared = [];
		let index = -1;
		while (++index < events.length) {
			prepared.push(events[index]);
			if (events[index][1].type === "listOrdered" || events[index][1].type === "listUnordered") {
				if (events[index][0] === "enter") listStack.push(prepared.length - 1);
				else prepareList(prepared, listStack.pop());
			}
		}
		events = prepared;
		index = -1;
		while (++index < events.length) {
			const handler = config[events[index][0]];
			if (events[index][0] === "enter" && config.beforeEnter.length > 0) callListeners(config.beforeEnter, {
				...context,
				sliceSerialize: events[index][2].sliceSerialize
			}, events[index][1]);
			if (own.call(handler, events[index][1].type)) handler[events[index][1].type].call({
				...context,
				sliceSerialize: events[index][2].sliceSerialize
			}, events[index][1]);
			if (events[index][0] === "exit" && config.afterExit.length > 0) callListeners(config.afterExit, {
				...context,
				sliceSerialize: events[index][2].sliceSerialize
			}, events[index][1]);
		}
		if (context.tokenStack.length > 0) {
			const tail = context.tokenStack[context.tokenStack.length - 1];
			(tail[1] || defaultOnError).call(context, void 0, tail[0]);
		}
		tree.position = {
			start: point(events.length > 0 ? events[0][1].start : {
				line: 1,
				column: 1,
				offset: 0
			}),
			end: point(events.length > 0 ? events[events.length - 2][1].end : {
				line: 1,
				column: 1,
				offset: 0
			})
		};
		index = -1;
		while (++index < config.transforms.length) tree = config.transforms[index](tree) || tree;
		return tree;
	}
	function callListeners(listeners, context, token) {
		let index = -1;
		while (++index < listeners.length) listeners[index].call(context, token);
	}
	function prepareList(events, start) {
		const end = events.length - 1;
		let index = start - 1;
		let containerBalance = -1;
		let listSpread = false;
		let listItem;
		let lineIndex;
		let firstBlankLineIndex;
		let atMarker;
		const insertions = [];
		while (++index <= end) {
			const event = events[index];
			switch (event[1].type) {
				case "listUnordered":
				case "listOrdered":
				case "blockQuote":
					if (event[0] === "enter") containerBalance++;
					else containerBalance--;
					atMarker = void 0;
					break;
				case "lineEndingBlank":
					if (event[0] === "enter") {
						if (listItem && !atMarker && !containerBalance && !firstBlankLineIndex) firstBlankLineIndex = index;
						atMarker = void 0;
					}
					break;
				case "linePrefix":
				case "listItemValue":
				case "listItemMarker":
				case "listItemPrefix":
				case "listItemPrefixWhitespace": break;
				default: atMarker = void 0;
			}
			if (!containerBalance && event[0] === "enter" && event[1].type === "listItemPrefix" || containerBalance === -1 && event[0] === "exit" && (event[1].type === "listUnordered" || event[1].type === "listOrdered")) {
				if (listItem) {
					let tailIndex = index;
					lineIndex = void 0;
					while (tailIndex--) {
						const tailEvent = events[tailIndex];
						if (tailEvent[1].type === "lineEnding" || tailEvent[1].type === "lineEndingBlank") {
							if (tailEvent[0] === "exit") continue;
							if (lineIndex) {
								events[lineIndex][1].type = "lineEndingBlank";
								listSpread = true;
							}
							tailEvent[1].type = "lineEnding";
							lineIndex = tailIndex;
						} else if (tailEvent[1].type === "linePrefix" || tailEvent[1].type === "blockQuotePrefix" || tailEvent[1].type === "blockQuotePrefixWhitespace" || tailEvent[1].type === "blockQuoteMarker" || tailEvent[1].type === "listItemIndent") {} else break;
					}
					if (firstBlankLineIndex && (!lineIndex || firstBlankLineIndex < lineIndex)) listItem._spread = true;
					listItem.end = Object.assign({}, lineIndex ? events[lineIndex][1].start : event[1].end);
					insertions.push({
						at: lineIndex || index,
						event: [
							"exit",
							listItem,
							event[2]
						]
					});
				}
				if (event[1].type === "listItemPrefix") {
					const item = {
						type: "listItem",
						_spread: false,
						start: Object.assign({}, event[1].start),
						end: void 0
					};
					listItem = item;
					insertions.push({
						at: index,
						event: [
							"enter",
							item,
							event[2]
						]
					});
					firstBlankLineIndex = void 0;
					atMarker = true;
				}
			}
		}
		const listEvents = events.splice(start);
		let insertion = 0;
		index = -1;
		while (++index < listEvents.length) {
			while (insertion < insertions.length && insertions[insertion].at === start + index) events.push(insertions[insertion++].event);
			events.push(listEvents[index]);
		}
		events[start][1]._spread = listSpread;
	}
	function opener(create, and) {
		return open;
		function open(token) {
			enter.call(this, create(token), token);
			if (and) and.call(this, token);
		}
	}
	function buffer() {
		this.stack.push({
			type: "fragment",
			children: []
		});
	}
	function enter(node, token, errorHandler) {
		this.stack[this.stack.length - 1].children.push(node);
		this.stack.push(node);
		this.tokenStack.push([token, errorHandler || void 0]);
		node.position = {
			start: point(token.start),
			end: void 0
		};
	}
	function closer(and) {
		return close;
		function close(token) {
			if (and) and.call(this, token);
			exit.call(this, token);
		}
	}
	function exit(token, onExitError) {
		const node = this.stack.pop();
		const open = this.tokenStack.pop();
		if (!open) throw new Error("Cannot close `" + token.type + "` (" + stringifyPosition({
			start: token.start,
			end: token.end
		}) + "): it’s not open");
		if (open[0].type !== token.type) {
			if (onExitError) onExitError.call(this, token, open[0]);
			else (open[1] || defaultOnError).call(this, token, open[0]);
		}
		node.position.end = point(token.end);
	}
	function resume() {
		return toString(this.stack.pop());
	}
	function onenterlistordered() {
		this.data.expectingFirstListItemValue = true;
	}
	function onenterlistitemvalue(token) {
		if (this.data.expectingFirstListItemValue) {
			const ancestor = this.stack[this.stack.length - 2];
			ancestor.start = Number.parseInt(this.sliceSerialize(token), 10);
			this.data.expectingFirstListItemValue = void 0;
		}
	}
	function onexitcodefencedfenceinfo() {
		const data = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.lang = data;
	}
	function onexitcodefencedfencemeta() {
		const data = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.meta = data;
	}
	function onexitcodefencedfence() {
		if (this.data.flowCodeInside) return;
		this.buffer();
		this.data.flowCodeInside = true;
	}
	function onexitcodefenced() {
		const data = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.value = data.replace(/^(\r?\n|\r)|(\r?\n|\r)$/g, "");
		this.data.flowCodeInside = void 0;
	}
	function onexitcodeindented() {
		const data = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.value = data.replace(/(\r?\n|\r)$/g, "");
	}
	function onexitdefinitionlabelstring(token) {
		const label = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.label = label;
		node.identifier = normalizeIdentifier(this.sliceSerialize(token)).toLowerCase();
	}
	function onexitdefinitiontitlestring() {
		const data = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.title = data;
	}
	function onexitdefinitiondestinationstring() {
		const data = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.url = data;
	}
	function onexitatxheadingsequence(token) {
		const node = this.stack[this.stack.length - 1];
		if (!node.depth) node.depth = this.sliceSerialize(token).length;
	}
	function onexitsetextheadingtext() {
		this.data.setextHeadingSlurpLineEnding = true;
	}
	function onexitsetextheadinglinesequence(token) {
		const node = this.stack[this.stack.length - 1];
		node.depth = this.sliceSerialize(token).codePointAt(0) === 61 ? 1 : 2;
	}
	function onexitsetextheading() {
		this.data.setextHeadingSlurpLineEnding = void 0;
	}
	function onenterdata(token) {
		const siblings = this.stack[this.stack.length - 1].children;
		let tail = siblings[siblings.length - 1];
		if (!tail || tail.type !== "text") {
			tail = text();
			tail.position = {
				start: point(token.start),
				end: void 0
			};
			siblings.push(tail);
		}
		this.stack.push(tail);
	}
	function onexitdata(token) {
		const tail = this.stack.pop();
		tail.value += this.sliceSerialize(token);
		tail.position.end = point(token.end);
	}
	function onexitlineending(token) {
		const context = this.stack[this.stack.length - 1];
		if (this.data.atHardBreak) {
			const tail = context.children[context.children.length - 1];
			tail.position.end = point(token.end);
			this.data.atHardBreak = void 0;
			return;
		}
		if (!this.data.setextHeadingSlurpLineEnding && config.canContainEols.includes(context.type)) {
			onenterdata.call(this, token);
			onexitdata.call(this, token);
		}
	}
	function onexithardbreak() {
		this.data.atHardBreak = true;
	}
	function onexithtmlflow() {
		const data = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.value = data;
	}
	function onexithtmltext() {
		const data = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.value = data;
	}
	function onexitcodetext() {
		const data = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.value = data;
	}
	function onexitlink() {
		const node = this.stack[this.stack.length - 1];
		if (this.data.inReference) {
			const referenceType = this.data.referenceType || "shortcut";
			node.type += "Reference";
			node.referenceType = referenceType;
			delete node.url;
			delete node.title;
		} else {
			delete node.identifier;
			delete node.label;
		}
		this.data.referenceType = void 0;
	}
	function onexitimage() {
		const node = this.stack[this.stack.length - 1];
		if (this.data.inReference) {
			const referenceType = this.data.referenceType || "shortcut";
			node.type += "Reference";
			node.referenceType = referenceType;
			delete node.url;
			delete node.title;
		} else {
			delete node.identifier;
			delete node.label;
		}
		this.data.referenceType = void 0;
	}
	function onexitlabeltext(token) {
		const string = this.sliceSerialize(token);
		const ancestor = this.stack[this.stack.length - 2];
		ancestor.label = decodeString(string);
		ancestor.identifier = normalizeIdentifier(string).toLowerCase();
	}
	function onexitlabel() {
		const fragment = this.stack[this.stack.length - 1];
		const value = this.resume();
		const node = this.stack[this.stack.length - 1];
		this.data.inReference = true;
		if (node.type === "link") node.children = fragment.children;
		else node.alt = value;
	}
	function onexitresourcedestinationstring() {
		const data = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.url = data;
	}
	function onexitresourcetitlestring() {
		const data = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.title = data;
	}
	function onexitresource() {
		this.data.inReference = void 0;
	}
	function onenterreference() {
		this.data.referenceType = "collapsed";
	}
	function onexitreferencestring(token) {
		const label = this.resume();
		const node = this.stack[this.stack.length - 1];
		node.label = label;
		node.identifier = normalizeIdentifier(this.sliceSerialize(token)).toLowerCase();
		this.data.referenceType = "full";
	}
	function onexitcharacterreferencemarker(token) {
		this.data.characterReferenceType = token.type;
	}
	function onexitcharacterreferencevalue(token) {
		const data = this.sliceSerialize(token);
		const type = this.data.characterReferenceType;
		let value;
		if (type) {
			value = decodeNumericCharacterReference(data, type === "characterReferenceMarkerNumeric" ? 10 : 16);
			this.data.characterReferenceType = void 0;
		} else value = decodeNamedCharacterReference(data);
		const tail = this.stack[this.stack.length - 1];
		tail.value += value;
	}
	function onexitcharacterreference(token) {
		const tail = this.stack.pop();
		tail.position.end = point(token.end);
	}
	function onexitautolinkprotocol(token) {
		onexitdata.call(this, token);
		const node = this.stack[this.stack.length - 1];
		node.url = this.sliceSerialize(token);
	}
	function onexitautolinkemail(token) {
		onexitdata.call(this, token);
		const node = this.stack[this.stack.length - 1];
		node.url = "mailto:" + this.sliceSerialize(token);
	}
	function blockQuote() {
		return {
			type: "blockquote",
			children: [],
			position: void 0
		};
	}
	function codeFlow() {
		return {
			type: "code",
			lang: null,
			meta: null,
			value: "",
			position: void 0
		};
	}
	function codeText() {
		return {
			type: "inlineCode",
			value: "",
			position: void 0
		};
	}
	function definition() {
		return {
			type: "definition",
			identifier: "",
			label: null,
			title: null,
			url: "",
			position: void 0
		};
	}
	function emphasis() {
		return {
			type: "emphasis",
			children: [],
			position: void 0
		};
	}
	function heading() {
		return {
			type: "heading",
			depth: 0,
			children: [],
			position: void 0
		};
	}
	function hardBreak() {
		return {
			type: "break",
			position: void 0
		};
	}
	function html() {
		return {
			type: "html",
			value: "",
			position: void 0
		};
	}
	function image() {
		return {
			type: "image",
			title: null,
			url: "",
			alt: null,
			position: void 0
		};
	}
	function link() {
		return {
			type: "link",
			title: null,
			url: "",
			children: [],
			position: void 0
		};
	}
	function list(token) {
		return {
			type: "list",
			ordered: token.type === "listOrdered",
			start: null,
			spread: token._spread,
			children: [],
			position: void 0
		};
	}
	function listItem(token) {
		return {
			type: "listItem",
			spread: token._spread,
			checked: null,
			children: [],
			position: void 0
		};
	}
	function paragraph() {
		return {
			type: "paragraph",
			children: [],
			position: void 0
		};
	}
	function strong() {
		return {
			type: "strong",
			children: [],
			position: void 0
		};
	}
	function text() {
		return {
			type: "text",
			value: "",
			position: void 0
		};
	}
	function thematicBreak() {
		return {
			type: "thematicBreak",
			position: void 0
		};
	}
}
function point(d) {
	return {
		line: d.line,
		column: d.column,
		offset: d.offset
	};
}
function configure(combined, extensions) {
	let index = -1;
	while (++index < extensions.length) {
		const value = extensions[index];
		if (Array.isArray(value)) configure(combined, value);
		else extension(combined, value);
	}
}
function extension(combined, extension) {
	let key;
	for (key in extension) if (own.call(extension, key)) switch (key) {
		case "canContainEols": {
			const right = extension[key];
			if (right) combined[key].push(...right);
			break;
		}
		case "transforms": {
			const right = extension[key];
			if (right) combined[key].push(...right);
			break;
		}
		case "afterExit":
		case "beforeEnter": {
			const right = extension[key];
			if (right) combined[key].push(right);
			break;
		}
		case "enter":
		case "exit": {
			const right = extension[key];
			if (right) Object.assign(combined[key], right);
			break;
		}
	}
}
function defaultOnError(left, right) {
	if (left) throw new Error("Cannot close `" + left.type + "` (" + stringifyPosition({
		start: left.start,
		end: left.end
	}) + "): a different token (`" + right.type + "`, " + stringifyPosition({
		start: right.start,
		end: right.end
	}) + ") is open");
	throw new Error("Cannot close document, a token (`" + right.type + "`, " + stringifyPosition({
		start: right.start,
		end: right.end
	}) + ") is still open");
}

// node_modules/.pnpm/ccount@2.0.1/node_modules/ccount/index.js
function ccount(value, character) {
	const source = String(value);
	if (typeof character !== "string") throw new TypeError("Expected character");
	let count = 0;
	let index = source.indexOf(character);
	while (index !== -1) {
		count++;
		index = source.indexOf(character, index + character.length);
	}
	return count;
}

// node_modules/.pnpm/devlop@1.1.0/node_modules/devlop/lib/default.js
function ok$1() {}

// node_modules/.pnpm/escape-string-regexp@5.0.0/node_modules/escape-string-regexp/index.js
function escapeStringRegexp(string) {
	if (typeof string !== "string") throw new TypeError("Expected a string");
	return string.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&").replace(/-/g, "\\x2d");
}

// node_modules/.pnpm/unist-util-is@6.0.1/node_modules/unist-util-is/lib/index.js
const convert = (function(test) {
	if (test === null || test === void 0) return ok;
	if (typeof test === "function") return castFactory(test);
	if (typeof test === "object") return Array.isArray(test) ? anyFactory(test) : propertiesFactory(test);
	if (typeof test === "string") return typeFactory(test);
	throw new Error("Expected function, string, or object as test");
});
function anyFactory(tests) {
	const checks = [];
	let index = -1;
	while (++index < tests.length) checks[index] = convert(tests[index]);
	return castFactory(any);
	function any(...parameters) {
		let index = -1;
		while (++index < checks.length) if (checks[index].apply(this, parameters)) return true;
		return false;
	}
}
function propertiesFactory(check) {
	const checkAsRecord = check;
	return castFactory(all);
	function all(node) {
		const nodeAsRecord = node;
		let key;
		for (key in check) if (nodeAsRecord[key] !== checkAsRecord[key]) return false;
		return true;
	}
}
function typeFactory(check) {
	return castFactory(type);
	function type(node) {
		return node && node.type === check;
	}
}
function castFactory(testFunction) {
	return check;
	function check(value, index, parent) {
		return Boolean(looksLikeANode(value) && testFunction.call(this, value, typeof index === "number" ? index : void 0, parent || void 0));
	}
}
function ok() {
	return true;
}
function looksLikeANode(value) {
	return value !== null && typeof value === "object" && "type" in value;
}

// node_modules/.pnpm/unist-util-visit-parents@6.1.0/node_modules/unist-util-visit-parents/lib/color.node.js
function color(d) {
	return "\x1B[33m" + d + "\x1B[39m";
}

// node_modules/.pnpm/unist-util-visit-parents@6.1.0/node_modules/unist-util-visit-parents/lib/index.js
const empty = [];
const CONTINUE = true;
const EXIT = false;
const SKIP = "skip";
function visitParents(tree, testOrEnterOrVisitors, enterOrVisitorsOrReverse, reverse) {
	if (!tree || typeof tree !== "object") throw new Error("Unexpected value `" + tree + "` for `tree`, expected node");
	let preorder = true;
	let check;
	let visitors;
	let enter;
	let exit;
	if (typeof enterOrVisitorsOrReverse === "function" || enterOrVisitorsOrReverse && typeof enterOrVisitorsOrReverse === "object") {
		check = testOrEnterOrVisitors;
		visitors = enterOrVisitorsOrReverse;
		if (reverse) preorder = false;
	} else {
		visitors = testOrEnterOrVisitors;
		if (enterOrVisitorsOrReverse) preorder = false;
	}
	if (typeof visitors === "function") enter = visitors;
	else if (visitors && typeof visitors === "object") {
		if (visitors.enter === null || visitors.enter === void 0) {} else if (typeof visitors.enter === "function") enter = visitors.enter;
		else throw new Error("Unexpected value `" + visitors.enter + "` for `visitors.enter`, expected optional visitor");
		if (typeof visitors.exit === "function") exit = visitors.exit;
		else throw new Error("Unexpected value `" + visitors.exit + "` for `visitors.exit`, expected visitor (pass a visitor directly if you only want an enter visitor)");
	} else throw new Error("Unexpected value `" + visitors + "` for `enter` or `visitors`, expected visitor or object with visitors");
	const is = convert(check);
	const step = preorder ? 1 : -1;
	factory(tree, void 0, [])();
	function factory(node, index, parents) {
		const value = node && typeof node === "object" ? node : {};
		if (typeof value.type === "string") {
			const name = typeof value.tagName === "string" ? value.tagName : typeof value.name === "string" ? value.name : void 0;
			Object.defineProperty(visit, "name", { value: "node (" + color(node.type + (name ? "<" + name + ">" : "")) + ")" });
		}
		return visit;
		function visit() {
			const matches = !check || is(node, index, parents[parents.length - 1] || void 0);
			let result = empty;
			if (enter && matches) {
				result = toResult(enter(node, parents, index));
				if (result[0] === false) return result;
			}
			if ("children" in node && node.children) {
				const nodeAsParent = node;
				if (nodeAsParent.children && result[0] !== "skip") {
					let offset = (preorder ? -1 : nodeAsParent.children.length) + step;
					const grandparents = [...parents, nodeAsParent];
					while (offset > -1 && offset < nodeAsParent.children.length) {
						const child = nodeAsParent.children[offset];
						const subresult = factory(child, offset, grandparents)();
						if (subresult[0] === false) return subresult;
						offset = typeof subresult[1] === "number" ? subresult[1] : offset + step;
					}
				}
			}
			if (exit && matches) {
				const exitResult = toResult(exit(node, parents, index));
				if (exitResult[0] === "skip") throw new Error("Unexpected value `" + exitResult[0] + "` from `exit`, expected `CONTINUE`, `EXIT`, index, or nothing");
				if (exitResult[0] === false || typeof exitResult[1] === "number") return exitResult;
			}
			return result;
		}
	}
}
function toResult(value) {
	if (Array.isArray(value)) return value;
	if (typeof value === "number") return [true, value];
	return value === null || value === void 0 ? empty : [value];
}

// node_modules/.pnpm/mdast-util-find-and-replace@3.0.5/node_modules/mdast-util-find-and-replace/lib/index.js
function findAndReplace(tree, list, options) {
	const ignored = convert((options || {}).ignore || []);
	const pairs = toPairs(list);
	let pairIndex = -1;
	while (++pairIndex < pairs.length) visitParents(tree, visitor);
	function visitor(node, parents, index) {
		if (node.type === "text" && typeof index === "number") return handler(node, parents, index);
		if (ignored(node, index, parents[parents.length - 1])) return SKIP;
	}
	function handler(node, parents, index) {
		const parent = parents[parents.length - 1];
		const find = pairs[pairIndex][0];
		const replace = pairs[pairIndex][1];
		let start = 0;
		let change = false;
		let nodes = [];
		find.lastIndex = 0;
		let match = find.exec(node.value);
		while (match) {
			const position = match.index;
			const matchObject = {
				index: match.index,
				input: match.input,
				stack: [...parents, node]
			};
			let value = replace(...match, matchObject);
			if (typeof value === "string") value = value.length > 0 ? {
				type: "text",
				value
			} : void 0;
			if (value !== false) {
				if (start !== position) add({
					type: "text",
					value: node.value.slice(start, position)
				});
				if (Array.isArray(value)) for (const child of value) add(child);
				else if (value) add(value);
				start = position + match[0].length;
				change = true;
			}
			if (value === false || match[0].length === 0) {
				const code = node.value.codePointAt(position) || 0;
				find.lastIndex = position + (/[uv]/.test(find.flags) && code > 65535 ? 2 : 1);
			}
			if (!find.global) break;
			match = find.exec(node.value);
		}
		if (change) {
			if (start < node.value.length) add({
				type: "text",
				value: node.value.slice(start)
			});
			parent.children.splice(index, 1, ...nodes);
		} else nodes = [node];
		return index + nodes.length;
		function add(child) {
			const previous = nodes[nodes.length - 1];
			if (previous && previous.type === "text" && child.type === "text") previous.value += child.value;
			else nodes.push(child);
		}
	}
}
function toPairs(tupleOrList) {
	if (!Array.isArray(tupleOrList)) throw new TypeError("Expected find and replace tuple or list of tuples");
	const result = [];
	const list = !tupleOrList[0] || Array.isArray(tupleOrList[0]) ? tupleOrList : [tupleOrList];
	let index = -1;
	while (++index < list.length) {
		const tuple = list[index];
		result.push([toExpression(tuple[0]), toFunction(tuple[1])]);
	}
	return result;
}
function toExpression(find) {
	return typeof find === "string" ? new RegExp(escapeStringRegexp(find), "g") : find;
}
function toFunction(replace) {
	return typeof replace === "function" ? replace : function() {
		return replace;
	};
}

// node_modules/.pnpm/mdast-util-gfm-autolink-literal@2.1.2/node_modules/mdast-util-gfm-autolink-literal/lib/index.js
function gfmAutolinkLiteralFromMarkdown() {
	return {
		transforms: [transformGfmAutolinkLiterals],
		enter: {
			literalAutolink: enterLiteralAutolink,
			literalAutolinkEmail: enterLiteralAutolinkValue,
			literalAutolinkHttp: enterLiteralAutolinkValue,
			literalAutolinkWww: enterLiteralAutolinkValue
		},
		exit: {
			literalAutolink: exitLiteralAutolink,
			literalAutolinkEmail: exitLiteralAutolinkEmail,
			literalAutolinkHttp: exitLiteralAutolinkHttp,
			literalAutolinkWww: exitLiteralAutolinkWww
		}
	};
}
function enterLiteralAutolink(token) {
	this.enter({
		type: "link",
		title: null,
		url: "",
		children: [],
		position: void 0
	}, token);
}
function enterLiteralAutolinkValue(token) {
	this.config.enter.autolinkProtocol.call(this, token);
}
function exitLiteralAutolinkHttp(token) {
	this.config.exit.autolinkProtocol.call(this, token);
}
function exitLiteralAutolinkWww(token) {
	this.config.exit.data.call(this, token);
	const node = this.stack[this.stack.length - 1];
	/* @__PURE__ */ ok$1(node.type === "link");
	node.url = "http://" + this.sliceSerialize(token);
}
function exitLiteralAutolinkEmail(token) {
	this.config.exit.autolinkEmail.call(this, token);
}
function exitLiteralAutolink(token) {
	this.exit(token);
}
function transformGfmAutolinkLiterals(tree) {
	findAndReplace(tree, [
		[/(?<![\da-z])(https?:\/\/|www(?=\.))([\w-]*\.[\w\-.]*)([^\t\n\r ]*)/gi, findUrl],
		[/(?<![\w+\-.@])xmpp:([\w+\-.]+)@([\w-]+(?:\.[\w-]+)+)(\/(?:[\w\-/]|\.(?=[\dA-Za-z]))*)?/g, findXmpp],
		[/(?<![\w+\-.@])mailto:([\w+\-.]+)@([\w-]+(?:\.[\w-]+)+)/g, findMailto],
		[/(?<![\w+\-.]|(?:^|[^\d@A-Za-z])(?:mailto|xmpp):)([\w+\-.]+)@([\w-]+(?:\.[\w-]+)+)/g, findEmail]
	], { ignore: ["link", "linkReference"] });
}
function findUrl(_, protocol, domain, path, match) {
	if (!previous(match)) return false;
	let prefix = "";
	if (/^w/i.test(protocol)) {
		domain = protocol + domain;
		protocol = "";
		prefix = "http://";
	}
	if (unicodePunctuation(domain.charCodeAt(0)) || !isCorrectDomain(domain)) return false;
	const parts = splitUrl(domain + path);
	const result = {
		type: "link",
		title: null,
		url: prefix + protocol + parts[0],
		children: [{
			type: "text",
			value: protocol + parts[0],
			position: void 0
		}],
		position: void 0
	};
	if (parts[1]) return [result, {
		type: "text",
		value: parts[1],
		position: void 0
	}];
	return result;
}
function findEmail(_, atext, label) {
	if (/[\d\-_]$/.test(label)) return false;
	return {
		type: "link",
		title: null,
		url: "mailto:" + atext + "@" + label,
		children: [{
			type: "text",
			value: atext + "@" + label,
			position: void 0
		}],
		position: void 0
	};
}
function findMailto(_, atext, label) {
	if (/[\d\-_]$/.test(label)) return false;
	const value = "mailto:" + atext + "@" + label;
	return {
		type: "link",
		title: null,
		url: value,
		children: [{
			type: "text",
			value,
			position: void 0
		}],
		position: void 0
	};
}
function findXmpp(matchValue, atext, label, resource, match) {
	if (/[\d\-_]$/.test(label) || resource && (!/[A-Za-z]$/.test(resource) || match.input.charAt(match.index + matchValue.length) === "@")) return false;
	const value = "xmpp:" + atext + "@" + label + (resource || "");
	return {
		type: "link",
		title: null,
		url: value,
		children: [{
			type: "text",
			value,
			position: void 0
		}],
		position: void 0
	};
}
function isCorrectDomain(domain) {
	const parts = domain.split(".");
	if (parts.length < 2 || parts[parts.length - 1] && (/_/.test(parts[parts.length - 1]) || !/[\dA-Za-z]/.test(parts[parts.length - 1])) || parts[parts.length - 2] && (/_/.test(parts[parts.length - 2]) || !/[\dA-Za-z]/.test(parts[parts.length - 2]))) return false;
	return true;
}
function splitUrl(url) {
	let index = url.length;
	while (index > 0) {
		const code = url.charCodeAt(index - 1);
		if (code === 33 || code === 34 || code === 38 || code === 39 || code === 41 || code === 44 || code === 46 || code === 58 || code === 59 || code === 60 || code === 62 || code === 63 || code === 93 || code === 125) index--;
		else break;
	}
	if (index === url.length) return [url, void 0];
	let trail = url.slice(index);
	url = url.slice(0, index);
	let closingParenIndex = trail.indexOf(")");
	const openingParens = ccount(url, "(");
	let closingParens = ccount(url, ")");
	while (closingParenIndex !== -1 && openingParens > closingParens) {
		url += trail.slice(0, closingParenIndex + 1);
		trail = trail.slice(closingParenIndex + 1);
		closingParenIndex = trail.indexOf(")");
		closingParens++;
	}
	return [url, trail];
}
function previous(match) {
	const code = match.input.charCodeAt(match.index - 1);
	return match.index === 0 || unicodeWhitespace(code) || unicodePunctuation(code);
}

// node_modules/.pnpm/mdast-util-gfm-footnote@2.1.0/node_modules/mdast-util-gfm-footnote/lib/index.js
footnoteReference.peek = footnoteReferencePeek;
function enterFootnoteCallString() {
	this.buffer();
}
function enterFootnoteCall(token) {
	this.enter({
		type: "footnoteReference",
		identifier: "",
		label: ""
	}, token);
}
function enterFootnoteDefinitionLabelString() {
	this.buffer();
}
function enterFootnoteDefinition(token) {
	this.enter({
		type: "footnoteDefinition",
		identifier: "",
		label: "",
		children: []
	}, token);
}
function exitFootnoteCallString(token) {
	const label = this.resume();
	const node = this.stack[this.stack.length - 1];
	/* @__PURE__ */ ok$1(node.type === "footnoteReference");
	node.identifier = normalizeIdentifier(this.sliceSerialize(token)).toLowerCase();
	node.label = label;
}
function exitFootnoteCall(token) {
	this.exit(token);
}
function exitFootnoteDefinitionLabelString(token) {
	const label = this.resume();
	const node = this.stack[this.stack.length - 1];
	/* @__PURE__ */ ok$1(node.type === "footnoteDefinition");
	node.identifier = normalizeIdentifier(this.sliceSerialize(token)).toLowerCase();
	node.label = label;
}
function exitFootnoteDefinition(token) {
	this.exit(token);
}
function footnoteReferencePeek() {
	return "[";
}
function footnoteReference(node, _, state, info) {
	const tracker = state.createTracker(info);
	let value = tracker.move("[^");
	const exit = state.enter("footnoteReference");
	const subexit = state.enter("reference");
	value += tracker.move(state.safe(state.associationId(node), {
		after: "]",
		before: value
	}));
	subexit();
	exit();
	value += tracker.move("]");
	return value;
}
function gfmFootnoteFromMarkdown() {
	return {
		enter: {
			gfmFootnoteCallString: enterFootnoteCallString,
			gfmFootnoteCall: enterFootnoteCall,
			gfmFootnoteDefinitionLabelString: enterFootnoteDefinitionLabelString,
			gfmFootnoteDefinition: enterFootnoteDefinition
		},
		exit: {
			gfmFootnoteCallString: exitFootnoteCallString,
			gfmFootnoteCall: exitFootnoteCall,
			gfmFootnoteDefinitionLabelString: exitFootnoteDefinitionLabelString,
			gfmFootnoteDefinition: exitFootnoteDefinition
		}
	};
}

// node_modules/.pnpm/mdast-util-gfm-strikethrough@2.0.1/node_modules/mdast-util-gfm-strikethrough/lib/index.js
handleDelete.attention = attentionDelete;
handleDelete.peek = peekDelete;
function gfmStrikethroughFromMarkdown() {
	return {
		canContainEols: ["delete"],
		enter: { strikethrough: enterStrikethrough },
		exit: { strikethrough: exitStrikethrough }
	};
}
function enterStrikethrough(token) {
	this.enter({
		type: "delete",
		children: [],
		position: void 0
	}, token);
}
function exitStrikethrough(token) {
	this.exit(token);
}
function handleDelete(node, _, state, info) {
	const tracker = state.createTracker(info);
	const sequence = state.stack.includes("strikethrough") ? "~" : "~~";
	const exit = state.enter("strikethrough");
	let value = tracker.move(sequence);
	value += state.containerPhrasing(node, {
		...tracker.current(),
		before: value,
		after: "~"
	});
	value += tracker.move(sequence);
	exit();
	return value;
}
function attentionDelete() {
	return {
		construct: "strikethrough",
		markers: ["~"],
		sizes: [2, 1]
	};
}
function peekDelete() {
	return "~";
}

// node_modules/.pnpm/mdast-util-gfm-table@2.0.1/node_modules/mdast-util-gfm-table/lib/index.js
function gfmTableFromMarkdown() {
	return {
		enter: {
			table: enterTable,
			tableData: enterCell,
			tableHeader: enterCell,
			tableRow: enterRow
		},
		exit: {
			codeText: exitCodeText,
			table: exitTable,
			tableData: exit,
			tableHeader: exit,
			tableRow: exit
		}
	};
}
function enterTable(token) {
	const align = token._align;
	/* @__PURE__ */ ok$1(align, "expected `_align` on table");
	this.enter({
		type: "table",
		align: align.map(function(d) {
			return d === "none" ? null : d;
		}),
		children: [],
		position: void 0
	}, token);
	this.data.inTable = true;
}
function exitTable(token) {
	this.exit(token);
	this.data.inTable = void 0;
}
function enterRow(token) {
	this.enter({
		type: "tableRow",
		children: [],
		position: void 0
	}, token);
}
function exit(token) {
	this.exit(token);
}
function enterCell(token) {
	this.enter({
		type: "tableCell",
		children: [],
		position: void 0
	}, token);
}
function exitCodeText(token) {
	let value = this.resume();
	if (this.data.inTable) value = value.replace(/\\([\\|])/g, replace);
	const node = this.stack[this.stack.length - 1];
	/* @__PURE__ */ ok$1(node.type === "inlineCode");
	node.value = value;
	this.exit(token);
}
function replace($0, $1) {
	return $1 === "|" ? $1 : $0;
}

// node_modules/.pnpm/mdast-util-gfm-task-list-item@2.0.1/node_modules/mdast-util-gfm-task-list-item/lib/index.js
function gfmTaskListItemFromMarkdown() {
	return { exit: {
		taskListCheckValueChecked: exitCheck,
		taskListCheckValueUnchecked: exitCheck,
		paragraph: exitParagraphWithTaskListItem
	} };
}
function exitCheck(token) {
	const node = this.stack[this.stack.length - 2];
	/* @__PURE__ */ ok$1(node.type === "listItem");
	node.checked = token.type === "taskListCheckValueChecked";
}
function exitParagraphWithTaskListItem(token) {
	const parent = this.stack[this.stack.length - 2];
	if (parent && parent.type === "listItem" && typeof parent.checked === "boolean") {
		const node = this.stack[this.stack.length - 1];
		/* @__PURE__ */ ok$1(node.type === "paragraph");
		const head = node.children[0];
		if (head && head.type === "text") {
			const siblings = parent.children;
			let index = -1;
			let firstParagraph;
			while (++index < siblings.length) {
				const sibling = siblings[index];
				if (sibling.type === "paragraph") {
					firstParagraph = sibling;
					break;
				}
			}
			if (firstParagraph === node) {
				head.value = head.value.slice(1);
				if (head.value.length === 0) node.children.shift();
				else if (node.position && head.position && typeof head.position.start.offset === "number") {
					head.position.start.column++;
					head.position.start.offset++;
					node.position.start = { ...head.position.start };
				}
			}
		}
	}
	this.exit(token);
}

// node_modules/.pnpm/mdast-util-gfm@3.1.0/node_modules/mdast-util-gfm/lib/index.js
function gfmFromMarkdown() {
	return [
		gfmAutolinkLiteralFromMarkdown(),
		gfmFootnoteFromMarkdown(),
		gfmStrikethroughFromMarkdown(),
		gfmTableFromMarkdown(),
		gfmTaskListItemFromMarkdown()
	];
}

// node_modules/.pnpm/micromark-extension-gfm-autolink-literal@2.1.0/node_modules/micromark-extension-gfm-autolink-literal/lib/syntax.js
const wwwPrefix = {
	tokenize: tokenizeWwwPrefix,
	partial: true
};
const domain = {
	tokenize: tokenizeDomain,
	partial: true
};
const path = {
	tokenize: tokenizePath,
	partial: true
};
const trail = {
	tokenize: tokenizeTrail,
	partial: true
};
const emailDomainDotTrail = {
	tokenize: tokenizeEmailDomainDotTrail,
	partial: true
};
const wwwAutolink = {
	name: "wwwAutolink",
	tokenize: tokenizeWwwAutolink,
	previous: previousWww
};
const protocolAutolink = {
	name: "protocolAutolink",
	tokenize: tokenizeProtocolAutolink,
	previous: previousProtocol
};
const emailAutolink = {
	name: "emailAutolink",
	tokenize: tokenizeEmailAutolink,
	previous: previousEmail
};
const text = {};
function gfmAutolinkLiteral() {
	return { text };
}
let code = 48;
while (code < 123) {
	text[code] = emailAutolink;
	code++;
	if (code === 58) code = 65;
	else if (code === 91) code = 97;
}
text[43] = emailAutolink;
text[45] = emailAutolink;
text[46] = emailAutolink;
text[95] = emailAutolink;
text[72] = [emailAutolink, protocolAutolink];
text[104] = [emailAutolink, protocolAutolink];
text[87] = [emailAutolink, wwwAutolink];
text[119] = [emailAutolink, wwwAutolink];
function tokenizeEmailAutolink(effects, ok, nok) {
	const self = this;
	let dot;
	let data;
	return start;
	function start(code) {
		if (!gfmAtext(code) || !previousEmail.call(self, self.previous) || previousUnbalanced(self.events)) return nok(code);
		effects.enter("literalAutolink");
		effects.enter("literalAutolinkEmail");
		return atext(code);
	}
	function atext(code) {
		if (gfmAtext(code)) {
			effects.consume(code);
			return atext;
		}
		if (code === 64) {
			effects.consume(code);
			return emailDomain;
		}
		return nok(code);
	}
	function emailDomain(code) {
		if (code === 46) return effects.check(emailDomainDotTrail, emailDomainAfter, emailDomainDot)(code);
		if (code === 45 || code === 95 || asciiAlphanumeric(code)) {
			data = true;
			effects.consume(code);
			return emailDomain;
		}
		return emailDomainAfter(code);
	}
	function emailDomainDot(code) {
		effects.consume(code);
		dot = true;
		return emailDomain;
	}
	function emailDomainAfter(code) {
		if (data && dot && asciiAlpha(self.previous)) {
			effects.exit("literalAutolinkEmail");
			effects.exit("literalAutolink");
			return ok(code);
		}
		return nok(code);
	}
}
function tokenizeWwwAutolink(effects, ok, nok) {
	const self = this;
	return wwwStart;
	function wwwStart(code) {
		if (code !== 87 && code !== 119 || !previousWww.call(self, self.previous) || previousUnbalanced(self.events)) return nok(code);
		effects.enter("literalAutolink");
		effects.enter("literalAutolinkWww");
		return effects.check(wwwPrefix, effects.attempt(domain, effects.attempt(path, wwwAfter), nok), nok)(code);
	}
	function wwwAfter(code) {
		effects.exit("literalAutolinkWww");
		effects.exit("literalAutolink");
		return ok(code);
	}
}
function tokenizeProtocolAutolink(effects, ok, nok) {
	const self = this;
	let buffer = "";
	let seen = false;
	return protocolStart;
	function protocolStart(code) {
		if ((code === 72 || code === 104) && previousProtocol.call(self, self.previous) && !previousUnbalanced(self.events)) {
			effects.enter("literalAutolink");
			effects.enter("literalAutolinkHttp");
			buffer += String.fromCodePoint(code);
			effects.consume(code);
			return protocolPrefixInside;
		}
		return nok(code);
	}
	function protocolPrefixInside(code) {
		if (asciiAlpha(code) && buffer.length < 5) {
			buffer += String.fromCodePoint(code);
			effects.consume(code);
			return protocolPrefixInside;
		}
		if (code === 58) {
			const protocol = buffer.toLowerCase();
			if (protocol === "http" || protocol === "https") {
				effects.consume(code);
				return protocolSlashesInside;
			}
		}
		return nok(code);
	}
	function protocolSlashesInside(code) {
		if (code === 47) {
			effects.consume(code);
			if (seen) return afterProtocol;
			seen = true;
			return protocolSlashesInside;
		}
		return nok(code);
	}
	function afterProtocol(code) {
		return code === null || asciiControl(code) || markdownLineEndingOrSpace(code) || unicodeWhitespace(code) || unicodePunctuation(code) ? nok(code) : effects.attempt(domain, effects.attempt(path, protocolAfter), nok)(code);
	}
	function protocolAfter(code) {
		effects.exit("literalAutolinkHttp");
		effects.exit("literalAutolink");
		return ok(code);
	}
}
function tokenizeWwwPrefix(effects, ok, nok) {
	let size = 0;
	return wwwPrefixInside;
	function wwwPrefixInside(code) {
		if ((code === 87 || code === 119) && size < 3) {
			size++;
			effects.consume(code);
			return wwwPrefixInside;
		}
		if (code === 46 && size === 3) {
			effects.consume(code);
			return wwwPrefixAfter;
		}
		return nok(code);
	}
	function wwwPrefixAfter(code) {
		return code === null ? nok(code) : ok(code);
	}
}
function tokenizeDomain(effects, ok, nok) {
	let underscoreInLastSegment;
	let underscoreInLastLastSegment;
	let seen;
	return domainInside;
	function domainInside(code) {
		if (code === 46 || code === 95) return effects.check(trail, domainAfter, domainAtPunctuation)(code);
		if (code === null || markdownLineEndingOrSpace(code) || unicodeWhitespace(code) || code !== 45 && unicodePunctuation(code)) return domainAfter(code);
		seen = true;
		effects.consume(code);
		return domainInside;
	}
	function domainAtPunctuation(code) {
		if (code === 95) underscoreInLastSegment = true;
		else {
			underscoreInLastLastSegment = underscoreInLastSegment;
			underscoreInLastSegment = void 0;
		}
		effects.consume(code);
		return domainInside;
	}
	function domainAfter(code) {
		if (underscoreInLastLastSegment || underscoreInLastSegment || !seen) return nok(code);
		return ok(code);
	}
}
function tokenizePath(effects, ok) {
	let sizeOpen = 0;
	let sizeClose = 0;
	return pathInside;
	function pathInside(code) {
		if (code === 40) {
			sizeOpen++;
			effects.consume(code);
			return pathInside;
		}
		if (code === 41 && sizeClose < sizeOpen) return pathAtPunctuation(code);
		if (code === 33 || code === 34 || code === 38 || code === 39 || code === 41 || code === 42 || code === 44 || code === 46 || code === 58 || code === 59 || code === 60 || code === 63 || code === 93 || code === 95 || code === 126) return effects.check(trail, ok, pathAtPunctuation)(code);
		if (code === null || markdownLineEndingOrSpace(code) || unicodeWhitespace(code)) return ok(code);
		effects.consume(code);
		return pathInside;
	}
	function pathAtPunctuation(code) {
		if (code === 41) sizeClose++;
		effects.consume(code);
		return pathInside;
	}
}
function tokenizeTrail(effects, ok, nok) {
	return trail;
	function trail(code) {
		if (code === 33 || code === 34 || code === 39 || code === 41 || code === 42 || code === 44 || code === 46 || code === 58 || code === 59 || code === 63 || code === 95 || code === 126) {
			effects.consume(code);
			return trail;
		}
		if (code === 38) {
			effects.consume(code);
			return trailCharacterReferenceStart;
		}
		if (code === 93) {
			effects.consume(code);
			return trailBracketAfter;
		}
		if (code === 60 || code === null || markdownLineEndingOrSpace(code) || unicodeWhitespace(code)) return ok(code);
		return nok(code);
	}
	function trailBracketAfter(code) {
		if (code === null || code === 40 || code === 91 || markdownLineEndingOrSpace(code) || unicodeWhitespace(code)) return ok(code);
		return trail(code);
	}
	function trailCharacterReferenceStart(code) {
		return asciiAlpha(code) ? trailCharacterReferenceInside(code) : nok(code);
	}
	function trailCharacterReferenceInside(code) {
		if (code === 59) {
			effects.consume(code);
			return trail;
		}
		if (asciiAlpha(code)) {
			effects.consume(code);
			return trailCharacterReferenceInside;
		}
		return nok(code);
	}
}
function tokenizeEmailDomainDotTrail(effects, ok, nok) {
	return start;
	function start(code) {
		effects.consume(code);
		return after;
	}
	function after(code) {
		return asciiAlphanumeric(code) ? nok(code) : ok(code);
	}
}
function previousWww(code) {
	return code === null || code === 40 || code === 42 || code === 95 || code === 91 || code === 93 || code === 126 || markdownLineEndingOrSpace(code);
}
function previousProtocol(code) {
	return !asciiAlpha(code);
}
function previousEmail(code) {
	return !(code === 47 || gfmAtext(code));
}
function gfmAtext(code) {
	return code === 43 || code === 45 || code === 46 || code === 95 || asciiAlphanumeric(code);
}
function previousUnbalanced(events) {
	let index = events.length;
	let result = false;
	while (index--) {
		const token = events[index][1];
		if ((token.type === "labelLink" || token.type === "labelImage") && !token._balanced) {
			result = true;
			break;
		}
		if (token._gfmAutolinkLiteralWalkedInto) {
			result = false;
			break;
		}
	}
	if (events.length > 0 && !result) events[events.length - 1][1]._gfmAutolinkLiteralWalkedInto = true;
	return result;
}

// node_modules/.pnpm/micromark-extension-gfm-footnote@2.1.0/node_modules/micromark-extension-gfm-footnote/lib/syntax.js
const indent = {
	tokenize: tokenizeIndent,
	partial: true
};
function gfmFootnote() {
	return {
		document: { [91]: {
			name: "gfmFootnoteDefinition",
			tokenize: tokenizeDefinitionStart,
			continuation: { tokenize: tokenizeDefinitionContinuation },
			exit: gfmFootnoteDefinitionEnd
		} },
		text: {
			[91]: {
				name: "gfmFootnoteCall",
				tokenize: tokenizeGfmFootnoteCall
			},
			[93]: {
				name: "gfmPotentialFootnoteCall",
				add: "after",
				tokenize: tokenizePotentialGfmFootnoteCall,
				resolveTo: resolveToPotentialGfmFootnoteCall
			}
		}
	};
}
function tokenizePotentialGfmFootnoteCall(effects, ok, nok) {
	const self = this;
	let index = self.events.length;
	const defined = self.parser.gfmFootnotes || (self.parser.gfmFootnotes = []);
	let labelStart;
	while (index--) {
		const token = self.events[index][1];
		if (token.type === "labelImage") {
			labelStart = token;
			break;
		}
		if (token.type === "gfmFootnoteCall" || token.type === "labelLink" || token.type === "label" || token.type === "image" || token.type === "link") break;
	}
	return start;
	function start(code) {
		if (!labelStart || !labelStart._balanced) return nok(code);
		const id = normalizeIdentifier(self.sliceSerialize({
			start: labelStart.end,
			end: self.now()
		}));
		if (id.codePointAt(0) !== 94 || !defined.includes(id.slice(1))) return nok(code);
		effects.enter("gfmFootnoteCallLabelMarker");
		effects.consume(code);
		effects.exit("gfmFootnoteCallLabelMarker");
		return ok(code);
	}
}
function resolveToPotentialGfmFootnoteCall(events, context) {
	let index = events.length;
	while (index--) if (events[index][1].type === "labelImage" && events[index][0] === "enter") {
		events[index][1];
		break;
	}
	events[index + 1][1].type = "data";
	events[index + 3][1].type = "gfmFootnoteCallLabelMarker";
	const call = {
		type: "gfmFootnoteCall",
		start: Object.assign({}, events[index + 3][1].start),
		end: Object.assign({}, events[events.length - 1][1].end)
	};
	const marker = {
		type: "gfmFootnoteCallMarker",
		start: Object.assign({}, events[index + 3][1].end),
		end: Object.assign({}, events[index + 3][1].end)
	};
	marker.end.column++;
	marker.end.offset++;
	marker.end._bufferIndex++;
	const string = {
		type: "gfmFootnoteCallString",
		start: Object.assign({}, marker.end),
		end: Object.assign({}, events[events.length - 1][1].start)
	};
	const chunk = {
		type: "chunkString",
		contentType: "string",
		start: Object.assign({}, string.start),
		end: Object.assign({}, string.end)
	};
	const replacement = [
		events[index + 1],
		events[index + 2],
		[
			"enter",
			call,
			context
		],
		events[index + 3],
		events[index + 4],
		[
			"enter",
			marker,
			context
		],
		[
			"exit",
			marker,
			context
		],
		[
			"enter",
			string,
			context
		],
		[
			"enter",
			chunk,
			context
		],
		[
			"exit",
			chunk,
			context
		],
		[
			"exit",
			string,
			context
		],
		events[events.length - 2],
		events[events.length - 1],
		[
			"exit",
			call,
			context
		]
	];
	events.splice(index, events.length - index + 1, ...replacement);
	return events;
}
function tokenizeGfmFootnoteCall(effects, ok, nok) {
	const self = this;
	const defined = self.parser.gfmFootnotes || (self.parser.gfmFootnotes = []);
	let size = 0;
	let data;
	return start;
	function start(code) {
		effects.enter("gfmFootnoteCall");
		effects.enter("gfmFootnoteCallLabelMarker");
		effects.consume(code);
		effects.exit("gfmFootnoteCallLabelMarker");
		return callStart;
	}
	function callStart(code) {
		if (code !== 94) return nok(code);
		effects.enter("gfmFootnoteCallMarker");
		effects.consume(code);
		effects.exit("gfmFootnoteCallMarker");
		effects.enter("gfmFootnoteCallString");
		effects.enter("chunkString").contentType = "string";
		return callData;
	}
	function callData(code) {
		if (size > 999 || code === 93 && !data || code === null || code === 91 || markdownLineEndingOrSpace(code)) return nok(code);
		if (code === 93) {
			effects.exit("chunkString");
			const token = effects.exit("gfmFootnoteCallString");
			if (!defined.includes(normalizeIdentifier(self.sliceSerialize(token)))) return nok(code);
			effects.enter("gfmFootnoteCallLabelMarker");
			effects.consume(code);
			effects.exit("gfmFootnoteCallLabelMarker");
			effects.exit("gfmFootnoteCall");
			return ok;
		}
		if (!markdownLineEndingOrSpace(code)) data = true;
		size++;
		effects.consume(code);
		return code === 92 ? callEscape : callData;
	}
	function callEscape(code) {
		if (code === 91 || code === 92 || code === 93) {
			effects.consume(code);
			size++;
			return callData;
		}
		return callData(code);
	}
}
function tokenizeDefinitionStart(effects, ok, nok) {
	const self = this;
	const defined = self.parser.gfmFootnotes || (self.parser.gfmFootnotes = []);
	let identifier;
	let size = 0;
	let data;
	return start;
	function start(code) {
		effects.enter("gfmFootnoteDefinition")._container = true;
		effects.enter("gfmFootnoteDefinitionLabel");
		effects.enter("gfmFootnoteDefinitionLabelMarker");
		effects.consume(code);
		effects.exit("gfmFootnoteDefinitionLabelMarker");
		return labelAtMarker;
	}
	function labelAtMarker(code) {
		if (code === 94) {
			effects.enter("gfmFootnoteDefinitionMarker");
			effects.consume(code);
			effects.exit("gfmFootnoteDefinitionMarker");
			effects.enter("gfmFootnoteDefinitionLabelString");
			effects.enter("chunkString").contentType = "string";
			return labelInside;
		}
		return nok(code);
	}
	function labelInside(code) {
		if (size > 999 || code === 93 && !data || code === null || code === 91 || markdownLineEndingOrSpace(code)) return nok(code);
		if (code === 93) {
			effects.exit("chunkString");
			const token = effects.exit("gfmFootnoteDefinitionLabelString");
			identifier = normalizeIdentifier(self.sliceSerialize(token));
			effects.enter("gfmFootnoteDefinitionLabelMarker");
			effects.consume(code);
			effects.exit("gfmFootnoteDefinitionLabelMarker");
			effects.exit("gfmFootnoteDefinitionLabel");
			return labelAfter;
		}
		if (!markdownLineEndingOrSpace(code)) data = true;
		size++;
		effects.consume(code);
		return code === 92 ? labelEscape : labelInside;
	}
	function labelEscape(code) {
		if (code === 91 || code === 92 || code === 93) {
			effects.consume(code);
			size++;
			return labelInside;
		}
		return labelInside(code);
	}
	function labelAfter(code) {
		if (code === 58) {
			effects.enter("definitionMarker");
			effects.consume(code);
			effects.exit("definitionMarker");
			if (!defined.includes(identifier)) defined.push(identifier);
			return factorySpace(effects, whitespaceAfter, "gfmFootnoteDefinitionWhitespace");
		}
		return nok(code);
	}
	function whitespaceAfter(code) {
		return ok(code);
	}
}
function tokenizeDefinitionContinuation(effects, ok, nok) {
	return effects.check(blankLine, ok, effects.attempt(indent, ok, nok));
}
function gfmFootnoteDefinitionEnd(effects) {
	effects.exit("gfmFootnoteDefinition");
}
function tokenizeIndent(effects, ok, nok) {
	const self = this;
	return factorySpace(effects, afterPrefix, "gfmFootnoteDefinitionIndent", 5);
	function afterPrefix(code) {
		const tail = self.events[self.events.length - 1];
		return tail && tail[1].type === "gfmFootnoteDefinitionIndent" && tail[2].sliceSerialize(tail[1], true).length === 4 ? ok(code) : nok(code);
	}
}

// node_modules/.pnpm/micromark-extension-gfm-strikethrough@2.1.0/node_modules/micromark-extension-gfm-strikethrough/lib/syntax.js
function gfmStrikethrough(options) {
	let single = (options || {}).singleTilde;
	const tokenizer = {
		name: "strikethrough",
		tokenize: tokenizeStrikethrough,
		resolveAll: resolveAllStrikethrough
	};
	if (single === null || single === void 0) single = true;
	return {
		text: { [126]: tokenizer },
		insideSpan: { null: [tokenizer] },
		attentionMarkers: { null: [126] }
	};
	function resolveAllStrikethrough(events, context) {
		let index = -1;
		while (++index < events.length) if (events[index][0] === "enter" && events[index][1].type === "strikethroughSequenceTemporary" && events[index][1]._close) {
			let open = index;
			while (open--) if (events[open][0] === "exit" && events[open][1].type === "strikethroughSequenceTemporary" && events[open][1]._open && events[index][1].end.offset - events[index][1].start.offset === events[open][1].end.offset - events[open][1].start.offset) {
				events[index][1].type = "strikethroughSequence";
				events[open][1].type = "strikethroughSequence";
				const strikethrough = {
					type: "strikethrough",
					start: Object.assign({}, events[open][1].start),
					end: Object.assign({}, events[index][1].end)
				};
				const text = {
					type: "strikethroughText",
					start: Object.assign({}, events[open][1].end),
					end: Object.assign({}, events[index][1].start)
				};
				const nextEvents = [
					[
						"enter",
						strikethrough,
						context
					],
					[
						"enter",
						events[open][1],
						context
					],
					[
						"exit",
						events[open][1],
						context
					],
					[
						"enter",
						text,
						context
					]
				];
				const insideSpan = context.parser.constructs.insideSpan.null;
				if (insideSpan) splice(nextEvents, nextEvents.length, 0, resolveAll(insideSpan, events.slice(open + 1, index), context));
				splice(nextEvents, nextEvents.length, 0, [
					[
						"exit",
						text,
						context
					],
					[
						"enter",
						events[index][1],
						context
					],
					[
						"exit",
						events[index][1],
						context
					],
					[
						"exit",
						strikethrough,
						context
					]
				]);
				splice(events, open - 1, index - open + 3, nextEvents);
				index = open + nextEvents.length - 2;
				break;
			}
		}
		index = -1;
		while (++index < events.length) if (events[index][1].type === "strikethroughSequenceTemporary") events[index][1].type = "data";
		return events;
	}
	function tokenizeStrikethrough(effects, ok, nok) {
		const previous = this.previous;
		const events = this.events;
		let size = 0;
		return start;
		function start(code) {
			if (previous === 126 && events[events.length - 1][1].type !== "characterEscape") return nok(code);
			effects.enter("strikethroughSequenceTemporary");
			return more(code);
		}
		function more(code) {
			const before = classifyCharacter(previous);
			if (code === 126) {
				if (size > 1) return nok(code);
				effects.consume(code);
				size++;
				return more;
			}
			if (size < 2 && !single) return nok(code);
			const token = effects.exit("strikethroughSequenceTemporary");
			const after = classifyCharacter(code);
			token._open = !after || after === 2 && Boolean(before);
			token._close = !before || before === 2 && Boolean(after);
			return ok(code);
		}
	}
}

// node_modules/.pnpm/micromark-extension-gfm-table@2.1.2/node_modules/micromark-extension-gfm-table/lib/edit-map.js
var EditMap = class {
	constructor() {
		this.map = [];
		this.index = /* @__PURE__ */ new Map();
	}
	add(index, remove, add) {
		addImplementation(this, index, remove, add);
	}
	consume(events) {
		this.map.sort(function(a, b) {
			return a[0] - b[0];
		});
		/* c8 ignore next 3 -- `resolve` is never called without tables, so without edits. */
		if (this.map.length === 0) return;
		let index = this.map.length;
		const vecs = [];
		while (index > 0) {
			index -= 1;
			vecs.push(events.slice(this.map[index][0] + this.map[index][1]), this.map[index][2]);
			events.length = this.map[index][0];
		}
		vecs.push(events.slice());
		events.length = 0;
		let slice = vecs.pop();
		while (slice) {
			for (const element of slice) events.push(element);
			slice = vecs.pop();
		}
		this.map.length = 0;
		this.index.clear();
	}
};
function addImplementation(editMap, at, remove, add) {
	/* c8 ignore next 3 -- `resolve` is never called without tables, so without edits. */
	if (remove === 0 && add.length === 0) return;
	const existing = editMap.index.get(at);
	if (existing) {
		existing[1] += remove;
		existing[2].push(...add);
		return;
	}
	const change = [
		at,
		remove,
		add
	];
	editMap.map.push(change);
	editMap.index.set(at, change);
}

// node_modules/.pnpm/micromark-extension-gfm-table@2.1.2/node_modules/micromark-extension-gfm-table/lib/infer.js
function gfmTableAlign(events, index) {
	let inDelimiterRow = false;
	const align = [];
	while (index < events.length) {
		const event = events[index];
		if (inDelimiterRow) {
			if (event[0] === "enter") {
				if (event[1].type === "tableContent") align.push(events[index + 1][1].type === "tableDelimiterMarker" ? "left" : "none");
			} else if (event[1].type === "tableContent") {
				if (events[index - 1][1].type === "tableDelimiterMarker") {
					const alignIndex = align.length - 1;
					align[alignIndex] = align[alignIndex] === "left" ? "center" : "right";
				}
			} else if (event[1].type === "tableDelimiterRow") break;
		} else if (event[0] === "enter" && event[1].type === "tableDelimiterRow") inDelimiterRow = true;
		index += 1;
	}
	return align;
}

// node_modules/.pnpm/micromark-extension-gfm-table@2.1.2/node_modules/micromark-extension-gfm-table/lib/syntax.js
function gfmTable() {
	return { flow: { null: {
		name: "table",
		tokenize: tokenizeTable,
		resolveAll: resolveTable
	} } };
}
function tokenizeTable(effects, ok, nok) {
	const self = this;
	let size = 0;
	let sizeB = 0;
	let seen;
	return start;
	function start(code) {
		let index = self.events.length - 1;
		while (index > -1) {
			const { type } = self.events[index][1];
			if (type === "lineEnding" || type === "linePrefix") index--;
			else break;
		}
		const tail = index > -1 ? self.events[index][1].type : null;
		const next = tail === "tableHead" || tail === "tableRow" ? bodyRowStart : headRowBefore;
		if (next === bodyRowStart && self.parser.lazy[self.now().line]) return nok(code);
		return next(code);
	}
	function headRowBefore(code) {
		effects.enter("tableHead");
		effects.enter("tableRow");
		return headRowStart(code);
	}
	function headRowStart(code) {
		if (code === 124) return headRowBreak(code);
		seen = true;
		sizeB += 1;
		return headRowBreak(code);
	}
	function headRowBreak(code) {
		if (code === null) return nok(code);
		if (markdownLineEnding(code)) {
			if (sizeB > 1) {
				sizeB = 0;
				self.interrupt = true;
				effects.exit("tableRow");
				effects.enter("lineEnding");
				effects.consume(code);
				effects.exit("lineEnding");
				return headDelimiterStart;
			}
			return nok(code);
		}
		if (markdownSpace(code)) return factorySpace(effects, headRowBreak, "whitespace")(code);
		sizeB += 1;
		if (seen) {
			seen = false;
			size += 1;
		}
		if (code === 124) {
			effects.enter("tableCellDivider");
			effects.consume(code);
			effects.exit("tableCellDivider");
			seen = true;
			return headRowBreak;
		}
		effects.enter("data");
		return headRowData(code);
	}
	function headRowData(code) {
		if (code === null || code === 124 || markdownLineEndingOrSpace(code)) {
			effects.exit("data");
			return headRowBreak(code);
		}
		effects.consume(code);
		return code === 92 ? headRowEscape : headRowData;
	}
	function headRowEscape(code) {
		if (code === 92 || code === 124) {
			effects.consume(code);
			return headRowData;
		}
		return headRowData(code);
	}
	function headDelimiterStart(code) {
		self.interrupt = false;
		if (self.parser.lazy[self.now().line]) return nok(code);
		effects.enter("tableDelimiterRow");
		seen = false;
		if (markdownSpace(code)) return factorySpace(effects, headDelimiterBefore, "linePrefix", self.parser.constructs.disable.null.includes("codeIndented") ? void 0 : 4)(code);
		return headDelimiterBefore(code);
	}
	function headDelimiterBefore(code) {
		if (code === 45 || code === 58) return headDelimiterValueBefore(code);
		if (code === 124) {
			seen = true;
			effects.enter("tableCellDivider");
			effects.consume(code);
			effects.exit("tableCellDivider");
			return headDelimiterCellBefore;
		}
		return headDelimiterNok(code);
	}
	function headDelimiterCellBefore(code) {
		if (markdownSpace(code)) return factorySpace(effects, headDelimiterValueBefore, "whitespace")(code);
		return headDelimiterValueBefore(code);
	}
	function headDelimiterValueBefore(code) {
		if (code === 58) {
			sizeB += 1;
			seen = true;
			effects.enter("tableDelimiterMarker");
			effects.consume(code);
			effects.exit("tableDelimiterMarker");
			return headDelimiterLeftAlignmentAfter;
		}
		if (code === 45) {
			sizeB += 1;
			return headDelimiterLeftAlignmentAfter(code);
		}
		if (code === null || markdownLineEnding(code)) return headDelimiterCellAfter(code);
		return headDelimiterNok(code);
	}
	function headDelimiterLeftAlignmentAfter(code) {
		if (code === 45) {
			effects.enter("tableDelimiterFiller");
			return headDelimiterFiller(code);
		}
		return headDelimiterNok(code);
	}
	function headDelimiterFiller(code) {
		if (code === 45) {
			effects.consume(code);
			return headDelimiterFiller;
		}
		if (code === 58) {
			seen = true;
			effects.exit("tableDelimiterFiller");
			effects.enter("tableDelimiterMarker");
			effects.consume(code);
			effects.exit("tableDelimiterMarker");
			return headDelimiterRightAlignmentAfter;
		}
		effects.exit("tableDelimiterFiller");
		return headDelimiterRightAlignmentAfter(code);
	}
	function headDelimiterRightAlignmentAfter(code) {
		if (markdownSpace(code)) return factorySpace(effects, headDelimiterCellAfter, "whitespace")(code);
		return headDelimiterCellAfter(code);
	}
	function headDelimiterCellAfter(code) {
		if (code === 124) return headDelimiterBefore(code);
		if (code === null || markdownLineEnding(code)) {
			if (!seen || size !== sizeB) return headDelimiterNok(code);
			effects.exit("tableDelimiterRow");
			effects.exit("tableHead");
			return ok(code);
		}
		return headDelimiterNok(code);
	}
	function headDelimiterNok(code) {
		return nok(code);
	}
	function bodyRowStart(code) {
		effects.enter("tableRow");
		return bodyRowBreak(code);
	}
	function bodyRowBreak(code) {
		if (code === 124) {
			effects.enter("tableCellDivider");
			effects.consume(code);
			effects.exit("tableCellDivider");
			return bodyRowBreak;
		}
		if (code === null || markdownLineEnding(code)) {
			effects.exit("tableRow");
			return ok(code);
		}
		if (markdownSpace(code)) return factorySpace(effects, bodyRowBreak, "whitespace")(code);
		effects.enter("data");
		return bodyRowData(code);
	}
	function bodyRowData(code) {
		if (code === null || code === 124 || markdownLineEndingOrSpace(code)) {
			effects.exit("data");
			return bodyRowBreak(code);
		}
		effects.consume(code);
		return code === 92 ? bodyRowEscape : bodyRowData;
	}
	function bodyRowEscape(code) {
		if (code === 92 || code === 124) {
			effects.consume(code);
			return bodyRowData;
		}
		return bodyRowData(code);
	}
}
function resolveTable(events, context) {
	let index = -1;
	let inFirstCellAwaitingPipe = true;
	let rowKind = 0;
	let lastCell = [
		0,
		0,
		0,
		0
	];
	let cell = [
		0,
		0,
		0,
		0
	];
	let afterHeadAwaitingFirstBodyRow = false;
	let lastTableEnd = 0;
	let currentTable;
	let currentBody;
	let currentCell;
	const map = new EditMap();
	while (++index < events.length) {
		const event = events[index];
		const token = event[1];
		if (event[0] === "enter") {
			if (token.type === "tableHead") {
				afterHeadAwaitingFirstBodyRow = false;
				if (lastTableEnd !== 0) {
					flushTableEnd(map, context, lastTableEnd, currentTable, currentBody);
					currentBody = void 0;
					lastTableEnd = 0;
				}
				currentTable = {
					type: "table",
					start: Object.assign({}, token.start),
					end: Object.assign({}, token.end)
				};
				map.add(index, 0, [[
					"enter",
					currentTable,
					context
				]]);
			} else if (token.type === "tableRow" || token.type === "tableDelimiterRow") {
				inFirstCellAwaitingPipe = true;
				currentCell = void 0;
				lastCell = [
					0,
					0,
					0,
					0
				];
				cell = [
					0,
					index + 1,
					0,
					0
				];
				if (afterHeadAwaitingFirstBodyRow) {
					afterHeadAwaitingFirstBodyRow = false;
					currentBody = {
						type: "tableBody",
						start: Object.assign({}, token.start),
						end: Object.assign({}, token.end)
					};
					map.add(index, 0, [[
						"enter",
						currentBody,
						context
					]]);
				}
				rowKind = token.type === "tableDelimiterRow" ? 2 : currentBody ? 3 : 1;
			} else if (rowKind && (token.type === "data" || token.type === "tableDelimiterMarker" || token.type === "tableDelimiterFiller")) {
				inFirstCellAwaitingPipe = false;
				if (cell[2] === 0) {
					if (lastCell[1] !== 0) {
						cell[0] = cell[1];
						currentCell = flushCell(map, context, lastCell, rowKind, void 0, currentCell);
						lastCell = [
							0,
							0,
							0,
							0
						];
					}
					cell[2] = index;
				}
			} else if (token.type === "tableCellDivider") {
				if (inFirstCellAwaitingPipe) inFirstCellAwaitingPipe = false;
				else {
					if (lastCell[1] !== 0) {
						cell[0] = cell[1];
						currentCell = flushCell(map, context, lastCell, rowKind, void 0, currentCell);
					}
					lastCell = cell;
					cell = [
						lastCell[1],
						index,
						0,
						0
					];
				}
			}
		} else if (token.type === "tableHead") {
			afterHeadAwaitingFirstBodyRow = true;
			lastTableEnd = index;
		} else if (token.type === "tableRow" || token.type === "tableDelimiterRow") {
			lastTableEnd = index;
			if (lastCell[1] !== 0) {
				cell[0] = cell[1];
				currentCell = flushCell(map, context, lastCell, rowKind, index, currentCell);
			} else if (cell[1] !== 0) currentCell = flushCell(map, context, cell, rowKind, index, currentCell);
			rowKind = 0;
		} else if (rowKind && (token.type === "data" || token.type === "tableDelimiterMarker" || token.type === "tableDelimiterFiller")) cell[3] = index;
	}
	if (lastTableEnd !== 0) flushTableEnd(map, context, lastTableEnd, currentTable, currentBody);
	map.consume(context.events);
	index = -1;
	while (++index < context.events.length) {
		const event = context.events[index];
		if (event[0] === "enter" && event[1].type === "table") event[1]._align = gfmTableAlign(context.events, index);
	}
	return events;
}
function flushCell(map, context, range, rowKind, rowEnd, previousCell) {
	const groupName = rowKind === 1 ? "tableHeader" : rowKind === 2 ? "tableDelimiter" : "tableData";
	const valueName = "tableContent";
	if (range[0] !== 0) {
		previousCell.end = Object.assign({}, getPoint(context.events, range[0]));
		map.add(range[0], 0, [[
			"exit",
			previousCell,
			context
		]]);
	}
	const now = getPoint(context.events, range[1]);
	previousCell = {
		type: groupName,
		start: Object.assign({}, now),
		end: Object.assign({}, now)
	};
	map.add(range[1], 0, [[
		"enter",
		previousCell,
		context
	]]);
	if (range[2] !== 0) {
		const relatedStart = getPoint(context.events, range[2]);
		const relatedEnd = getPoint(context.events, range[3]);
		const valueToken = {
			type: valueName,
			start: Object.assign({}, relatedStart),
			end: Object.assign({}, relatedEnd)
		};
		map.add(range[2], 0, [[
			"enter",
			valueToken,
			context
		]]);
		if (rowKind !== 2) {
			const start = context.events[range[2]];
			const end = context.events[range[3]];
			start[1].end = Object.assign({}, end[1].end);
			start[1].type = "chunkText";
			start[1].contentType = "text";
			if (range[3] > range[2] + 1) {
				const a = range[2] + 1;
				const b = range[3] - range[2] - 1;
				map.add(a, b, []);
			}
		}
		map.add(range[3] + 1, 0, [[
			"exit",
			valueToken,
			context
		]]);
	}
	if (rowEnd !== void 0) {
		previousCell.end = Object.assign({}, getPoint(context.events, rowEnd));
		map.add(rowEnd, 0, [[
			"exit",
			previousCell,
			context
		]]);
		previousCell = void 0;
	}
	return previousCell;
}
function flushTableEnd(map, context, index, table, tableBody) {
	const exits = [];
	const related = getPoint(context.events, index);
	if (tableBody) {
		tableBody.end = Object.assign({}, related);
		exits.push([
			"exit",
			tableBody,
			context
		]);
	}
	table.end = Object.assign({}, related);
	exits.push([
		"exit",
		table,
		context
	]);
	map.add(index + 1, 0, exits);
}
function getPoint(events, index) {
	const event = events[index];
	const side = event[0] === "enter" ? "start" : "end";
	return event[1][side];
}

// node_modules/.pnpm/micromark-extension-gfm-task-list-item@2.1.0/node_modules/micromark-extension-gfm-task-list-item/lib/syntax.js
const tasklistCheck = {
	name: "tasklistCheck",
	tokenize: tokenizeTasklistCheck
};
function gfmTaskListItem() {
	return { text: { [91]: tasklistCheck } };
}
function tokenizeTasklistCheck(effects, ok, nok) {
	const self = this;
	return open;
	function open(code) {
		if (self.previous !== null || !self._gfmTasklistFirstContentOfListItem) return nok(code);
		effects.enter("taskListCheck");
		effects.enter("taskListCheckMarker");
		effects.consume(code);
		effects.exit("taskListCheckMarker");
		return inside;
	}
	function inside(code) {
		if (markdownLineEndingOrSpace(code)) {
			effects.enter("taskListCheckValueUnchecked");
			effects.consume(code);
			effects.exit("taskListCheckValueUnchecked");
			return close;
		}
		if (code === 88 || code === 120) {
			effects.enter("taskListCheckValueChecked");
			effects.consume(code);
			effects.exit("taskListCheckValueChecked");
			return close;
		}
		return nok(code);
	}
	function close(code) {
		if (code === 93) {
			effects.enter("taskListCheckMarker");
			effects.consume(code);
			effects.exit("taskListCheckMarker");
			effects.exit("taskListCheck");
			return after;
		}
		return nok(code);
	}
	function after(code) {
		if (markdownLineEnding(code)) return ok(code);
		if (markdownSpace(code)) return effects.check({ tokenize: spaceThenNonSpace }, ok, nok)(code);
		return nok(code);
	}
}
function spaceThenNonSpace(effects, ok, nok) {
	return factorySpace(effects, after, "whitespace");
	function after(code) {
		return code === null ? nok(code) : ok(code);
	}
}

// node_modules/.pnpm/micromark-extension-gfm@3.0.0/node_modules/micromark-extension-gfm/index.js
function gfm(options) {
	return combineExtensions([
		gfmAutolinkLiteral(),
		gfmFootnote(),
		gfmStrikethrough(options),
		gfmTable(),
		gfmTaskListItem()
	]);
}

// src/client/markdown-safe.ts
const MAX_ROUNDS = 4;
const MAX_URL_LENGTH = 4096;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;
const SAFE_PROTOCOLS = /* @__PURE__ */ new Set([
	"http:",
	"https:",
	"mailto:"
]);
function parseGfm(text) {
	return fromMarkdown(text, {
		extensions: [gfm({ singleTilde: false })],
		mdastExtensions: [gfmFromMarkdown()]
	});
}
function toSafeUrl(dest) {
	if (typeof dest !== "string") return void 0;
	const trimmed = dest.trim();
	if (trimmed === "" || trimmed.length > MAX_URL_LENGTH) return void 0;
	if (CONTROL_CHARS.test(trimmed)) return void 0;
	let url;
	try {
		url = new URL(trimmed);
	} catch {
		return;
	}
	if (!SAFE_PROTOCOLS.has(url.protocol)) return void 0;
	if (url.username !== "" || url.password !== "") return void 0;
	if ((url.protocol === "http:" || url.protocol === "https:") && url.hostname === "") return void 0;
	return url.href;
}
function escapeInline(value) {
	return value.replace(/[\\`*_\[\]<>&!~|]/gu, (char) => `\\${char}`);
}
function encodeDestination(href) {
	return href.replace(/\(/gu, "%28").replace(/\)/gu, "%29").replace(/\|/gu, "%7C");
}
function offsetsOf(node, sourceLength) {
	const position = node.position;
	const start = position?.start.offset;
	const end = position?.end.offset;
	if (typeof start !== "number" || typeof end !== "number") return void 0;
	if (start < 0 || end > sourceLength || end < start) return void 0;
	return {
		start,
		end
	};
}
function positionedChildren(children, sourceLength) {
	const ranges = [];
	for (const child of children) {
		const range = offsetsOf(child, sourceLength);
		if (range !== void 0) ranges.push(range);
	}
	return ranges;
}
function collectEdits(node, source, edits, counters, inLink) {
	if (node.type === "code" || node.type === "inlineCode") return;
	const span = offsetsOf(node, source.length);
	switch (node.type) {
		case "html":
			if (counters !== void 0) counters.html += 1;
			if (span !== void 0) edits.push({
				start: span.start,
				end: span.end,
				text: source.slice(span.start, span.end).replace(/</gu, "&lt;")
			});
			return;
		case "image": {
			if (counters !== void 0) counters.images += 1;
			const alt = typeof node.alt === "string" ? node.alt : "";
			if (span === void 0) return;
			if (inLink) {
				edits.push({
					start: span.start,
					end: span.end,
					text: escapeInline(alt)
				});
				return;
			}
			const safe = toSafeUrl(node.url);
			if (safe === void 0) {
				edits.push({
					start: span.start,
					end: span.end,
					text: escapeInline(alt)
				});
				return;
			}
			const label = alt === "" ? safe : alt;
			edits.push({
				start: span.start,
				end: span.end,
				text: `[${escapeInline(label)}](${encodeDestination(safe)})`
			});
			return;
		}
		case "imageReference": {
			if (counters !== void 0) counters.images += 1;
			if (span === void 0) return;
			const raw = source.slice(span.start, span.end);
			edits.push({
				start: span.start,
				end: span.end,
				text: raw.startsWith("!") ? raw.slice(1) : raw
			});
			return;
		}
		case "definition":
			if (span !== void 0 && toSafeUrl(node.url) === void 0) {
				if (counters !== void 0) counters.definitions += 1;
				edits.push({
					start: span.start,
					end: span.end,
					text: ""
				});
			}
			return;
		case "link":
			if (span !== void 0 && toSafeUrl(node.url) === void 0) {
				if (counters !== void 0) counters.links += 1;
				const children = positionedChildren(node.children, source.length);
				const first = children[0];
				const last = children[children.length - 1];
				if (first === void 0 || last === void 0) {
					edits.push({
						start: span.start,
						end: span.end,
						text: ""
					});
					return;
				}
				if (first.start > span.start) edits.push({
					start: span.start,
					end: first.start,
					text: ""
				});
				if (last.end < span.end) edits.push({
					start: last.end,
					end: span.end,
					text: ""
				});
			}
			for (const child of node.children) collectEdits(child, source, edits, counters, true);
			return;
		case "linkReference":
			for (const child of node.children) collectEdits(child, source, edits, counters, true);
			return;
		default: {
			const children = node.children;
			if (!Array.isArray(children)) return;
			for (const child of children) collectEdits(child, source, edits, counters, inLink);
			return;
		}
	}
}
function applyEdits(source, edits) {
	const sorted = [...edits].sort((left, right) => left.start - right.start || left.end - right.end);
	const parts = [];
	let cursor = 0;
	for (const edit of sorted) {
		if (edit.start < 0 || edit.end > source.length || edit.end < edit.start) throw new Error("edição inválida");
		if (edit.start < cursor) throw new Error("edição sobreposta");
		parts.push(source.slice(cursor, edit.start), edit.text);
		cursor = edit.end;
	}
	parts.push(source.slice(cursor));
	return parts.join("");
}
function collectProtectedRanges(node, source, ranges) {
	if (node.type === "code" || node.type === "inlineCode") {
		const span = offsetsOf(node, source.length);
		if (span !== void 0) ranges.push(span);
		return;
	}
	if (node.type === "link") {
		const span = offsetsOf(node, source.length);
		if (span !== void 0 && source.startsWith("<", span.start)) {
			ranges.push(span);
			return;
		}
	}
	const children = node.children;
	if (!Array.isArray(children)) return;
	for (const child of children) collectProtectedRanges(child, source, ranges);
}
function mergeRanges(ranges) {
	if (ranges.length < 2) return ranges;
	const sorted = [...ranges].sort((left, right) => left.start - right.start || left.end - right.end);
	const merged = [];
	let current = sorted[0];
	if (current === void 0) return merged;
	for (let index = 1; index < sorted.length; index += 1) {
		const next = sorted[index];
		if (next === void 0) continue;
		if (next.start <= current.end) {
			current = {
				start: current.start,
				end: Math.max(current.end, next.end)
			};
			continue;
		}
		merged.push(current);
		current = next;
	}
	merged.push(current);
	return merged;
}
function backslashesBefore(text, index) {
	let count = 0;
	for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) count += 1;
	return count;
}
function escapeDocument(text, ranges) {
	const parts = [];
	let last = 0;
	let rangeIndex = 0;
	for (let index = 0; index < text.length; index += 1) {
		while (rangeIndex < ranges.length && (ranges[rangeIndex]?.end ?? 0) <= index) rangeIndex += 1;
		const range = ranges[rangeIndex];
		if (range !== void 0 && index >= range.start && index < range.end) continue;
		const char = text[index];
		const next = text[index + 1];
		if (char === "<" && next !== void 0 && /[A-Za-z!/?]/u.test(next)) {
			parts.push(text.slice(last, index), "&lt;");
			last = index + 1;
			continue;
		}
		if (char === "!" && next === "[" && backslashesBefore(text, index) % 2 === 0) {
			parts.push(text.slice(last, index), "\\!");
			last = index + 1;
		}
	}
	parts.push(text.slice(last));
	return parts.join("");
}
function verifyTree(node) {
	switch (node.type) {
		case "image":
		case "imageReference":
		case "html": throw new Error(`nó ${node.type} sobreviveu à sanitização`);
		case "link":
		case "definition": {
			let absolute = false;
			try {
				new URL(node.url);
				absolute = true;
			} catch {
				absolute = false;
			}
			if (absolute && toSafeUrl(node.url) === void 0) throw new Error("link inseguro sobreviveu à sanitização");
			break;
		}
	}
	const children = node.children;
	if (!Array.isArray(children)) return;
	for (const child of children) verifyTree(child);
}
function fallbackCodeBlock(text) {
	let longest = 0;
	const runs = text.match(/`+/gu);
	if (runs !== null) for (const run of runs) longest = Math.max(longest, run.length);
	const fence = "`".repeat(Math.max(3, longest + 1));
	return `${fence}\n${text.endsWith("\n") ? text : `${text}\n`}${fence}\n`;
}
function sanitizeInternal(source, parser) {
	const counters = {
		images: 0,
		html: 0,
		links: 0,
		definitions: 0
	};
	let text = source;
	let cachedTree;
	for (let round = 1; round <= 4; round += 1) {
		const tree = cachedTree ?? parser(text);
		cachedTree = void 0;
		const edits = [];
		collectEdits(tree, text, edits, round === 1 ? counters : void 0, false);
		let candidate = text;
		let candidateTree = tree;
		if (edits.length > 0) {
			candidate = applyEdits(text, edits);
			candidateTree = parser(candidate);
		}
		const ranges = mergeRanges(collectRanges(candidateTree, candidate));
		const escaped = escapeDocument(candidate, ranges);
		if (escaped === text) {
			verifyTree(tree);
			return {
				text: escaped,
				report: {
					...counters,
					rounds: round,
					failedClosed: false
				}
			};
		}
		if (escaped === candidate) {
			const pending = [];
			collectEdits(candidateTree, candidate, pending, void 0, false);
			if (pending.length === 0) {
				verifyTree(candidateTree);
				return {
					text: candidate,
					report: {
						...counters,
						rounds: Math.min(4, round + 1),
						failedClosed: false
					}
				};
			}
			cachedTree = candidateTree;
		}
		text = escaped;
	}
	throw new Error("sanitização sem ponto fixo");
}
function collectRanges(tree, source) {
	const ranges = [];
	collectProtectedRanges(tree, source, ranges);
	return ranges;
}
function sanitizeMarkdownWithReport(source, options = {}) {
	const text = typeof source === "string" ? source : "";
	try {
		return sanitizeInternal(text, options.parser ?? parseGfm);
	} catch {
		return {
			text: fallbackCodeBlock(text),
			report: {
				images: 0,
				html: 0,
				links: 0,
				definitions: 0,
				rounds: 4,
				failedClosed: true
			}
		};
	}
}
function sanitizeMarkdown(source) {
	return sanitizeMarkdownWithReport(source).text;
}

// src/shared/wire.ts
const BTW_FAILURE_REASONS = [
	"rate-limit",
	"quota",
	"overloaded",
	"gateway-timeout",
	"server-error",
	"timeout",
	"first-chunk-timeout",
	"network",
	"auth",
	"invalid-request",
	"context-window",
	"empty-response",
	"stream-closed",
	"http-error",
	"unknown"
];
const BTW_STATUS_STATES = [
	"retrying",
	"queued",
	"waiting"
];

// src/shared/errors.ts
const BTW_PROMOTE_REASONS = [
	"promotion-disabled",
	"subagent-session",
	"exchange-not-found",
	"parent-not-live",
	"parent-running",
	"depth-exceeded",
	"capacity-reached",
	"draining",
	"closing",
	"provider-changed",
	"persistence-unavailable",
	"no-delegation",
	"model-unavailable",
	"aborted",
	"unexpected"
];

// src/client/promote-ui.ts
const PROMOTE_IDLE = Object.freeze({ kind: "idle" });
const PROMOTE_PROMOTING = Object.freeze({ kind: "promoting" });
const EMPTY_PROMOTE_SNAPSHOT = Object.freeze({ states: Object.freeze({}) });
function canPromote(input) {
	if (input.promotion !== "available") return false;
	if (input.isSubagent) return false;
	if (!input.rowCommitted) return false;
	if (input.state.kind === "done") return false;
	if (input.state.kind === "error" && describePromoteError(input.state).hidesButton) return false;
	return true;
}
function describePromoteError(error) {
	switch (typeof error.reason === "string" ? error.reason : void 0) {
		case "no-delegation":
		case "promotion-disabled": return {
			key: "btw.promote.unavailable",
			retryable: false,
			hidesButton: true,
			silent: false
		};
		case "subagent-session": return {
			key: "btw.error.subagent",
			retryable: false,
			hidesButton: true,
			silent: false
		};
		case "depth-exceeded": return {
			key: "btw.promote.error.depth",
			retryable: false,
			hidesButton: false,
			silent: false
		};
		case "capacity-reached": return {
			key: "btw.promote.error.capacity",
			retryable: true,
			hidesButton: false,
			silent: false
		};
		case "draining":
		case "closing":
		case "provider-changed": return {
			key: "btw.promote.error.busy",
			retryable: true,
			hidesButton: false,
			silent: false
		};
		case "parent-running": return {
			key: "btw.promote.error.parentRunning",
			retryable: true,
			hidesButton: false,
			silent: false
		};
		case "persistence-unavailable": return {
			key: "btw.promote.error.persistence",
			retryable: false,
			hidesButton: false,
			silent: false
		};
		case "parent-not-live": return {
			key: "btw.promote.error.notLive",
			retryable: false,
			hidesButton: false,
			silent: false
		};
		case "exchange-not-found": return {
			key: "btw.promote.error.notFound",
			retryable: false,
			hidesButton: false,
			silent: false
		};
		case "aborted": return {
			key: "btw.error.aborted",
			retryable: false,
			hidesButton: false,
			silent: true
		};
		default: return {
			key: "btw.promote.error.generic",
			retryable: error.retryable === true,
			hidesButton: false,
			silent: false
		};
	}
}
function continuableAddress(parentSessionId, childId) {
	return {
		parentSessionId,
		childSessionId: childId,
		mode: "continuable"
	};
}
function isRecord$2(value) {
	return typeof value === "object" && value !== null;
}
const REASONS = new Set(BTW_PROMOTE_REASONS);
function normalizeReason(reason) {
	return typeof reason === "string" && REASONS.has(reason) ? reason : "unknown";
}
function errorLikeOf(error) {
	if (!isRecord$2(error)) return {};
	const result = {};
	const reason = error["reason"];
	if (typeof reason === "string") result.reason = reason;
	const retryable = error["retryable"];
	if (typeof retryable === "boolean") result.retryable = retryable;
	const message = error["message"];
	if (typeof message === "string") result.message = message;
	const details = error["details"];
	if (isRecord$2(details)) {
		const detailReason = details["reason"];
		if (result.reason === void 0 && typeof detailReason === "string") result.reason = detailReason;
		const detailRetryable = details["retryable"];
		if (result.retryable === void 0 && typeof detailRetryable === "boolean") result.retryable = detailRetryable;
	}
	return result;
}
function createPromoteController(deps) {
	const states = /* @__PURE__ */ new Map();
	const inflight = /* @__PURE__ */ new Map();
	const listeners = /* @__PURE__ */ new Set();
	let snapshot = EMPTY_PROMOTE_SNAPSHOT;
	const rebuildSnapshot = () => {
		const next = {};
		let count = 0;
		for (const [exchangeId, state] of states) {
			if (state.kind === "idle") continue;
			next[exchangeId] = state;
			count += 1;
		}
		snapshot = count === 0 ? EMPTY_PROMOTE_SNAPSHOT : Object.freeze({ states: Object.freeze(next) });
	};
	const notify = () => {
		rebuildSnapshot();
		for (const listener of [...listeners]) try {
			listener();
		} catch {}
	};
	const stateOf = (exchangeId) => states.get(exchangeId) ?? PROMOTE_IDLE;
	const settleError = (exchangeId, error) => {
		const extracted = errorLikeOf(error);
		const description = describePromoteError(extracted);
		if (description.silent) {
			states.delete(exchangeId);
			notify();
			return PROMOTE_IDLE;
		}
		const state = {
			kind: "error",
			reason: normalizeReason(extracted.reason),
			retryable: description.retryable,
			...typeof extracted.message === "string" && extracted.message !== "" ? { hostMessage: extracted.message } : {}
		};
		states.set(exchangeId, state);
		notify();
		if (extracted.reason === "no-delegation" || extracted.reason === "promotion-disabled") try {
			Promise.resolve(deps.refreshStatus()).catch(() => {});
		} catch {}
		return state;
	};
	const run = async (exchangeId) => {
		let result;
		try {
			result = await deps.call(exchangeId);
		} catch (error) {
			return settleError(exchangeId, error);
		}
		if (result.ok !== true) return settleError(exchangeId, result.error);
		const receipt = result.value;
		if (!isRecord$2(receipt) || typeof receipt["childId"] !== "string" || typeof receipt["name"] !== "string") return settleError(exchangeId, { details: {
			reason: "unexpected",
			retryable: false
		} });
		const done = {
			kind: "done",
			childId: receipt["childId"],
			name: receipt["name"]
		};
		states.set(exchangeId, done);
		notify();
		return done;
	};
	return {
		stateOf,
		promote(exchangeId) {
			if (typeof exchangeId !== "string" || exchangeId === "") return Promise.resolve(PROMOTE_IDLE);
			const current = stateOf(exchangeId);
			if (current.kind === "done") return Promise.resolve(current);
			if (current.kind === "promoting") {
				const pending = inflight.get(exchangeId);
				if (pending !== void 0) return pending;
				return Promise.resolve(current);
			}
			states.set(exchangeId, PROMOTE_PROMOTING);
			notify();
			const running = run(exchangeId);
			inflight.set(exchangeId, running);
			running.finally(() => {
				if (inflight.get(exchangeId) === running) inflight.delete(exchangeId);
			});
			return running;
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		snapshot() {
			return snapshot;
		}
	};
}

// src/client/styles.ts
const CARD_CSS = `
.dsh-btw-card {
  --dsh-btw-pad-x: 12px;
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
  container: dsh-btw / inline-size;
  position: relative;
  box-sizing: border-box;
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 6px;
  width: calc(
    100% - 2 * var(--dsh-composer-side-clearance, 16px) - 4 * var(--dsh-composer-dock-inset, 8px)
  );
  max-width: calc(var(--dsh-composer-card-max-width, 100%) - 4 * var(--dsh-composer-dock-inset, 8px));
  margin: 0 auto;
  padding: 4px var(--dsh-btw-pad-x) 10px;
  border: 0;
  border-radius: var(--dsw-radius-lg, 16px);
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-layer-1));
  backdrop-filter: var(--dsw-menu-backdrop-filter, none);
  box-shadow: var(--dsw-elevation-panel, 0 0 0 1px var(--dsw-alias-border-l1));
  color: var(--dsw-alias-label-primary);
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: 20px;
  text-align: start;
  outline: none;
}
.dsh-btw-card[data-btw-state='error'] {
  --dsw-elevation-stroke-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 55%, transparent);
}
.dsh-btw-card[data-btw-state='degraded'] {
  --dsw-elevation-stroke-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, transparent);
}
.dsh-btw-card :focus-visible {
  outline-style: solid;
  outline-offset: 1px;
}
.dsh-btw-sr,
.dsh-btw-btn-label-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
.dsh-btw-glyph {
  display: block;
  flex: none;
}
.dsh-btw-glyph-accent {
  fill: var(--dsw-alias-link);
}

/* ── cabeçalho ─────────────────────────────────────────────────────────── */
.dsh-btw-header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 32px;
}
.dsh-btw-lead {
  display: grid;
  flex: none;
  place-items: center;
  width: 16px;
  height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-btw-title {
  flex: none;
  font-weight: 500;
  line-height: 24px;
  color: var(--dsw-alias-label-primary);
  white-space: nowrap;
}
.dsh-btw-subtle {
  color: var(--dsw-alias-label-tertiary);
}
.dsh-btw-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 0 8px;
  border-radius: 999px;
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 20px;
}
.dsh-btw-chip::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-warn-primary);
}
.dsh-btw-chip-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-btw-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
  margin-inline-start: auto;
  margin-inline-end: -6px;
}

/* ── botões ────────────────────────────────────────────────────────────── */
.dsh-btw-btn,
.dsh-btw-icon {
  position: relative;
  box-sizing: border-box;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  font: inherit;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.dsh-btw-btn {
  gap: 6px;
  height: 26px;
  padding: 0 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
}
.dsh-btw-icon {
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-btw-btn:disabled,
.dsh-btw-icon:disabled {
  opacity: 0.4;
  cursor: default;
}
.dsh-btw-btn:active:not(:disabled),
.dsh-btw-icon:active:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-active);
}
.dsh-btw-btn-outline {
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3);
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-btn-primary {
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
  font-weight: 500;
}
.dsh-btw-btn[data-btw-emphasis='primary'] {
  box-shadow: inset 0 0 0 1px var(--dsw-alias-link);
  color: var(--dsw-alias-label-primary);
  font-weight: 500;
}
.dsh-btw-btn[data-btw-emphasis='primary'] .dsh-btw-glyph {
  color: var(--dsw-alias-link);
}
@media (hover: hover) {
  .dsh-btw-btn:hover:not(:disabled),
  .dsh-btw-icon:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
  .dsh-btw-btn-primary:hover:not(:disabled) {
    background: var(--dsw-alias-button-primary-hover);
    color: var(--dsw-alias-label-primary-foreground);
  }
  .dsh-btw-icon[data-btw-tone='danger']:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover-danger);
    color: var(--dsw-alias-state-error-primary);
  }
}

/* ── progresso e banner de espera ──────────────────────────────────────── */
.dsh-btw-progress {
  position: relative;
  height: 2px;
  margin: -2px calc(-1 * var(--dsh-btw-pad-x)) 0;
  overflow: hidden;
  background: transparent;
}
.dsh-btw-progress::before {
  content: '';
  position: absolute;
  inset-block: 0;
  inline-size: 40%;
  background: linear-gradient(90deg, transparent, var(--dsw-alias-link), transparent);
  animation: dsh-btw-progress 1.4s ease-in-out infinite;
}
@keyframes dsh-btw-progress {
  from {
    inset-inline-start: -40%;
  }
  to {
    inset-inline-start: 100%;
  }
}
.dsh-btw-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.dsh-btw-banner::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-link);
  animation: dsh-btw-pulse 1.6s ease-in-out infinite;
}
.dsh-btw-banner[data-tone='warn']::before {
  background: var(--dsw-alias-state-warn-primary);
}
.dsh-btw-banner[data-tone='error']::before {
  background: var(--dsw-alias-state-error-primary);
  animation: none;
}
@keyframes dsh-btw-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

/* ── fio lateral (a partir de 2 trocas; com 1 ele só repetiria a pergunta) ── */
.dsh-btw-thread {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-inline: -6px;
}
.dsh-btw-thread[data-btw-thread-count='1'] {
  display: none;
}
.dsh-btw-thread-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-inline: 8px;
  font-size: 11px;
  line-height: 18px;
}
.dsh-btw-thread-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  max-height: 136px;
  overflow: auto;
  overscroll-behavior: contain;
}
.dsh-btw-row {
  box-sizing: border-box;
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.dsh-btw-row::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.45;
}
.dsh-btw-row-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-btw-row .dsh-btw-glyph {
  color: var(--dsw-alias-link);
}
@media (hover: hover) {
  .dsh-btw-row:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-secondary);
  }
}
.dsh-btw-row[data-btw-focused='true'] {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-row[data-btw-focused='true']::before {
  background: var(--dsw-alias-link);
  opacity: 1;
}
.dsh-btw-older,
.dsh-btw-counter {
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.dsh-btw-counter {
  margin-inline-start: auto;
  text-align: end;
}

/* ── pergunta, raciocínio e resposta ───────────────────────────────────── */
.dsh-btw-question {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  overflow: hidden;
  padding-inline-start: 10px;
  border-inline-start: 2px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-btw-question[data-btw-empty] {
  padding-inline-start: 0;
  border: 0;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-btw-question:empty {
  display: none;
}
.dsh-btw-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: min(40vh, 420px);
  overflow: auto;
  overscroll-behavior: contain;
}
.dsh-btw-reasoning {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}
.dsh-btw-reasoning-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  margin-inline-start: -4px;
  padding: 0 6px 0 4px;
  border: 0;
  border-radius: var(--dsw-radius-xs, 4px);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.dsh-btw-chevron {
  transition: transform 120ms ease;
}
.dsh-btw-reasoning[data-open='true'] .dsh-btw-chevron {
  transform: rotate(90deg);
}
@media (hover: hover) {
  .dsh-btw-reasoning-toggle:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-secondary);
  }
}
.dsh-btw-reasoning-body {
  align-self: stretch;
  margin-block: 2px 4px;
  padding-inline-start: 10px;
  border-inline-start: 2px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-tertiary);
}
.dsh-btw-thinking {
  color: var(--dsw-alias-label-tertiary);
  animation: dsh-btw-pulse 1.6s ease-in-out infinite;
}
.dsh-btw-answer {
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
/* O Factory de Markdown do DSH usa a variante compact (cor terciária, feita
   para o raciocínio). Aqui é a RESPOSTA: volta ao rótulo primário. */
.dsh-btw-answer [data-markdown-variant] {
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-plain {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* ── avisos (degradação, erro, interrupção) ────────────────────────────── */
.dsh-btw-callout {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.dsh-btw-callout .dsh-btw-glyph {
  margin-block-start: 1px;
}
.dsh-btw-callout-text {
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-btw-degraded .dsh-btw-glyph {
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-btw-error {
  background: var(--dsw-alias-interactive-bg-hover-danger);
}
.dsh-btw-error .dsh-btw-glyph {
  color: var(--dsw-alias-state-error-primary);
}
.dsh-btw-error-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.dsh-btw-error-row > .dsh-btw-error {
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-btw-cancelled {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
}
.dsh-btw-cancelled::before {
  content: '';
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 2px;
  background: var(--dsw-alias-state-warn-primary);
}

/* ── barra de ações da resposta + métricas ─────────────────────────────── */
.dsh-btw-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  min-height: 28px;
}
.dsh-btw-footer {
  display: inline-flex;
  flex: 1 1 auto;
  align-items: center;
  min-width: 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
}
.dsh-btw-footer-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-btw-tools {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
  margin-inline: auto -6px;
}
.dsh-btw-tools-sep {
  flex: none;
  width: 1px;
  height: 14px;
  margin-inline: 4px;
  background: var(--dsw-alias-border-l2);
}

/* ── promoção f: aviso persistente logo abaixo do botão ────────────────── */
.dsh-btw-promote {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.dsh-btw-promote > .dsh-btw-glyph {
  margin-block-start: 1px;
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-btw-promote-text {
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-btw-promote[data-btw-promote-state='done'] {
  align-items: center;
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-promote[data-btw-promote-state='done'] > .dsh-btw-glyph {
  margin-block-start: 0;
  color: var(--dsw-alias-state-success-primary);
}
.dsh-btw-promote-busy {
  color: var(--dsw-alias-label-secondary);
}
.dsh-btw-spin {
  animation: dsh-btw-spin 0.9s linear infinite;
}
@keyframes dsh-btw-spin {
  to {
    transform: rotate(360deg);
  }
}

/* ── follow-up: campo do fio lateral (não é o compositor) ──────────────── */
.dsh-btw-compose {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  margin-block-start: 2px;
  padding: 4px 4px 4px 12px;
  border-radius: var(--dsw-radius-md, 12px);
  background: var(--dsw-alias-interactive-bg-hover);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2);
}
.dsh-btw-compose:focus-within {
  box-shadow: inset 0 0 0 1px var(--dsw-alias-border-l4);
}
.dsh-btw-followup {
  box-sizing: border-box;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 26px;
  max-height: 120px;
  padding: 3px 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  line-height: 20px;
  resize: none;
  outline: none;
  field-sizing: content;
}
.dsh-btw-followup::placeholder {
  color: var(--dsw-alias-label-tertiary);
}
.dsh-btw-followup:disabled {
  cursor: default;
}
.dsh-btw-compose:has(.dsh-btw-followup:disabled) {
  opacity: 0.6;
}
.dsh-btw-send {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
.dsh-btw-send:disabled {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-tertiary);
  opacity: 1;
}
@media (hover: hover) {
  .dsh-btw-send:hover:not(:disabled) {
    background: var(--dsw-alias-button-primary-hover);
    color: var(--dsw-alias-label-primary-foreground);
  }
}

/* ── região viva (acima da barra de ações) e dica de teclas ─────────────── */
.dsh-btw-live {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.dsh-btw-live[data-btw-tone='warn'] {
  color: var(--dsw-alias-label-primary);
}
.dsh-btw-live[data-btw-tone='warn']::before,
.dsh-btw-live[data-btw-tone='error']::before {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-inline-end: 6px;
  border-radius: 50%;
  vertical-align: middle;
  background: var(--dsw-alias-state-warn-primary);
}
.dsh-btw-live[data-btw-tone='error']::before {
  background: var(--dsw-alias-state-error-primary);
}
.dsh-btw-live:empty {
  display: none;
}
/* Fatia de estado da barra de ações: o uso e a dica de teclas ocupam a MESMA
   célula e o foco só troca a visibilidade. O cartão cresce para cima a partir
   do compositor: uma linha que surgisse no foco empurraria os botões para cima
   entre o mousedown e o mouseup, e o 1.º clique se perderia. */
.dsh-btw-status {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  flex: 1 1 0;
  align-items: center;
  min-width: 0;
}
.dsh-btw-status > * {
  grid-area: 1 / 1;
}
.dsh-btw-keys-hint {
  visibility: hidden;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 18px;
  letter-spacing: 0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Só com foco de TECLADO no cartão ou num controle dele: os atalhos de uma
   letra não valem no campo de follow-up, e o clique do mouse não mostra a dica. */
.dsh-btw-card:focus-visible .dsh-btw-keys-hint {
  visibility: visible;
}
.dsh-btw-card:focus-visible .dsh-btw-status > .dsh-btw-footer {
  visibility: hidden;
}
.dsh-btw-card:has(:focus-visible:not(textarea)) .dsh-btw-keys-hint {
  visibility: visible;
}
.dsh-btw-card:has(:focus-visible:not(textarea)) .dsh-btw-status > .dsh-btw-footer {
  visibility: hidden;
}

/* ── modo expandido (sidebar float): ocupa o painel, sem moldura própria ── */
.dsh-btw-expanded {
  width: 100%;
  max-width: none;
  min-height: 100%;
  margin: 0;
  padding: 4px 14px 14px;
  border-radius: 0;
  background: transparent;
  backdrop-filter: none;
  box-shadow: none;
}
.dsh-btw-expanded .dsh-btw-body {
  flex: 1 1 auto;
  max-height: none;
}
.dsh-btw-expanded .dsh-btw-question {
  display: block;
  -webkit-line-clamp: unset;
}

/* ── larguras estreitas: rótulos viram só ícone (o nome acessível fica) ── */
@container dsh-btw (max-width: 460px) {
  .dsh-btw-btn-label {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .dsh-btw-btn:has(.dsh-btw-btn-label) {
    width: 28px;
    padding: 0;
  }
  .dsh-btw-chip-text {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-btw-progress::before {
    animation: none;
    inline-size: 100%;
    opacity: 0.6;
  }
  .dsh-btw-banner::before,
  .dsh-btw-thinking,
  .dsh-btw-spin,
  .dsh-btw-indicator::before {
    animation: none;
  }
  .dsh-btw-chevron {
    transition: none;
  }
}
`.trim();
const INDICATOR_CSS = `
.dsh-btw-indicator {
  position: relative;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 1px 8px;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px);
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-btw-indicator::before {
  content: '';
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-link);
  animation: dsh-btw-indicator-pulse 1.6s ease-in-out infinite;
}
.dsh-btw-indicator .dsh-btw-glyph-accent {
  fill: var(--dsw-alias-link);
}
.dsh-btw-indicator:focus-visible {
  outline-style: solid;
  outline-offset: 1px;
}
@media (hover: hover) {
  .dsh-btw-indicator:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
}
@keyframes dsh-btw-indicator-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.3;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-btw-indicator::before {
    animation: none;
  }
}
`.trim();

// src/client/error-ui.ts
function isRecord$1(value) {
	return typeof value === "object" && value !== null;
}
function numberOf(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function positiveInteger(value) {
	const parsed = numberOf(value);
	if (parsed === void 0) return void 0;
	const rounded = Math.trunc(parsed);
	return rounded >= 1 ? rounded : void 0;
}
function isFailureReason(value) {
	return typeof value === "string" && BTW_FAILURE_REASONS.includes(value);
}
function isStatusState(value) {
	return typeof value === "string" && BTW_STATUS_STATES.includes(value);
}
function statusBanner(chunk, nowMs, startedAtMs) {
	const rawState = chunk["state"];
	if (!isStatusState(rawState)) return void 0;
	if (rawState === "retrying") {
		const attempt = positiveInteger(chunk["attempt"]) ?? 1;
		const maxAttempts = positiveInteger(chunk["maxAttempts"]) ?? attempt;
		const retryAfterMs = numberOf(chunk["retryAfterMs"]);
		const params = {
			n: attempt,
			max: maxAttempts
		};
		if (retryAfterMs !== void 0 && retryAfterMs > 0) {
			const elapsed = Math.max(0, nowMs - startedAtMs);
			const remaining = Math.max(0, retryAfterMs - elapsed);
			params["seconds"] = Math.max(1, Math.ceil(remaining / 1e3));
			return {
				tone: "warn",
				messageKey: "btw.status.retryingAfter",
				params,
				showRetry: false,
				substate: rawState
			};
		}
		return {
			tone: "warn",
			messageKey: "btw.status.retrying",
			params,
			showRetry: false,
			substate: rawState
		};
	}
	if (rawState === "queued") return {
		tone: "info",
		messageKey: "btw.status.queued",
		params: { position: positiveInteger(chunk["position"]) ?? 1 },
		showRetry: false,
		substate: rawState
	};
	const elapsedMs = numberOf(chunk["elapsedMs"]) ?? 0;
	return {
		tone: "info",
		messageKey: "btw.status.stalled",
		params: { seconds: Math.max(0, Math.round(elapsedMs / 1e3)) },
		showRetry: false,
		substate: rawState
	};
}
function errorBanner(chunk) {
	const reason = chunk["reason"];
	const code = chunk["code"];
	return {
		tone: "error",
		messageKey: isFailureReason(reason) ? reasonKeyOf(reason) : errorKeyOf(typeof code === "string" ? code : ""),
		params: {},
		showRetry: chunk["retryable"] === true
	};
}
function bannerFor(chunk, nowMs = 0, startedAtMs = 0) {
	if (!isRecord$1(chunk)) return void 0;
	const kind = chunk["kind"];
	if (kind === "status") return statusBanner(chunk, nowMs, startedAtMs);
	if (kind === "error") return errorBanner(chunk);
}

// src/client/store.ts
var BtwAskError = class extends Error {
	code;
	retryable;
	constructor(code, message, retryable = false) {
		super(message);
		this.name = "BtwAskError";
		this.code = code;
		this.retryable = retryable;
	}
};
const INITIAL_VIEW = {
	state: "idle",
	visible: false,
	question: "",
	reasoning: "",
	text: ""
};
const DEFAULT_HISTORY_MAX = 20;
const EMPTY_THREAD = Object.freeze([]);
const DEFAULT_ACK_TIMEOUT_MS = 15e3;
const DEFAULT_TIMERS$1 = { set(fn, ms) {
	const handle = setTimeout(fn, ms);
	return () => {
		clearTimeout(handle);
	};
} };
function isRecord(value) {
	return typeof value === "object" && value !== null;
}
function isUsage(value) {
	if (!isRecord(value)) return false;
	for (const field of [
		"inputTokens",
		"cacheReadTokens",
		"cacheWriteTokens",
		"outputTokens"
	]) if (typeof value[field] !== "number") return false;
	const hit = value["cacheHitRatio"];
	const cost = value["costUsd"];
	return (hit === null || typeof hit === "number") && (cost === null || typeof cost === "number");
}
function isRoute(value) {
	if (!isRecord(value)) return false;
	const effort = value["effort"];
	return typeof value["provider"] === "string" && typeof value["model"] === "string" && (effort === void 0 || typeof effort === "string");
}
function isExchange(value) {
	if (!isRecord(value)) return false;
	const degraded = value["degraded"];
	return typeof value["id"] === "string" && typeof value["question"] === "string" && typeof value["answer"] === "string" && typeof value["at"] === "string" && typeof value["openTurn"] === "boolean" && (value["reasoning"] === void 0 || typeof value["reasoning"] === "string") && (value["usage"] === void 0 || isUsage(value["usage"])) && (degraded === void 0 || degraded === "tool-call-attempt" || degraded === "max-tokens" || degraded === "aborted");
}
function clearBanner(view) {
	if (view.banner === void 0 && view.substate === void 0) return view;
	const next = { ...view };
	delete next.banner;
	delete next.substate;
	return next;
}
function reduceChunk(view, chunk) {
	if (!isRecord(chunk)) return view;
	switch (chunk["kind"]) {
		case "accepted": {
			const exchangeId = chunk["exchangeId"];
			if (typeof exchangeId !== "string") return view;
			const openTurn = chunk["openTurn"];
			const route = chunk["route"];
			return {
				...clearBanner(view),
				state: "streaming",
				exchangeId,
				...typeof openTurn === "boolean" ? { openTurn } : {},
				...isRoute(route) ? { route } : {}
			};
		}
		case "status": {
			const banner = bannerFor(chunk);
			if (banner === void 0) return view;
			return {
				...view,
				state: "accepting",
				...banner.substate === void 0 ? {} : { substate: banner.substate },
				banner
			};
		}
		case "reasoning-delta": {
			const text = chunk["text"];
			if (typeof text !== "string") return view;
			const base = clearBanner(view);
			return {
				...base,
				reasoning: base.reasoning + text
			};
		}
		case "text-delta": {
			const text = chunk["text"];
			if (typeof text !== "string") return view;
			const base = clearBanner(view);
			return {
				...base,
				text: base.text + text
			};
		}
		case "degraded": {
			const reason = chunk["reason"];
			if (reason !== "tool-call-attempt" && reason !== "max-tokens") return view;
			return {
				...view,
				state: "degraded",
				degraded: reason
			};
		}
		case "usage": {
			const usage = chunk["usage"];
			return isUsage(usage) ? {
				...view,
				usage
			} : view;
		}
		case "done": {
			const exchange = chunk["exchange"];
			if (!isExchange(exchange)) return view;
			const degraded = exchange.degraded;
			const base = {
				...clearBanner(view),
				text: exchange.answer,
				exchangeId: exchange.id,
				...exchange.reasoning === void 0 ? {} : { reasoning: exchange.reasoning },
				...exchange.usage === void 0 ? {} : { usage: exchange.usage }
			};
			if (degraded === "aborted") return {
				...base,
				state: "idle",
				visible: true,
				cancelled: true
			};
			if (degraded !== void 0 || view.state === "degraded") {
				const reason = degraded === "tool-call-attempt" || degraded === "max-tokens" ? degraded : void 0;
				return {
					...base,
					state: "degraded",
					degraded: reason ?? view.degraded ?? "tool-call-attempt"
				};
			}
			return {
				...base,
				state: "done"
			};
		}
		case "error": {
			const code = chunk["code"];
			const message = chunk["message"];
			if (typeof code !== "string" || typeof message !== "string") return view;
			const retryable = chunk["retryable"] === true;
			const reason = chunk["reason"];
			const httpStatus = chunk["httpStatus"];
			const retryAfterMs = chunk["retryAfterMs"];
			return {
				...clearBanner(view),
				state: "error",
				error: {
					code,
					message,
					...retryable ? { retryable } : {},
					...typeof reason === "string" ? { reason } : {},
					...typeof httpStatus === "number" ? { httpStatus } : {},
					...typeof retryAfterMs === "number" ? { retryAfterMs } : {}
				}
			};
		}
		default: return view;
	}
}
function buildRows(view) {
	const thread = view.thread ?? EMPTY_THREAD;
	const rows = thread.map((exchange) => ({
		id: exchange.id,
		question: exchange.question,
		answer: exchange.answer,
		...exchange.reasoning === void 0 || exchange.reasoning === "" ? {} : { reasoning: exchange.reasoning },
		...exchange.usage === void 0 ? {} : { usage: exchange.usage },
		...exchange.degraded === void 0 ? {} : { degraded: exchange.degraded },
		live: false
	}));
	if (view.question === "") return rows;
	const liveId = view.exchangeId;
	if (liveId !== void 0 && thread.some((exchange) => exchange.id === liveId)) return rows;
	if (view.state === "done") return rows;
	rows.push({
		id: liveId ?? "",
		question: view.question,
		answer: view.text,
		...view.reasoning === "" ? {} : { reasoning: view.reasoning },
		...view.usage === void 0 ? {} : { usage: view.usage },
		...view.degraded === void 0 ? {} : { degraded: view.degraded },
		live: true,
		...view.error === void 0 ? {} : { error: view.error }
	});
	return rows;
}
function liveRowIndex(view) {
	if (view.question === "") return void 0;
	const thread = view.thread ?? EMPTY_THREAD;
	const liveId = view.exchangeId;
	if (liveId !== void 0 && thread.some((exchange) => exchange.id === liveId)) return void 0;
	if (view.state === "done") return void 0;
	return thread.length;
}
function historyMaxOf(view) {
	const value = view.historyMax;
	if (typeof value === "number" && Number.isFinite(value) && value >= 1) return Math.floor(value);
	return 20;
}
function timeOf(exchange) {
	const parsed = Date.parse(exchange.at);
	return Number.isFinite(parsed) ? parsed : 0;
}
function appendExchange(thread, exchange, max) {
	const next = thread.filter((item) => item.id !== exchange.id);
	next.push(exchange);
	if (next.length > max) next.splice(0, next.length - max);
	return next;
}
function mergeThread(local, remote, max) {
	const byId = /* @__PURE__ */ new Map();
	for (const exchange of local) if (isExchange(exchange)) byId.set(exchange.id, exchange);
	for (const exchange of remote) {
		if (!isExchange(exchange)) continue;
		if (exchange.degraded === "aborted") continue;
		byId.set(exchange.id, exchange);
	}
	const merged = [...byId.values()].sort((left, right) => timeOf(left) - timeOf(right));
	return merged.length > max ? merged.slice(merged.length - max) : merged;
}
function normalizeStatus(raw) {
	if (!isRecord(raw)) return void 0;
	const persistence = raw["persistence"];
	const promotion = raw["promotion"];
	const delivery = raw["promotionDelivery"];
	const history = raw["history"];
	const max = isRecord(history) ? history["max"] : void 0;
	return {
		historyMax: typeof max === "number" && Number.isFinite(max) && max >= 1 ? Math.floor(max) : 20,
		persistence: persistence === "none" || persistence === "private-jsonl" ? persistence : "memory",
		promotion: promotion === "available" ? "available" : "unavailable",
		promotionDelivery: delivery === "caller" ? "caller" : "parent"
	};
}
function isTerminalChunk(chunk) {
	if (!isRecord(chunk)) return false;
	const kind = chunk["kind"];
	return kind === "done" || kind === "error";
}
function codeOf(error) {
	if (!isRecord(error)) return void 0;
	return typeof error["code"] === "string" ? error["code"] : void 0;
}
function retryableOf(error) {
	if (!isRecord(error)) return false;
	if (error["retryable"] === true) return true;
	const details = error["details"];
	return isRecord(details) && details["retryable"] === true;
}
var BtwSessionStore = class {
	sessionId;
	view;
	deps;
	listeners = /* @__PURE__ */ new Set();
	current = INITIAL_VIEW;
	seq = 0;
	disposed = false;
	armed = false;
	pending;
	controller;
	handle;
	acked = false;
	hydrateInFlight;
	retrying = false;
	constructor(sessionId, deps) {
		this.sessionId = sessionId;
		this.deps = deps;
		this.view = {
			getSnapshot: () => this.current,
			subscribe: (listener) => {
				this.listeners.add(listener);
				return () => {
					this.listeners.delete(listener);
				};
			}
		};
	}
	ask(question) {
		if (this.disposed) return Promise.reject(new BtwAskError("btw/disabled", this.deps.t("btw.error.disabled")));
		const text = question.trim();
		if (text === "") return Promise.reject(new BtwAskError("btw/invalid-request", this.deps.t("btw.error.invalidRequest", { message: "" })));
		if (this.current.state === "accepting" || this.current.state === "streaming") return Promise.reject(new BtwAskError("btw/busy", this.deps.t("btw.error.busy")));
		if (this.current.state === "degraded") {
			const previousExchange = this.current.exchangeId;
			this.abortLive();
			if (previousExchange !== void 0) this.cancelRemote(previousExchange);
		}
		const previous = this.current;
		this.armed = this.deps.onScreen?.getSnapshot().has(this.sessionId) === true;
		const seq = ++this.seq;
		const controller = new AbortController();
		this.controller = controller;
		this.setView({
			...this.freshView(),
			state: "accepting",
			visible: true,
			question: text,
			focusIndex: void 0
		});
		const request = {
			question: text,
			clientRequestId: this.deps.newId()
		};
		const timers = this.deps.timers ?? DEFAULT_TIMERS$1;
		const pendingPromise = new Promise((resolve, reject) => {
			let settled = false;
			let cancelTimer = () => {};
			const settle = (error) => {
				if (settled) return;
				settled = true;
				cancelTimer();
				if (this.pending?.seq === seq) this.pending = void 0;
				if (error === void 0) resolve();
				else reject(error);
			};
			cancelTimer = timers.set(() => {
				if (settled) return;
				this.abortLive();
				if (this.seq === seq) this.setView(previous);
				settle(new BtwAskError("btw/internal", this.deps.t("btw.error.ackTimeout"), true));
			}, this.deps.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS);
			this.pending = {
				seq,
				previous,
				settle
			};
			let started;
			try {
				started = this.deps.remote.start(this.sessionId, request);
			} catch (error) {
				if (this.seq === seq) this.setView(previous);
				settle(this.admissionError(error));
				return;
			}
			started.then((result) => {
				if (settled || this.seq !== seq) {
					if (result.ok) this.cancelLiveBestEffort(result.value.exchangeId);
					return;
				}
				if (!result.ok) {
					this.setView(previous);
					settle(this.admissionError(result.error));
					return;
				}
				if (this.current.persistence === "none" && this.current.visible !== true) {
					settle();
					this.cancelRemote(result.value.exchangeId);
					return;
				}
				this.setView({
					...this.current,
					state: "streaming",
					exchangeId: result.value.exchangeId,
					openTurn: result.value.openTurn,
					...isRoute(result.value.route) ? { route: result.value.route } : {}
				});
				settle();
				if (!this.acked) {
					this.acked = true;
					this.hydrate();
				}
				this.pump(seq, controller, result.value.exchangeId);
			}, (error) => {
				if (settled || this.seq !== seq) return;
				this.setView(previous);
				settle(this.admissionError(error));
			});
		});
		pendingPromise.catch(() => {});
		return pendingPromise;
	}
	cancel() {
		const state = this.current.state;
		if (state === "accepting" && this.pending !== void 0) {
			const pending = this.pending;
			this.seq += 1;
			this.pending = void 0;
			pending.settle(new BtwAskError("btw/aborted", this.deps.t("btw.error.aborted")));
			this.abortLive();
			this.setView(pending.previous);
			return;
		}
		if (state !== "accepting" && state !== "streaming" && state !== "degraded") return;
		const exchangeId = this.current.exchangeId;
		this.seq += 1;
		this.abortLive();
		this.setView({
			...this.current,
			state: "idle",
			visible: true,
			cancelled: true
		});
		if (exchangeId !== void 0) this.cancelRemote(exchangeId);
	}
	retry() {
		if (this.disposed || this.retrying) return;
		if (this.current.state !== "error") return;
		if (this.current.error?.retryable !== true) return;
		const question = this.current.question;
		if (question === "") return;
		this.retrying = true;
		this.ask(question).catch(() => {}).finally(() => {
			this.retrying = false;
		});
	}
	onScreenChanged(screen) {
		if (this.disposed || !this.armed) return;
		if (screen.has(this.sessionId)) return;
		const state = this.current.state;
		if (state !== "accepting" && state !== "streaming" && state !== "degraded") return;
		this.armed = false;
		this.cancel();
	}
	reopen() {
		if (this.disposed) return;
		this.setView({
			...this.current,
			visible: true
		});
		if ((this.current.thread ?? EMPTY_THREAD).length === 0 && this.current.persistence !== "none") this.hydrate();
	}
	hide() {
		if (this.disposed) return;
		if (this.current.persistence === "none") {
			this.setView(this.noneHiddenView());
			return;
		}
		this.setView({
			...this.current,
			visible: false
		});
	}
	clear() {
		if (this.disposed) return;
		this.cancel();
		this.seq += 1;
		this.abortLive();
		this.setView({
			...this.freshView(),
			thread: void 0,
			focusIndex: void 0,
			followUpDraft: ""
		});
		try {
			this.deps.remote.clear(this.sessionId).then((result) => {
				if (!result.ok) this.warnLine(`clear falhou: ${result.error.code}`);
			}, () => {
				this.warnLine("clear falhou");
			});
		} catch {
			this.warnLine("clear falhou");
		}
	}
	async hydrate() {
		if (this.disposed) return;
		const inFlight = this.hydrateInFlight;
		if (inFlight !== void 0) return inFlight;
		const running = this.runHydrate();
		this.hydrateInFlight = running;
		try {
			await running;
		} finally {
			if (this.hydrateInFlight === running) this.hydrateInFlight = void 0;
		}
	}
	focusAt(index) {
		if (this.disposed) return;
		if (typeof index !== "number" || !Number.isFinite(index)) return;
		const rows = buildRows(this.current);
		const target = Math.trunc(index);
		if (target < 0 || target >= rows.length) return;
		if (this.current.focusIndex === target) return;
		this.setView({
			...this.current,
			focusIndex: target
		});
	}
	focusPrev() {
		if (this.disposed) return;
		const rows = buildRows(this.current);
		if (rows.length === 0) return;
		const current = this.current.focusIndex;
		if (current === void 0) {
			if (rows.length < 2) return;
			this.setView({
				...this.current,
				focusIndex: rows.length - 2
			});
			return;
		}
		if (current <= 0) return;
		this.setView({
			...this.current,
			focusIndex: current - 1
		});
	}
	focusNext() {
		if (this.disposed) return;
		const current = this.current.focusIndex;
		if (current === void 0) return;
		const rows = buildRows(this.current);
		if (rows.length === 0) return;
		const target = current + 1;
		if (target >= rows.length - 1) {
			this.setView({
				...this.current,
				focusIndex: void 0
			});
			return;
		}
		this.setView({
			...this.current,
			focusIndex: Math.max(0, target)
		});
	}
	setFollowUpDraft(text) {
		if (this.disposed) return;
		const next = typeof text === "string" ? text : "";
		if ((this.current.followUpDraft ?? "") === next) return;
		this.setView({
			...this.current,
			followUpDraft: next
		});
	}
	discard() {
		if (this.disposed) return;
		const thread = this.current.thread;
		if ((thread === void 0 || thread.length === 0) && this.current.focusIndex === void 0) return;
		this.setView({
			...this.current,
			thread: EMPTY_THREAD,
			focusIndex: void 0
		});
	}
	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		this.seq += 1;
		const pending = this.pending;
		this.pending = void 0;
		this.abortLive();
		pending?.settle(new BtwAskError("btw/aborted", this.deps.t("btw.error.aborted")));
	}
	freshView() {
		const current = this.current;
		return {
			...INITIAL_VIEW,
			...current.thread === void 0 ? {} : { thread: current.thread },
			...current.historyMax === void 0 ? {} : { historyMax: current.historyMax },
			...current.persistence === void 0 ? {} : { persistence: current.persistence },
			...current.promotion === void 0 ? {} : { promotion: current.promotion },
			...current.promotionDelivery === void 0 ? {} : { promotionDelivery: current.promotionDelivery },
			...current.followUpDraft === void 0 ? {} : { followUpDraft: current.followUpDraft }
		};
	}
	noneHiddenView() {
		const current = this.current;
		return {
			...INITIAL_VIEW,
			persistence: "none",
			...current.historyMax === void 0 ? {} : { historyMax: current.historyMax },
			...current.promotion === void 0 ? {} : { promotion: current.promotion },
			...current.promotionDelivery === void 0 ? {} : { promotionDelivery: current.promotionDelivery }
		};
	}
	async runHydrate() {
		const seq = this.seq;
		let statusRaw;
		let listRaw;
		try {
			const status = await this.deps.remote.status(this.sessionId);
			if (status.ok !== true) return;
			statusRaw = status.value;
			const list = await this.deps.remote.list(this.sessionId);
			if (list.ok !== true) return;
			listRaw = list.value;
		} catch {
			return;
		}
		if (this.disposed || this.seq !== seq) return;
		const status = normalizeStatus(statusRaw);
		if (status === void 0) return;
		const remote = Array.isArray(listRaw) ? listRaw : EMPTY_THREAD;
		const thread = mergeThread(this.current.thread ?? EMPTY_THREAD, remote, status.historyMax);
		const focusIndex = this.current.focusIndex !== void 0 && this.current.focusIndex < thread.length ? this.current.focusIndex : void 0;
		this.setView({
			...this.current,
			thread,
			focusIndex,
			historyMax: status.historyMax,
			persistence: status.persistence,
			promotion: status.promotion,
			promotionDelivery: status.promotionDelivery
		});
	}
	afterChunk(next, chunk) {
		if (!isRecord(chunk) || chunk["kind"] !== "done") return next;
		if (next.persistence === "none" && next.visible !== true) return this.noneHiddenView();
		const exchange = chunk["exchange"];
		if (!isExchange(exchange)) return next;
		if (exchange.degraded === "aborted") return next;
		const max = historyMaxOf(next);
		const before = next.thread ?? EMPTY_THREAD;
		const pending = liveRowIndex(next);
		const thread = appendExchange(before, exchange, max);
		const focusIndex = pending === void 0 ? next.focusIndex !== void 0 && next.focusIndex < thread.length ? next.focusIndex : void 0 : next.focusIndex === pending ? void 0 : next.focusIndex;
		return {
			...next,
			thread,
			focusIndex
		};
	}
	setView(next) {
		if (next === this.current) return;
		this.current = next;
		for (const listener of [...this.listeners]) try {
			listener();
		} catch {}
	}
	admissionError(error) {
		if (error instanceof BtwAskError) return error;
		const code = codeOf(error) ?? "btw/internal";
		const hostMessage = isRecord(error) && typeof error["message"] === "string" ? error["message"] : "";
		return new BtwAskError(code, describeError(code, hostMessage, this.deps.t), retryableOf(error));
	}
	abortLive() {
		const controller = this.controller;
		this.controller = void 0;
		try {
			controller?.abort();
		} catch {}
		const handle = this.handle;
		this.handle = void 0;
		try {
			handle?.dispose();
		} catch {}
	}
	cancelLiveBestEffort(exchangeId) {
		this.cancelRemote(exchangeId);
	}
	cancelRemote(exchangeId) {
		try {
			this.deps.remote.cancel(this.sessionId, exchangeId).then(() => {}, () => this.warnLine("cancel falhou"));
		} catch {
			this.warnLine("cancel falhou");
		}
	}
	warnLine(line) {
		try {
			this.deps.warn?.(line);
		} catch {}
	}
	async pump(seq, controller, exchangeId) {
		if (this.seq !== seq) return;
		const handle = this.openWatch(exchangeId, controller, seq);
		if (handle === void 0) return;
		this.handle = handle;
		try {
			for await (const chunk of handle) {
				if (this.seq !== seq) return;
				if (this.current.persistence === "none" && this.current.visible !== true) {
					if (isTerminalChunk(chunk)) return;
					continue;
				}
				this.setView(this.afterChunk(reduceChunk(this.current, chunk), chunk));
				if (isTerminalChunk(chunk)) return;
			}
			if (this.seq !== seq) return;
			this.setView(this.errorView("btw/internal", this.deps.t("btw.error.interrupted"), void 0, "stream-closed"));
		} catch (error) {
			if (this.seq !== seq) return;
			const code = codeOf(error) ?? "btw/internal";
			const hostMessage = isRecord(error) && typeof error["message"] === "string" ? error["message"] : "";
			this.setView(this.errorView(code, describeError(code, hostMessage, this.deps.t)));
		} finally {
			try {
				handle.dispose();
			} catch {}
			if (this.handle === handle) this.handle = void 0;
			if (this.controller === controller) this.controller = void 0;
		}
	}
	errorView(code, message, error, reason) {
		return {
			...clearBanner(this.current),
			state: "error",
			error: {
				code,
				message,
				...retryableOf(error) ? { retryable: true } : {},
				...reason === void 0 ? {} : { reason }
			}
		};
	}
	openWatch(exchangeId, controller, seq) {
		try {
			return this.deps.remote.watch(this.sessionId, exchangeId, controller.signal);
		} catch (error) {
			if (this.seq !== seq) return void 0;
			this.setView(this.errorView("btw/internal", this.deps.t("btw.error.interrupted"), error));
			return;
		}
	}
};
var BtwStores = class {
	deps;
	stores = /* @__PURE__ */ new Map();
	live = /* @__PURE__ */ new Set();
	unsubscribeOnScreen;
	constructor(deps) {
		this.deps = deps;
		const onScreen = deps.onScreen;
		if (onScreen !== void 0) this.unsubscribeOnScreen = onScreen.subscribe(() => {
			this.applyOnScreen();
		});
	}
	applyOnScreen() {
		const onScreen = this.deps.onScreen;
		if (onScreen === void 0) return;
		const screen = onScreen.getSnapshot();
		for (const store of [...this.stores.values()]) store.onScreenChanged(screen);
	}
	of(sessionId) {
		const existing = this.stores.get(sessionId);
		if (existing !== void 0) return existing;
		const created = new BtwSessionStore(sessionId, this.deps);
		this.stores.set(sessionId, created);
		return created;
	}
	peek(sessionId) {
		return this.stores.get(sessionId);
	}
	dispose(sessionId) {
		const store = this.stores.get(sessionId);
		if (store === void 0) return;
		this.stores.delete(sessionId);
		store.dispose();
	}
	sweep(live) {
		const removed = [];
		for (const sessionId of this.live) {
			if (live.has(sessionId)) continue;
			const store = this.stores.get(sessionId);
			if (store === void 0) continue;
			this.stores.delete(sessionId);
			store.dispose();
			removed.push(sessionId);
		}
		this.live = new Set(live);
		return removed;
	}
	disposeAll() {
		const unsubscribe = this.unsubscribeOnScreen;
		this.unsubscribeOnScreen = void 0;
		if (unsubscribe !== void 0) try {
			unsubscribe();
		} catch {}
		const stores = [...this.stores.values()];
		this.stores.clear();
		this.live = /* @__PURE__ */ new Set();
		for (const store of stores) store.dispose();
	}
};

// src/client/BtwCard.tsx
const NO_EXPANDED_STATE = {
	supported: false,
	open: false
};
function useNoExpandedState(select) {
	return select(NO_EXPANDED_STATE);
}
function useNoPromoteSnapshot(select) {
	return select(EMPTY_PROMOTE_SNAPSHOT);
}
const BTW_TEST_IDS = {
	question: "btw-question",
	reasoning: "btw-reasoning",
	reasoningToggle: "btw-reasoning-toggle",
	answer: "btw-answer",
	usage: "btw-usage",
	degraded: "btw-degraded",
	error: "btw-error",
	stop: "btw-stop",
	hide: "btw-hide",
	expand: "btw-expand",
	thread: "btw-thread",
	row: "btw-thread-row",
	older: "btw-older",
	counter: "btw-counter",
	followup: "btw-followup",
	copy: "btw-copy",
	insert: "btw-insert",
	clear: "btw-clear",
	live: "btw-live",
	keysHint: "btw-keys-hint",
	promote: "btw-promote",
	openSubagent: "btw-open-subagent",
	promoteNote: "btw-promote-note",
	promoteRetry: "btw-promote-retry",
	banner: "btw-banner",
	retry: "btw-retry"
};
const THREAD_VISIBLE_ROWS = 5;
const STREAM_MARKDOWN_LIMIT = 5e4;
const MARKDOWN_FACTORY$1 = "conversation.chat.reasoning.content";
function compactTokens(n) {
	if (!Number.isFinite(n) || n <= 0) return "0";
	if (n < 1e3) return String(Math.round(n));
	let factor = 1e3;
	let suffix = "K";
	if (n >= 1e9) {
		factor = 1e9;
		suffix = "B";
	} else if (n >= 1e6) {
		factor = 1e6;
		suffix = "M";
	}
	let scaled = n / factor;
	if (Math.round(scaled) >= 1e3 && factor === 1e3) {
		factor = 1e6;
		suffix = "M";
		scaled = n / factor;
	}
	if (scaled >= 10) return `${Math.round(scaled)}${suffix}`;
	const fixed = scaled.toFixed(1);
	return `${fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed}${suffix}`;
}
function formatUsdAmount(c) {
	if (typeof c !== "number" || !Number.isFinite(c) || c < 0) return void 0;
	if (c === 0) return "0";
	if (c < 1e-4) return "<0.0001";
	if (c < .01) return c.toFixed(4);
	return c.toFixed(2);
}
function cachePercent(r) {
	if (typeof r !== "number" || !Number.isFinite(r)) return void 0;
	return Math.min(100, Math.max(0, Math.round(r * 100)));
}
function usageTextOf$1(usage, t) {
	const input = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
	const hit = cachePercent(usage.cacheHitRatio);
	const cost = formatUsdAmount(usage.costUsd);
	const params = {
		in: compactTokens(input),
		out: compactTokens(usage.outputTokens)
	};
	let key = "btw.footer.usageBasic";
	if (hit !== void 0 && cost !== void 0) {
		key = "btw.footer.usage";
		params["hit"] = hit;
		params["cost"] = cost;
	} else if (hit !== void 0) {
		key = "btw.footer.usageNoCost";
		params["hit"] = hit;
	} else if (cost !== void 0) {
		key = "btw.footer.usageNoCache";
		params["cost"] = cost;
	}
	const title = `in ${input} (${usage.inputTokens} uncached + ${usage.cacheReadTokens} cache read + ${usage.cacheWriteTokens} cache write) · out ${usage.outputTokens}${hit === void 0 ? "" : ` · cache ${hit}%`}${cost === void 0 ? "" : ` · US$ ${cost}`}`;
	return {
		text: t(key, params),
		title
	};
}
var MarkdownBoundary$1 = class extends react.Component {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	render() {
		return this.state.failed ? this.props.fallback : this.props.children;
	}
};
function FactoryMarkdown$1(props) {
	const safe = (0, react.useMemo)(() => sanitizeMarkdown(props.text), [props.text]);
	const plain = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
		className: "dsh-btw-plain",
		children: props.text
	});
	return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(react_jsx_runtime.Fragment, { children: props.renderFactorySlot(MARKDOWN_FACTORY$1, {
		text: safe,
		running: props.running
	}, { fallback: plain }) });
}
function MarkdownBody$1(props) {
	const deferred = (0, react.useDeferredValue)(props.text);
	const plain = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
		className: "dsh-btw-plain",
		children: deferred
	});
	const factory = props.renderFactorySlot;
	if (factory === void 0) return plain;
	if (props.running && deferred.length > 5e4) return plain;
	return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MarkdownBoundary$1, {
		fallback: plain,
		children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(FactoryMarkdown$1, {
			text: deferred,
			running: props.running,
			renderFactorySlot: factory
		})
	});
}
const Answer = (0, react.memo)(function Answer(props) {
	return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MarkdownBody$1, {
		text: props.text,
		running: props.running,
		renderFactorySlot: props.renderFactorySlot
	});
});
const Reasoning$1 = (0, react.memo)(function Reasoning(props) {
	const [open, setOpen] = (0, react.useState)(false);
	const bodyId = (0, react.useId)();
	return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
		className: "dsh-btw-reasoning",
		"data-testid": BTW_TEST_IDS.reasoning,
		"data-open": open ? "true" : "false",
		children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
			type: "button",
			className: "dsh-btw-reasoning-toggle",
			"data-testid": BTW_TEST_IDS.reasoningToggle,
			"aria-expanded": open,
			"aria-controls": bodyId,
			onClick: () => {
				setOpen((value) => !value);
			},
			children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, {
				name: "chevron",
				className: "dsh-btw-chevron",
				size: 14
			}), props.toggleLabel]
		}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
			className: "dsh-btw-reasoning-body",
			id: bodyId,
			hidden: !open,
			children: open ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MarkdownBody$1, {
				text: props.text,
				running: props.running,
				renderFactorySlot: props.renderFactorySlot
			}) : null
		})]
	});
});
const Usage = (0, react.memo)(function Usage(props) {
	const { text, title } = usageTextOf$1(props.usage, props.t);
	return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
		className: "dsh-btw-footer",
		"data-testid": BTW_TEST_IDS.usage,
		title,
		children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
			className: "dsh-btw-footer-text",
			children: text
		})
	});
});
function IconButton(props) {
	return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
		type: "button",
		className: "dsh-btw-icon",
		"data-testid": props.testId,
		"data-btw-tone": props.tone,
		"aria-keyshortcuts": props.shortcut,
		"aria-label": props.ariaLabel,
		"aria-expanded": props.ariaExpanded,
		title: props.label,
		disabled: props.disabled,
		onClick: props.onClick,
		children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, { name: props.glyph }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
			className: "dsh-btw-sr",
			children: props.label
		})]
	});
}
function LabeledButton(props) {
	return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
		type: "button",
		className: props.variant === void 0 ? "dsh-btw-btn" : `dsh-btw-btn ${props.variant}`,
		"data-testid": props.testId,
		"data-btw-emphasis": props.emphasis,
		"aria-keyshortcuts": props.shortcut,
		"aria-busy": props.busy === true ? true : void 0,
		title: props.label,
		disabled: props.disabled,
		onClick: props.onClick,
		children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, {
			name: props.glyph,
			className: props.glyphClassName
		}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
			className: "dsh-btw-btn-label",
			children: props.label
		})]
	});
}
const ThreadRow = (0, react.memo)(function ThreadRow(props) {
	const onFocus = () => {
		props.onFocusRow(props.index);
	};
	return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
		type: "button",
		className: "dsh-btw-row",
		"data-testid": BTW_TEST_IDS.row,
		"data-btw-exchange-id": props.row.id,
		"data-btw-focused": props.focused ? "true" : "false",
		"data-btw-promoted": props.promoted ? "" : void 0,
		"aria-current": props.focused ? "true" : void 0,
		title: props.row.question,
		onClick: onFocus,
		children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
			className: "dsh-btw-row-text",
			children: props.row.question
		}), props.promoted ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, {
			name: "branch",
			size: 14
		}) : null]
	});
});
function focusedRowOf(view, rows) {
	if (rows.length === 0) return void 0;
	const requested = view.focusIndex;
	const index = requested !== void 0 && Number.isInteger(requested) && requested >= 0 && requested < rows.length ? requested : rows.length - 1;
	const row = rows[index];
	return row === void 0 ? void 0 : {
		row,
		index
	};
}
function paneRowOf(view) {
	return {
		id: view.exchangeId ?? "",
		question: view.question,
		answer: view.text,
		...view.reasoning === "" ? {} : { reasoning: view.reasoning },
		...view.usage === void 0 ? {} : { usage: view.usage },
		...view.degraded === void 0 ? {} : { degraded: view.degraded },
		live: true,
		...view.error === void 0 ? {} : { error: view.error }
	};
}
function followErrorOf(error, t) {
	const message = error instanceof Error && error.message !== "" ? error.message : t("btw.error.generic");
	return {
		code: typeof error === "object" && error !== null && typeof error.code === "string" ? error.code : "btw/internal",
		message
	};
}
function BtwCardView(props) {
	const view = props.useBtw((current) => current);
	const useExpanded = props.useExpanded ?? useNoExpandedState;
	const expandedSupported = useExpanded((state) => state.supported);
	const expandedOpen = useExpanded((state) => state.open);
	const promoteSnapshot = (props.usePromote ?? useNoPromoteSnapshot)((snapshot) => snapshot);
	const bodyRef = (0, react.useRef)(null);
	const rootRef = (0, react.useRef)(null);
	const stickToBottomRef = (0, react.useRef)(true);
	const previousFocusRef = (0, react.useRef)(null);
	const clearConfirm = (0, react.useMemo)(() => createClearConfirm({}), []);
	const [clearArmed, setClearArmed] = (0, react.useState)(false);
	const [liveMessage, setLiveMessage] = (0, react.useState)("");
	const [localDraft, setLocalDraft] = (0, react.useState)("");
	const [followError, setFollowError] = (0, react.useState)(void 0);
	const [followPending, setFollowPending] = (0, react.useState)(false);
	(0, react.useEffect)(() => {
		return clearConfirm.subscribe(() => {
			setClearArmed(clearConfirm.isArmed());
		});
	}, [clearConfirm]);
	(0, react.useEffect)(() => {
		return () => {
			clearConfirm.disarm();
		};
	}, [clearConfirm]);
	const { t } = props;
	const state = view.state;
	const visible = view.visible;
	const active = state === "accepting" || state === "streaming";
	const streaming = state === "streaming";
	const thread = view.thread;
	const historyMax = typeof view.historyMax === "number" && view.historyMax >= 1 ? Math.floor(view.historyMax) : 20;
	const rows = (0, react.useMemo)(() => buildRows(view), [view]);
	const focused = (0, react.useMemo)(() => focusedRowOf(view, rows), [view, rows]);
	const pane = focused === void 0 ? paneRowOf(view) : focused.row;
	const paneIndex = focused?.index;
	const streamingPane = pane.live && streaming;
	const reasoningLabel = t("btw.reasoning.toggle", { tokens: `~${Math.max(1, Math.ceil((pane.reasoning ?? "").length / 4))}` });
	const draftValue = props.setFollowUpDraft === void 0 ? localDraft : view.followUpDraft ?? "";
	const threadCount = thread?.length ?? 0;
	const emptyMessage = rows.length === 0 && pane.question === "" && state === "idle" ? view.persistence === "none" ? t("btw.thread.none") : t("btw.card.empty") : null;
	(0, react.useLayoutEffect)(() => {
		const element = bodyRef.current;
		if (element === null || !stickToBottomRef.current) return;
		if (element.scrollHeight > element.clientHeight) element.scrollTop = element.scrollHeight;
	}, [pane.answer, pane.reasoning]);
	const onBodyScroll = (event) => {
		const element = event.currentTarget;
		stickToBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 24;
	};
	if (visible !== true) return null;
	const focusedId = pane.id;
	const promoteState = focusedId === "" ? PROMOTE_IDLE : promoteSnapshot.states[focusedId] ?? PROMOTE_IDLE;
	const promotePromising = promoteState.kind === "promoting";
	const promoteError = promoteState.kind === "error" ? describePromoteError(promoteState) : void 0;
	const subagentSession = props.session?.subagent;
	const isSubagentSession = subagentSession !== void 0 && subagentSession !== null && subagentSession !== false;
	const promoteOffered = canPromote({
		promotion: view.promotion === "available" ? "available" : "unavailable",
		isSubagent: isSubagentSession,
		rowCommitted: focused !== void 0 && !pane.live,
		state: promoteState
	}) && props.promote !== void 0;
	const promoteSection = promoteOffered || promoteState.kind === "done";
	const promoteErrorMessage = promoteState.kind === "error" && promoteError !== void 0 && !promoteError.silent ? t(promoteError.key, promoteError.key === "btw.promote.error.generic" ? { hint: promoteState.hostMessage ?? "" } : {}) : void 0;
	const promoteDeliveryKey = view.promotionDelivery === "caller" ? "btw.promote.callerResult" : "btw.promote.parentWakes";
	const keysHint = promoteOffered ? `${t("btw.keys.hint")} · ${t("btw.keys.hintPromote")}` : t("btw.keys.hint");
	const docOf = () => {
		const own = rootRef.current;
		if (own !== null) return own.ownerDocument;
		return typeof document === "undefined" ? void 0 : document;
	};
	const returnComposerFocus = () => {
		const doc = docOf();
		const own = rootRef.current;
		if (doc !== void 0 && restoreComposerFocus(doc, props.sessionId, own)) return;
		const previous = previousFocusRef.current;
		if (previous === null || !previous.isConnected) return;
		try {
			previous.focus({ preventScroll: true });
		} catch {
			try {
				previous.focus();
			} catch {}
		}
	};
	const disarm = () => {
		clearConfirm.disarm();
	};
	const doCopy = async () => {
		if (pane.answer === "") return;
		const copied = await copyText(pane.answer);
		setLiveMessage(t(copied ? "btw.copy.done" : "btw.copy.failed"));
	};
	const doInsert = async () => {
		if (pane.answer === "") return;
		const outcome = await insertIntoDraft(pane.answer, props.inputActions, props.input);
		if (outcome === "inserted") {
			setLiveMessage(t("btw.insert.done"));
			returnComposerFocus();
			return;
		}
		if (outcome === "busy") {
			setLiveMessage(t("btw.insert.busy"));
			return;
		}
		if (outcome === "fallback") {
			setLiveMessage(t("btw.insert.fallback"));
			return;
		}
		setLiveMessage(t("btw.copy.failed"));
	};
	const doClear = () => {
		const total = rows.length;
		if (clearConfirm.press(total) === "cleared") {
			clearConfirm.disarm();
			setLiveMessage("");
			props.clear?.();
			return;
		}
		setLiveMessage("");
	};
	const submitFollowUp = async () => {
		if (active || followPending) return;
		const question = draftValue.trim();
		if (question === "") return;
		const follow = props.follow;
		if (follow === void 0) return;
		setFollowError(void 0);
		setFollowPending(true);
		try {
			await follow(question);
			if (props.setFollowUpDraft === void 0) setLocalDraft("");
			else props.setFollowUpDraft("");
			rootRef.current?.focus({ preventScroll: true });
		} catch (error) {
			setFollowError(followErrorOf(error, t));
		} finally {
			setFollowPending(false);
		}
	};
	const onDraftChange = (value) => {
		if (props.setFollowUpDraft === void 0) setLocalDraft(value);
		else props.setFollowUpDraft(value);
	};
	const onDraftKeyDown = (event) => {
		if (event.key !== "Enter") return;
		const native = event.nativeEvent;
		if (native.isComposing === true || native.keyCode === 229) return;
		if (event.shiftKey || event.repeat) return;
		event.preventDefault();
		submitFollowUp();
	};
	const onKeyDown = (event) => {
		const native = event.nativeEvent;
		const action = resolveKey({
			key: native.key,
			ctrlKey: native.ctrlKey,
			altKey: native.altKey,
			metaKey: native.metaKey,
			shiftKey: native.shiftKey,
			repeat: native.repeat,
			defaultPrevented: native.defaultPrevented,
			isComposing: native.isComposing,
			keyCode: native.keyCode
		}, {
			inEditable: isEditableTarget(native.target),
			streaming: active,
			canPromote: promoteOffered && !promotePromising,
			hasRows: rows.length > 0
		});
		if (action !== "clear") disarm();
		if (action === void 0) return;
		event.preventDefault();
		switch (action) {
			case "cancel":
				props.cancel();
				break;
			case "hide":
				returnComposerFocus();
				props.hide();
				break;
			case "copy":
				doCopy();
				break;
			case "clear":
				doClear();
				break;
			case "promote":
				props.promote?.(pane.id);
				break;
			case "prev":
				props.focusPrev?.();
				break;
			case "next": props.focusNext?.();
		}
	};
	const onFocus = (event) => {
		const related = event.relatedTarget;
		if (related instanceof Node && rootRef.current?.contains(related) === true) return;
		previousFocusRef.current = related instanceof HTMLElement ? related : null;
	};
	const visibleRows = rows.length > 5 ? rows.slice(-5) : rows;
	const firstVisibleIndex = rows.length - visibleRows.length;
	const counterLabel = t("btw.thread.position", {
		i: (paneIndex ?? 0) + 1,
		n: rows.length
	});
	const armedMessage = clearArmed ? t("btw.confirm.clear", { n: rows.length }) : "";
	const liveText = armedMessage !== "" ? armedMessage : promoteErrorMessage ?? liveMessage;
	const liveTone = armedMessage !== "" ? "warn" : promoteErrorMessage !== void 0 ? "error" : void 0;
	const retryOffered = !active && pane.error?.retryable === true && props.retry !== void 0;
	const promoteRetryOffered = promoteState.kind === "error" && promoteState.retryable && promoteError?.hidesButton !== true;
	const toolbarShown = !active || pane.answer !== "";
	const sendDisabled = active || followPending || props.follow === void 0 || draftValue.trim() === "";
	const questionEmpty = pane.question === "" && emptyMessage !== null;
	return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
		ref: rootRef,
		className: "dsh-btw-card",
		role: "region",
		"aria-label": t("btw.card.region"),
		"data-btw-card": "",
		"data-btw-session": props.sessionId,
		"data-btw-state": state,
		"data-btw-promote": promoteState.kind,
		tabIndex: -1,
		onKeyDown,
		onFocus,
		children: [
			/* @__PURE__ */ (0, react_jsx_runtime.jsx)("style", {
				"data-btw-style": "",
				children: CARD_CSS
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
				className: "dsh-btw-header",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh-btw-lead",
						"aria-hidden": "true",
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, { name: "side" })
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh-btw-title",
						children: t("btw.card.title")
					}),
					view.openTurn === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh-btw-chip",
						title: t("btw.card.openTurn"),
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh-btw-chip-text",
							children: t("btw.card.openTurn")
						})
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: "dsh-btw-actions",
						children: [
							active ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(LabeledButton, {
								glyph: "stop",
								variant: "dsh-btw-btn-outline",
								label: t("btw.action.stop"),
								testId: BTW_TEST_IDS.stop,
								onClick: () => {
									disarm();
									props.cancel();
								}
							}) : null,
							expandedSupported ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconButton, {
								glyph: "expand",
								label: t("btw.card.expand"),
								ariaLabel: t("btw.card.expand"),
								ariaExpanded: expandedOpen,
								testId: BTW_TEST_IDS.expand,
								onClick: () => {
									props.expand?.();
								}
							}) : null,
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconButton, {
								glyph: "hide",
								label: t("btw.action.hide"),
								testId: BTW_TEST_IDS.hide,
								shortcut: "Escape",
								onClick: () => {
									disarm();
									returnComposerFocus();
									props.hide();
								}
							})
						]
					})
				]
			}),
			active ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dsh-btw-progress",
				role: "progressbar",
				"aria-label": state === "accepting" ? t("btw.status.accepting") : t("btw.status.streaming")
			}) : null,
			view.banner !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dsh-btw-banner",
				"data-testid": BTW_TEST_IDS.banner,
				"data-btw-substate": view.substate,
				"data-tone": view.banner.tone,
				role: "status",
				"aria-live": "polite",
				children: t(view.banner.messageKey, view.banner.params)
			}) : null,
			rows.length > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-btw-thread",
				"data-testid": BTW_TEST_IDS.thread,
				"data-btw-thread-count": rows.length,
				children: [rows.length > 5 || threadCount > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh-btw-thread-meta",
					children: [rows.length > 5 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh-btw-older",
						"data-testid": BTW_TEST_IDS.older,
						children: t("btw.thread.older", { k: rows.length - 5 })
					}) : null, threadCount > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh-btw-counter",
						"data-testid": BTW_TEST_IDS.counter,
						"aria-label": counterLabel,
						children: t("btw.thread.counter", {
							n: threadCount,
							max: historyMax
						})
					}) : null]
				}) : null, /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "dsh-btw-thread-list",
					children: visibleRows.map((row, offset) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ThreadRow, {
						row,
						index: firstVisibleIndex + offset,
						focused: focused?.index === firstVisibleIndex + offset,
						promoted: promoteSnapshot.states[row.id]?.kind === "done",
						onFocusRow: (index) => {
							disarm();
							props.focusAt?.(index);
						}
					}, row.id === "" ? `live-${offset}` : row.id))
				})]
			}) : null,
			/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dsh-btw-question",
				"data-testid": BTW_TEST_IDS.question,
				"data-btw-empty": questionEmpty ? "" : void 0,
				title: pane.question !== "" ? pane.question : void 0,
				children: pane.question !== "" ? pane.question : emptyMessage
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-btw-body",
				ref: bodyRef,
				onScroll: onBodyScroll,
				children: [
					pane.reasoning !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Reasoning$1, {
						text: pane.reasoning,
						running: streamingPane,
						toggleLabel: reasoningLabel,
						renderFactorySlot: props.renderFactorySlot
					}) : null,
					streamingPane && pane.answer === "" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh-btw-thinking",
						children: t("btw.card.thinking")
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh-btw-answer",
						"data-testid": BTW_TEST_IDS.answer,
						"aria-live": "polite",
						"aria-busy": active,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Answer, {
							text: pane.answer,
							running: streamingPane,
							renderFactorySlot: props.renderFactorySlot
						})
					})
				]
			}),
			pane.degraded !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-btw-callout dsh-btw-degraded",
				"data-testid": BTW_TEST_IDS.degraded,
				role: "status",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, { name: "warning" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: "dsh-btw-callout-text",
					children: pane.degraded === "max-tokens" ? t("btw.degraded.maxTokens") : t("btw.degraded.tool")
				})]
			}) : null,
			pane.error !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-btw-error-row",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh-btw-callout dsh-btw-error",
					"data-testid": BTW_TEST_IDS.error,
					role: "alert",
					"data-code": pane.error.code,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, { name: "warning" }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: "dsh-btw-callout-text",
						children: [describeError(pane.error.code, pane.error.message, t, pane.error.reason), pane.answer !== "" ? ` ${t("btw.error.partialNote")}` : null]
					})]
				}), retryOffered ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(LabeledButton, {
					glyph: "retry",
					variant: "dsh-btw-btn-primary",
					label: t("btw.action.retry"),
					testId: BTW_TEST_IDS.retry,
					onClick: () => {
						disarm();
						props.retry?.();
					}
				}) : null]
			}) : null,
			view.cancelled === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dsh-btw-cancelled",
				children: t("btw.card.cancelled")
			}) : null,
			/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dsh-btw-live",
				"data-testid": BTW_TEST_IDS.live,
				"data-btw-tone": liveText === "" ? void 0 : liveTone,
				"aria-live": "polite",
				children: liveText
			}),
			toolbarShown ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-btw-toolbar",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh-btw-status",
					children: [pane.usage !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Usage, {
						usage: pane.usage,
						t
					}) : null, /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh-btw-keys-hint",
						"data-testid": BTW_TEST_IDS.keysHint,
						children: keysHint
					})]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh-btw-tools",
					role: "group",
					"aria-label": t("btw.card.actions"),
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconButton, {
							glyph: "copy",
							label: t("btw.action.copy"),
							testId: BTW_TEST_IDS.copy,
							shortcut: "c",
							disabled: pane.answer === "",
							onClick: () => {
								disarm();
								doCopy();
							}
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconButton, {
							glyph: "insert",
							label: t("btw.action.insert"),
							testId: BTW_TEST_IDS.insert,
							disabled: pane.answer === "",
							onClick: () => {
								disarm();
								doInsert();
							}
						}),
						promoteOffered ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(LabeledButton, {
							glyph: "branch",
							label: t("btw.action.promote"),
							testId: BTW_TEST_IDS.promote,
							shortcut: "f",
							busy: promotePromising,
							disabled: promotePromising,
							emphasis: pane.degraded === "tool-call-attempt" ? "primary" : void 0,
							onClick: () => {
								disarm();
								props.promote?.(pane.id);
							}
						}) : null,
						promoteRetryOffered ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(LabeledButton, {
							glyph: "retry",
							label: t("btw.action.retry"),
							testId: BTW_TEST_IDS.promoteRetry,
							onClick: () => {
								disarm();
								props.promote?.(pane.id);
							}
						}) : null,
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh-btw-tools-sep",
							"aria-hidden": "true"
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconButton, {
							glyph: "trash",
							label: t("btw.action.clear"),
							testId: BTW_TEST_IDS.clear,
							shortcut: "x",
							tone: "danger",
							onClick: () => {
								doClear();
							}
						})
					]
				})]
			}) : null,
			promoteSection ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dsh-btw-promote",
				"data-testid": BTW_TEST_IDS.promoteNote,
				"data-btw-promote-state": promoteState.kind,
				children: promoteState.kind === "done" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, { name: "check" }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh-btw-promote-text dsh-btw-promote-created",
						children: t("btw.promote.created", { name: promoteState.name })
					}),
					props.openSubagent !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(LabeledButton, {
						glyph: "open",
						variant: "dsh-btw-btn-outline",
						label: t("btw.promote.open"),
						testId: BTW_TEST_IDS.openSubagent,
						onClick: () => {
							props.openSubagent?.(props.sessionId, promoteState.childId);
						}
					}) : null
				] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, {
					name: promotePromising ? "spinner" : "warning",
					className: promotePromising ? "dsh-btw-spin" : void 0
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
					className: "dsh-btw-promote-text",
					children: [
						promotePromising ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh-btw-promote-busy",
							role: "status",
							children: t("btw.promote.promoting")
						}), " "] }) : null,
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh-btw-promote-warning",
							children: t("btw.promote.warning")
						}),
						" ",
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh-btw-promote-delivery",
							children: t(promoteDeliveryKey)
						}),
						props.session?.running === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [" ", /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh-btw-promote-snapshot",
							children: t("btw.promote.snapshot")
						})] }) : null
					]
				})] })
			}) : null,
			followError !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-btw-callout dsh-btw-error",
				"data-testid": "btw-followup-error",
				role: "alert",
				"data-code": followError.code,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, { name: "warning" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: "dsh-btw-callout-text",
					children: followError.message
				})]
			}) : null,
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-btw-compose",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
					className: "dsh-btw-followup",
					"data-testid": BTW_TEST_IDS.followup,
					rows: 1,
					"aria-label": t("btw.followup.label"),
					placeholder: t("btw.followup.placeholder"),
					value: draftValue,
					disabled: active,
					onChange: (event) => {
						onDraftChange(event.currentTarget.value);
					},
					onKeyDown: onDraftKeyDown
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: "dsh-btw-icon dsh-btw-send",
					"data-btw-action": "send",
					title: t("btw.followup.send"),
					disabled: sendDisabled,
					onClick: () => {
						disarm();
						submitFollowUp();
					},
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, { name: "send" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh-btw-sr",
						children: t("btw.followup.send")
					})]
				})]
			})
		]
	});
}
const BtwCard = (0, react.memo)(BtwCardView);

// src/client/BtwExpanded.tsx
const BTW_EXPANDED_TEST_IDS = {
	close: "btw-expanded-close",
	indicator: "btw-indicator"
};
const TAB_ID = "dsh-btw-sidecar";
const TAB_KIND = "dsh-btw";
const LOCALE = "dsh-btw";
const TAB_SLOT = "sidebar.right.pane.tab";
const MARKDOWN_FACTORY = "conversation.chat.reasoning.content";
const WIRING = /* @__PURE__ */ new WeakMap();
function isObjectLike$1(value) {
	return typeof value === "object" && value !== null || typeof value === "function";
}
function isObservableOf(value) {
	if (!isObjectLike$1(value)) return false;
	return typeof value["getSnapshot"] === "function" && typeof value["subscribe"] === "function";
}
function publish(entry) {
	const next = {
		supported: entry.supported,
		open: entry.open
	};
	if (next.supported === entry.snapshot.supported && next.open === entry.snapshot.open) return;
	entry.snapshot = next;
	for (const listener of [...entry.listeners]) try {
		listener();
	} catch {}
}
function createExpandedHub() {
	const wiring = {
		entries: /* @__PURE__ */ new Map(),
		closers: /* @__PURE__ */ new Map(),
		roots: /* @__PURE__ */ new Map(),
		coordinators: /* @__PURE__ */ new Map()
	};
	const observables = /* @__PURE__ */ new Map();
	let driver;
	const entryOf = (sessionId) => {
		const existing = wiring.entries.get(sessionId);
		if (existing !== void 0) return existing;
		const supported = driver !== void 0;
		const created = {
			supported,
			open: false,
			snapshot: {
				supported,
				open: false
			},
			listeners: /* @__PURE__ */ new Set()
		};
		wiring.entries.set(sessionId, created);
		observables.set(sessionId, {
			getSnapshot: () => created.snapshot,
			subscribe: (listener) => {
				created.listeners.add(listener);
				return () => {
					created.listeners.delete(listener);
				};
			}
		});
		return created;
	};
	const hub = {
		state(sessionId) {
			entryOf(sessionId);
			const observable = observables.get(sessionId);
			if (observable === void 0) throw new Error("hub: estado ausente");
			return observable;
		},
		open(sessionId) {
			if (driver === void 0) return false;
			try {
				return driver.open(sessionId);
			} catch {
				return false;
			}
		},
		attach(next) {
			driver = next;
			const supported = next !== void 0;
			for (const entry of wiring.entries.values()) {
				entry.supported = supported;
				publish(entry);
			}
		},
		setOpen(sessionId, open) {
			const entry = entryOf(sessionId);
			if (entry.open === open) return;
			entry.open = open;
			publish(entry);
		}
	};
	WIRING.set(hub, wiring);
	return hub;
}
function wiringOf(hub) {
	return WIRING.get(hub);
}
function disposeCoordinators(wiring) {
	for (const coordinator of wiring.coordinators.values()) try {
		coordinator.dispose();
	} catch {}
	wiring.coordinators.clear();
}
var ExpandedMountError = class extends Error {
	constructor(reason) {
		super(reason);
		this.name = "ExpandedMountError";
	}
};
var MarkdownBoundary = class extends react.Component {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	render() {
		return this.state.failed ? this.props.fallback : this.props.children;
	}
};
function FactoryMarkdown(props) {
	const safe = (0, react.useMemo)(() => sanitizeMarkdown(props.text), [props.text]);
	const plain = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
		className: "dsh-btw-plain",
		children: props.text
	});
	return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(react_jsx_runtime.Fragment, { children: props.renderFactorySlot(MARKDOWN_FACTORY, {
		text: safe,
		running: props.running
	}, { fallback: plain }) });
}
function MarkdownBody(props) {
	const plain = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
		className: "dsh-btw-plain",
		children: props.text
	});
	const factory = props.renderFactorySlot;
	if (factory === void 0) return plain;
	return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MarkdownBoundary, {
		fallback: plain,
		children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(FactoryMarkdown, {
			text: props.text,
			running: props.running,
			renderFactorySlot: factory
		})
	});
}
function Reasoning(props) {
	const [open, setOpen] = (0, react.useState)(false);
	const bodyId = (0, react.useId)();
	return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
		className: "dsh-btw-reasoning",
		"data-testid": BTW_TEST_IDS.reasoning,
		"data-open": open ? "true" : "false",
		children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
			type: "button",
			className: "dsh-btw-reasoning-toggle",
			"data-testid": BTW_TEST_IDS.reasoningToggle,
			"aria-expanded": open,
			"aria-controls": bodyId,
			onClick: () => {
				setOpen((value) => !value);
			},
			children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, {
				name: "chevron",
				className: "dsh-btw-chevron",
				size: 14
			}), props.toggleLabel]
		}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
			className: "dsh-btw-reasoning-body",
			id: bodyId,
			hidden: !open,
			children: open ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MarkdownBody, {
				text: props.text,
				running: props.running,
				renderFactorySlot: props.renderFactorySlot
			}) : null
		})]
	});
}
function usageTextOf(usage, t) {
	const input = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
	const hit = cachePercent(usage.cacheHitRatio);
	const cost = formatUsdAmount(usage.costUsd);
	const params = {
		in: compactTokens(input),
		out: compactTokens(usage.outputTokens)
	};
	let key = "btw.footer.usageBasic";
	if (hit !== void 0 && cost !== void 0) {
		key = "btw.footer.usage";
		params["hit"] = hit;
		params["cost"] = cost;
	} else if (hit !== void 0) {
		key = "btw.footer.usageNoCost";
		params["hit"] = hit;
	} else if (cost !== void 0) {
		key = "btw.footer.usageNoCache";
		params["cost"] = cost;
	}
	const title = `in ${input} (${usage.inputTokens} uncached + ${usage.cacheReadTokens} cache read + ${usage.cacheWriteTokens} cache write) · out ${usage.outputTokens}${hit === void 0 ? "" : ` · cache ${hit}%`}${cost === void 0 ? "" : ` · US$ ${cost}`}`;
	return {
		text: t(key, params),
		title
	};
}
function sessionIdOf(params) {
	if (!isObjectLike$1(params)) return void 0;
	const candidate = params["sessionId"];
	return typeof candidate === "string" && candidate !== "" ? candidate : void 0;
}
function BtwExpandedContent(props) {
	const { hub, sessionId, storeOf, t } = props;
	const store = (0, react.useMemo)(() => storeOf(sessionId), [storeOf, sessionId]);
	const view = (0, react.useSyncExternalStore)(store.view.subscribe, store.view.getSnapshot, store.view.getSnapshot);
	const rootRef = (0, react.useRef)(null);
	const wiring = (0, react.useMemo)(() => wiringOf(hub), [hub]);
	const actions = props.tab.tab.actions;
	(0, react.useEffect)(() => {
		if (wiring === void 0) return;
		wiring.closers.set(sessionId, () => {
			try {
				actions.close();
			} catch {}
		});
		wiring.roots.set(sessionId, rootRef.current);
		hub.setOpen(sessionId, true);
		return () => {
			wiring.closers.delete(sessionId);
			wiring.roots.delete(sessionId);
			hub.setOpen(sessionId, false);
			const coordinator = wiring.coordinators.get(sessionId);
			if (coordinator !== void 0 && !coordinator.ceded) {
				wiring.coordinators.delete(sessionId);
				try {
					coordinator.dispose();
				} catch {}
			}
		};
	}, [
		actions,
		hub,
		sessionId,
		wiring
	]);
	const state = view.state;
	const active = state === "accepting" || state === "streaming";
	const streaming = state === "streaming";
	const reasoningLabel = t("btw.reasoning.toggle", { tokens: `~${Math.max(1, Math.ceil(view.reasoning.length / 4))}` });
	const closeExpanded = () => {
		const closer = wiring?.closers.get(sessionId);
		if (closer !== void 0) {
			closer();
			return;
		}
		try {
			actions.close();
		} catch {}
	};
	const onKeyDown = (event) => {
		if (event.key !== "Escape") return;
		if (event.nativeEvent.isComposing) return;
		event.preventDefault();
		if (active) store.cancel();
		else closeExpanded();
	};
	const usage = view.usage === void 0 ? void 0 : usageTextOf(view.usage, t);
	return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
		ref: rootRef,
		className: "dsh-btw-card dsh-btw-expanded",
		role: "region",
		"aria-label": t("btw.expanded.title"),
		"data-btw-expanded": "",
		"data-btw-session": sessionId,
		"data-btw-surface": "sidebar-float",
		"data-btw-state": state,
		tabIndex: -1,
		onKeyDown,
		children: [
			/* @__PURE__ */ (0, react_jsx_runtime.jsx)("style", {
				"data-btw-style": "",
				children: CARD_CSS
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
				className: "dsh-btw-header",
				children: [view.openTurn === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: "dsh-btw-chip",
					title: t("btw.card.openTurn"),
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh-btw-chip-text",
						children: t("btw.card.openTurn")
					})
				}) : null, /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
					className: "dsh-btw-actions",
					children: [active ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: "dsh-btw-btn dsh-btw-btn-outline",
						"data-testid": BTW_TEST_IDS.stop,
						title: t("btw.action.stop"),
						onClick: () => {
							store.cancel();
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, { name: "stop" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh-btw-btn-label",
							children: t("btw.action.stop")
						})]
					}) : null, /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: "dsh-btw-icon",
						"data-testid": BTW_EXPANDED_TEST_IDS.close,
						title: t("btw.expanded.close"),
						onClick: closeExpanded,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, { name: "collapse" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh-btw-sr",
							children: t("btw.expanded.close")
						})]
					})]
				})]
			}),
			active ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dsh-btw-progress",
				role: "progressbar",
				"aria-label": state === "accepting" ? t("btw.status.accepting") : t("btw.status.streaming")
			}) : null,
			/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dsh-btw-question",
				"data-testid": BTW_TEST_IDS.question,
				children: view.question !== "" ? view.question : state === "idle" ? t("btw.card.empty") : null
			}),
			/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-btw-body",
				children: [
					view.reasoning !== "" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Reasoning, {
						text: view.reasoning,
						running: streaming,
						toggleLabel: reasoningLabel,
						renderFactorySlot: props.renderFactorySlot
					}) : null,
					active && view.text === "" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh-btw-thinking",
						children: t("btw.card.thinking")
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh-btw-answer",
						"data-testid": BTW_TEST_IDS.answer,
						"aria-live": "polite",
						"aria-busy": active,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MarkdownBody, {
							text: view.text,
							running: streaming,
							renderFactorySlot: props.renderFactorySlot
						})
					})
				]
			}),
			view.degraded !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-btw-callout dsh-btw-degraded",
				"data-testid": BTW_TEST_IDS.degraded,
				role: "status",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, { name: "warning" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: "dsh-btw-callout-text",
					children: view.degraded === "max-tokens" ? t("btw.degraded.maxTokens") : t("btw.degraded.tool")
				})]
			}) : null,
			view.error !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-btw-callout dsh-btw-error",
				"data-testid": BTW_TEST_IDS.error,
				role: "alert",
				"data-code": view.error.code,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, { name: "warning" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: "dsh-btw-callout-text",
					children: describeError(view.error.code, view.error.message, t)
				})]
			}) : null,
			usage !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dsh-btw-toolbar",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "dsh-btw-footer",
					"data-testid": BTW_TEST_IDS.usage,
					title: usage.title,
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh-btw-footer-text",
						children: usage.text
					})
				})
			}) : null,
			view.cancelled === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: "dsh-btw-cancelled",
				children: t("btw.card.cancelled")
			}) : null
		]
	});
}
function BtwExpandedBody(props) {
	const tab = props.useTabInfo();
	const sessionId = sessionIdOf(tab.tab.navigation.params);
	if (sessionId === void 0) return null;
	return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(BtwExpandedContent, {
		...props,
		sessionId,
		tab
	});
}
function BtwIndicator(props) {
	const visible = props.useBtw((view) => view.visible);
	const state = props.useBtw((view) => view.state);
	if (visible !== false) return null;
	if (state !== "accepting" && state !== "streaming") return null;
	return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("style", {
		"data-btw-style": "",
		children: INDICATOR_CSS
	}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
		type: "button",
		className: "dsh-btw-indicator",
		"data-btw-indicator": "",
		"data-btw-session": props.sessionId,
		"data-testid": BTW_EXPANDED_TEST_IDS.indicator,
		title: props.t("btw.indicator.reopen"),
		onClick: () => {
			props.reopen();
		},
		children: [props.t("btw.indicator.running"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyph, {
			name: "show",
			size: 14
		})]
	})] });
}
function pendingOf(source, sessionId) {
	try {
		return source.getSnapshot().get(sessionId);
	} catch {
		return;
	}
}
function mountExpanded(scope, stores, hub, t, warn) {
	let warned = false;
	const warnOnce = (reason) => {
		if (warned) return;
		warned = true;
		try {
			warn(`modo expandido desativado: ${reason}`);
		} catch {}
	};
	const undo = [];
	const drain = () => {
		while (undo.length > 0) {
			const dispose = undo.pop();
			if (dispose === void 0) continue;
			try {
				dispose();
			} catch {}
		}
	};
	const internals = wiringOf(hub);
	try {
		if (internals === void 0) throw new ExpandedMountError("hub inválido");
		if (!isObjectLike$1(scope)) throw new ExpandedMountError("escopo inválido");
		const sidebarRight = scope.sidebarRight;
		if (!isObjectLike$1(sidebarRight) || typeof sidebarRight["openContent"] !== "function" || !isObservableOf(sidebarRight["mounted"])) throw new ExpandedMountError("sidebarRight malformado");
		const tabs = scope.sidebarRightTabs;
		if (!isObjectLike$1(tabs) || typeof tabs["register"] !== "function") throw new ExpandedMountError("sidebarRightTabs malformado");
		const uiSession = scope.uiSession;
		const pendingSource = isObjectLike$1(uiSession) ? uiSession["pendingInteractions"] : void 0;
		if (!isObservableOf(pendingSource)) throw new ExpandedMountError("uiSession.pendingInteractions ausente");
		const slots = scope.slots;
		if (!isObjectLike$1(slots) || typeof slots["inject"] !== "function" || typeof slots["register"] !== "function") throw new ExpandedMountError("slots malformado");
		const effect = scope.effect;
		if (typeof effect !== "function") throw new ExpandedMountError("effect ausente");
		const side = sidebarRight;
		const tabsService = tabs;
		const slotService = slots;
		const source = pendingSource;
		const effectFn = effect;
		const track = (label, body) => {
			const disposer = effectFn.call(scope, body, label);
			if (typeof disposer === "function") undo.push(disposer);
		};
		track("dsh-btw: expanded view", () => () => {
			hub.attach(void 0);
			disposeCoordinators(internals);
			internals.closers.clear();
			internals.roots.clear();
		});
		track("dsh-btw: expanded tab type", () => tabsService.register({
			id: TAB_ID,
			kind: TAB_KIND,
			keepMounted: true,
			title: () => t("btw.expanded.title")
		}));
		track("dsh-btw: expanded tab body", () => slotService.inject(TAB_SLOT, () => slotService.register({
			name: TAB_SLOT,
			key: TAB_ID,
			locale: LOCALE,
			inject: () => ({
				storeOf: (sessionId) => stores.of(sessionId),
				hub
			})
		}, BtwExpandedBody)));
		const closeSession = (sessionId) => {
			const closer = internals.closers.get(sessionId);
			if (closer === void 0) return;
			try {
				closer();
			} catch {}
		};
		const ensureCoordinator = (sessionId) => {
			if (internals.coordinators.has(sessionId)) return;
			const coordinator = createFocusCoordinator(source, sessionId, {
				isOpen: () => internals.closers.has(sessionId),
				close: () => {
					closeSession(sessionId);
				},
				reopen: () => {
					driver.open(sessionId);
				},
				restoreFocus: () => {
					const doc = globalThis.document;
					if (doc === void 0) return false;
					return restoreComposerFocus(doc, sessionId, internals.roots.get(sessionId) ?? null);
				}
			});
			internals.coordinators.set(sessionId, coordinator);
		};
		const driver = {
			open(sessionId) {
				if (verdictOf(pendingOf(source, sessionId)) === "yield") return false;
				if (side.mounted.getSnapshot() !== sessionId) return false;
				try {
					side.openContent(TAB_KIND, { sessionId }, {
						key: sessionId,
						destination: "float"
					});
				} catch {
					return false;
				}
				ensureCoordinator(sessionId);
				return true;
			},
			close(sessionId) {
				closeSession(sessionId);
			}
		};
		hub.attach(driver);
	} catch (error) {
		drain();
		try {
			hub.attach(void 0);
		} catch {}
		if (internals !== void 0) disposeCoordinators(internals);
		warnOnce(error instanceof ExpandedMountError ? error.message : "falha ao registrar a superfície");
	}
}

// src/client/ids.ts
const UNAVAILABLE_MESSAGE = "[dsh-btw] crypto.getRandomValues unavailable";
function hasRandomValues(value) {
	if (typeof value !== "object" || value === null) return false;
	return typeof value.getRandomValues === "function";
}
function randomBytes(source) {
	if (!hasRandomValues(source)) throw new Error(UNAVAILABLE_MESSAGE);
	const bytes = /* @__PURE__ */ new Uint8Array(16);
	source.getRandomValues(bytes);
	return bytes;
}
function formatV4(bytes) {
	bytes[6] = (bytes[6] ?? 0) & 15 | 64;
	bytes[8] = (bytes[8] ?? 0) & 63 | 128;
	let hex = "";
	for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function randomId(source = globalThis.crypto) {
	return formatV4(randomBytes(source));
}
function newRequestId(source) {
	return `btw-${randomId(source)}`;
}

// src/client/source.ts
const BTW_LINE = /^\/btw(?:\s|$)/u;
function matchesQuery(query, label) {
	const needle = query.toLowerCase();
	if (needle === "") return true;
	if ("btw".startsWith(needle)) return true;
	return label.toLowerCase().split(/\s+/u).slice(1).some((word) => word.startsWith(needle));
}
function claimFor(deps, sessionId) {
	return {
		name: "btw",
		token: "/btw ",
		hint: deps.t("btw.placeholder"),
		submit: async (args) => {
			const question = args.trim();
			const store = deps.stores.of(sessionId);
			if (question === "") {
				store.reopen();
				return { kind: "success" };
			}
			if (deps.isSubagent(sessionId)) return {
				kind: "error",
				text: deps.t("btw.error.subagent")
			};
			if (question.length > deps.maxQuestionChars) return {
				kind: "error",
				text: deps.t("btw.error.tooLong", { max: deps.maxQuestionChars })
			};
			try {
				await store.ask(question);
				return { kind: "success" };
			} catch (error) {
				return {
					kind: "error",
					text: error instanceof BtwAskError ? error.message : deps.t("btw.error.generic")
				};
			}
		}
	};
}
function createBtwSource(deps) {
	return {
		trigger: "/",
		name: "dsh-btw",
		order: -10,
		showGroupTitle: false,
		async candidates(session, request) {
			if (request.position !== "leading") return [];
			if (deps.isSubagent(session.sessionId)) return [];
			if (request.signal.aborted) return [];
			const label = deps.t("btw.command");
			if (!matchesQuery(request.query, label)) return [];
			return [{
				name: "btw",
				label,
				description: deps.t("btw.command.description"),
				hint: deps.t("btw.placeholder")
			}];
		},
		onPick(pick) {
			return { claim: claimFor(deps, pick.session.sessionId) };
		},
		matchSpace(session, token) {
			if (token !== "/btw") return void 0;
			if (deps.isSubagent(session.sessionId)) return void 0;
			return { claim: claimFor(deps, session.sessionId) };
		},
		async matchClaim(session, token) {
			if (token !== "/btw") return void 0;
			return claimFor(deps, session.sessionId);
		},
		async matchEnter(session, line, _signal, envelope) {
			if (!BTW_LINE.test(line)) return void 0;
			if (envelope.attachments > 0) throw new Error(deps.t("btw.error.attachments"));
			if (deps.isSubagent(session.sessionId)) throw new Error(deps.t("btw.error.subagent"));
			if (line.slice(4).trim().length > deps.maxQuestionChars) throw new Error(deps.t("btw.error.tooLong", { max: deps.maxQuestionChars }));
			return { claim: claimFor(deps, session.sessionId) };
		}
	};
}

// src/client/mount.ts
const SLOT_KEY = "conversation.input.dock";
const SLOT_ID = "dsh-btw";
const SLOT_ORDER = 30;
const INDICATOR_SLOT_KEY = "conversation.composer.dock";
const INDICATOR_ORDER = 100;
const DEFAULT_WAIT_MS = 15e3;
const MAX_QUESTION_CHARS = 8e3;
const DEFAULT_TIMERS = { set(fn, ms) {
	const handle = setTimeout(fn, ms);
	return () => {
		clearTimeout(handle);
	};
} };
function isObjectLike(value) {
	return typeof value === "object" && value !== null || typeof value === "function";
}
function errorNameOf(error) {
	if (error instanceof Error && error.name !== "") return error.name;
	return "Error";
}
function disposeFiber(fiber) {
	try {
		const result = fiber.dispose();
		if (result !== void 0) Promise.resolve(result).catch(() => {});
	} catch {}
}
function btwNamespaceOf(ctx) {
	if (!isObjectLike(ctx)) return void 0;
	let candidate;
	try {
		candidate = ctx.remote?.btw;
	} catch {
		candidate = void 0;
	}
	if (candidate === void 0) try {
		const get = ctx.get;
		candidate = typeof get === "function" ? get.call(ctx, "remote.btw") : void 0;
	} catch {
		candidate = void 0;
	}
	if (!isObjectLike(candidate)) return void 0;
	const api = candidate;
	if (typeof api.start !== "function" || typeof api.watch !== "function" || typeof api.cancel !== "function" || typeof api.clear !== "function") return void 0;
	return candidate;
}
function uiWorkspaceOf(ctx) {
	let candidate;
	try {
		candidate = ctx.uiWorkspace;
	} catch {
		candidate = void 0;
	}
	if (candidate === void 0) try {
		const get = ctx.get;
		candidate = typeof get === "function" ? get.call(ctx, "uiWorkspace") : void 0;
	} catch {
		candidate = void 0;
	}
	if (!isObjectLike(candidate)) return void 0;
	if (typeof candidate.openSession !== "function") return void 0;
	const workspace = candidate;
	return { openSession(target) {
		workspace.openSession(target);
	} };
}
function isUsableList(value) {
	if (!isObjectLike(value)) return false;
	const record = value;
	return typeof record["getSnapshot"] === "function" && typeof record["subscribe"] === "function";
}
function sameIds(left, right) {
	if (left.size !== right.size) return false;
	for (const id of left) if (!right.has(id)) return false;
	return true;
}
function createOnScreenObservable(list) {
	let cached = /* @__PURE__ */ new Set();
	return {
		getSnapshot() {
			const byId = list.getSnapshot().byId;
			const next = /* @__PURE__ */ new Set();
			if (isObjectLike(byId)) for (const [sessionId, row] of Object.entries(byId)) {
				if (!isObjectLike(row)) continue;
				const retainedBy = row["retainedBy"];
				const mainView = isObjectLike(retainedBy) ? retainedBy["mainView"] : void 0;
				if (typeof mainView === "number" && mainView > 0) next.add(sessionId);
			}
			if (!sameIds(cached, next)) cached = next;
			return cached;
		},
		subscribe(listener) {
			return list.subscribe(listener);
		}
	};
}
function baseBroken(probe, name) {
	return probe.services[name] === void 0;
}
const fallbackNewId = () => newRequestId();
async function mountBtw(ctx, contribution, options = {}) {
	const warn = createWarner(options.warn ?? ((line) => {
		console.warn(line);
	}));
	const onState = options.onState;
	const timers = options.timers ?? DEFAULT_TIMERS;
	let disposed = false;
	const emptyDisposer = async () => {};
	const probe = probeClient(ctx);
	const broken = BASE_SERVICES.filter((name) => baseBroken(probe, name));
	if (broken.length > 0) {
		warn(`serviço do DSH ausente ou com forma inesperada: ${broken.join(", ")} — /btw desativado`);
		onState?.("degraded", `serviços-base ausentes: ${broken.join(", ")}`);
		return emptyDisposer;
	}
	const injectLate = ctx.inject;
	if (typeof injectLate !== "function") {
		warn("contexto do cliente sem inject() — /btw desativado");
		onState?.("degraded", "ctx.inject ausente");
		return emptyDisposer;
	}
	let disposeRemote;
	try {
		const remote = probe.services.remote;
		if (remote === void 0) throw new Error("remote ausente");
		disposeRemote = await remote.$mount(contribution);
	} catch (error) {
		warn(`não foi possível montar o Remote: ${errorNameOf(error)}`);
		onState?.("degraded", "falha ao montar o Remote");
		return emptyDisposer;
	}
	let registered = false;
	const cancelWait = timers.set(() => {
		if (registered || disposed) return;
		const late = probeClient(ctx);
		const pending = [...late.missing, ...late.malformed].filter((name) => LATE_SERVICES.some((base) => name === base || name.startsWith(`${base}.`)));
		const detail = pending.length > 0 ? pending.join(", ") : LATE_SERVICES.join(", ");
		warn(`serviços do DSH ainda ausentes: ${detail} — /btw aguardando`);
		onState?.("waiting", detail);
	}, options.waitMs ?? DEFAULT_WAIT_MS);
	const registerUi = (scope) => {
		const undo = [];
		const drain = () => {
			while (undo.length > 0) {
				const dispose = undo.pop();
				if (dispose === void 0) continue;
				try {
					dispose();
				} catch {}
			}
		};
		try {
			const scopeContext = scope;
			const effect = scopeContext.effect;
			if (typeof effect !== "function") throw new Error("effect ausente");
			effect.call(scope, () => () => {
				drain();
			}, "dsh-btw: ui");
			const current = probeClient(scope);
			const brokenLate = [...current.missing, ...current.malformed];
			if (brokenLate.length > 0) throw new Error(`compat: ${brokenLate.join(",")}`);
			if (!isComplete(current)) throw new Error("serviços incompletos");
			const services = current.services;
			undo.push(services.locale.register(NS, dictionaries));
			const t = services.locale.bind(NS);
			if (typeof t !== "function") throw new Error("bind inválido");
			const sessions = services.sessions;
			const list = sessions.list;
			const onScreen = isUsableList(list) ? createOnScreenObservable(list) : void 0;
			const btw = btwNamespaceOf(scope);
			if (btw === void 0) throw new Error("remote.btw ausente");
			const stores = new BtwStores({
				remote: btw,
				newId: options.newId ?? fallbackNewId,
				t,
				...options.ackTimeoutMs === void 0 ? {} : { ackTimeoutMs: options.ackTimeoutMs },
				timers,
				warn: (line) => {
					warn(line);
				},
				...onScreen === void 0 ? {} : { onScreen }
			});
			undo.push(() => {
				stores.disposeAll();
			});
			const promoteRemote = btw.promote;
			const canPromoteRemote = typeof promoteRemote === "function";
			const promoteEntries = /* @__PURE__ */ new Map();
			const uiWorkspace = uiWorkspaceOf(scope);
			const hub = createExpandedHub();
			let expandedFiber;
			try {
				expandedFiber = scopeContext.inject?.call(scope, [
					"sidebarRight",
					"sidebarRightTabs",
					"uiSession"
				], (expandedScope) => {
					mountExpanded(expandedScope, stores, hub, t, warn);
				});
			} catch {
				expandedFiber = void 0;
			}
			if (expandedFiber !== void 0) {
				const fiber = expandedFiber;
				undo.push(() => {
					disposeFiber(fiber);
				}, () => {
					hub.attach(void 0);
				});
			}
			const subagentAddress = sessions.subagentAddress;
			const isSubagent = (id) => {
				if (typeof subagentAddress !== "function") return false;
				try {
					return subagentAddress.call(sessions, id) !== void 0;
				} catch {
					return false;
				}
			};
			undo.push(services.inputTriggers.registerSource(createBtwSource({
				stores,
				t,
				isSubagent,
				maxQuestionChars: MAX_QUESTION_CHARS
			})));
			const faces = /* @__PURE__ */ new Map();
			const promoteEntryOf = (sessionId) => {
				const cached = promoteEntries.get(sessionId);
				if (cached !== void 0) return cached;
				const store = stores.of(sessionId);
				const call = promoteRemote;
				const controller = createPromoteController({
					call: (exchangeId) => call.call(btw, sessionId, exchangeId),
					refreshStatus: () => store.hydrate()
				});
				const entry = {
					controller,
					observable: {
						getSnapshot: () => controller.snapshot(),
						subscribe: (listener) => controller.subscribe(listener)
					}
				};
				promoteEntries.set(sessionId, entry);
				return entry;
			};
			const faceOf = (sessionId) => {
				const cached = faces.get(sessionId);
				if (cached !== void 0) return cached;
				const store = stores.of(sessionId);
				const promoteEntry = canPromoteRemote ? promoteEntryOf(sessionId) : void 0;
				const face = {
					hooks: {
						btw: store.view,
						expanded: hub.state(sessionId),
						...promoteEntry === void 0 ? {} : { promote: promoteEntry.observable }
					},
					cancel: () => {
						store.cancel();
					},
					hide: () => {
						store.hide();
					},
					retry: () => {
						store.retry();
					},
					reopen: () => {
						store.reopen();
					},
					expand: () => {
						hub.open(sessionId);
					},
					follow: (question) => store.ask(question),
					clear: () => {
						store.clear();
					},
					focusAt: (index) => {
						store.focusAt(index);
					},
					focusPrev: () => {
						store.focusPrev();
					},
					focusNext: () => {
						store.focusNext();
					},
					hydrate: () => store.hydrate(),
					discard: () => {
						store.discard();
					},
					setFollowUpDraft: (text) => {
						store.setFollowUpDraft(text);
					},
					...promoteEntry === void 0 ? {} : { promote: (exchangeId) => {
						promoteEntry.controller.promote(exchangeId);
					} },
					...uiWorkspace === void 0 ? {} : { openSubagent: (parentSessionId, childId) => {
						try {
							uiWorkspace.openSession(continuableAddress(parentSessionId, childId));
						} catch {}
					} }
				};
				faces.set(sessionId, face);
				return face;
			};
			if (isUsableList(list)) {
				const readyList = list;
				const sync = () => {
					const snapshot = readyList.getSnapshot();
					if (snapshot.phase !== "ready") return;
					const removed = stores.sweep(new Set(snapshot.ids));
					for (const sessionId of removed) {
						faces.delete(sessionId);
						promoteEntries.delete(sessionId);
					}
				};
				undo.push(readyList.subscribe(sync));
				sync();
			}
			undo.push(services.slots.inject(SLOT_KEY, () => services.slots.register({
				name: SLOT_KEY,
				id: SLOT_ID,
				order: SLOT_ORDER,
				locale: NS,
				inject: (sessionId) => faceOf(sessionId)
			}, BtwCard)));
			try {
				undo.push(services.slots.inject(INDICATOR_SLOT_KEY, () => services.slots.register({
					name: INDICATOR_SLOT_KEY,
					id: SLOT_ID,
					order: INDICATOR_ORDER,
					locale: NS,
					inject: (sessionId) => faceOf(sessionId)
				}, BtwIndicator)));
			} catch {}
			onState?.("ok", "montado");
		} catch (error) {
			drain();
			warn(`não foi possível montar a UI: ${errorNameOf(error)}`);
			onState?.("degraded", "falha ao montar a UI");
		}
	};
	let ui;
	try {
		ui = injectLate.call(ctx, [
			"remote.btw",
			...LATE_SERVICES,
			"slots",
			"locale"
		], (scope) => {
			registered = true;
			cancelWait();
			registerUi(scope);
		});
	} catch (error) {
		warn(`não foi possível registrar a UI: ${errorNameOf(error)}`);
		onState?.("degraded", "falha no inject tardio");
		const mounted = disposeRemote;
		disposeRemote = void 0;
		if (mounted !== void 0) try {
			await mounted();
		} catch {}
		return emptyDisposer;
	}
	try {
		await ui;
	} catch {}
	return async () => {
		if (disposed) return;
		disposed = true;
		try {
			await ui.dispose();
		} catch {}
		try {
			cancelWait();
		} catch {}
		const mounted = disposeRemote;
		disposeRemote = void 0;
		if (mounted !== void 0) try {
			await mounted();
		} catch {}
	};
}

// src/client/index.ts
const inject = [
	"remote",
	"slots",
	"locale"
];
async function apply(ctx) {
	return await mountBtw(ctx, TYPERT_REMOTE);
}

exports.apply = apply;
exports.inject = inject;
return module.exports; } });