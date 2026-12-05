window.__ModuleLoader__.load({ id: "dsh-btw-sidecar", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
let zod = require("zod");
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
	]).readonly().optional()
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
		"retryable": zod.z.boolean().readonly()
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
				"line": 269,
				"column": 3
			}
		},
		"btw/clear": {
			service: "btw",
			description: "Descarta o fio da sessão e aborta as trocas em voo.",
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
				"line": 281,
				"column": 3
			}
		},
		"btw/list": {
			service: "btw",
			description: "Trocas guardadas da sessão (fio da F3-01).",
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
				"line": 275,
				"column": 3
			}
		},
		"btw/promote": {
			service: "btw",
			description: "Promoção `f`: cria o subagente fork (F3-04; `btw/disabled` sem porta).",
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
				"line": 293,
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
				"line": 257,
				"column": 3
			}
		},
		"btw/status": {
			service: "btw",
			description: "Estado observável do serviço (enabled/compat/busy/persistence/promotion).",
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
				"line": 287,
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
							"retryable": { "type": "boolean" }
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
				"line": 263,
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
function isObjectLike$1(value) {
	return typeof value === "object" && value !== null || typeof value === "function";
}
function isFunction(value) {
	return typeof value === "function";
}
function readService(ctx, name) {
	if (!isObjectLike$1(ctx)) return void 0;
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
	if (!isObjectLike$1(value)) return {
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
			if (!(isObjectLike$1(list) && isFunction(list["getSnapshot"]) && isFunction(list["subscribe"]))) warnings.push("sessions.list");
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

// src/client/BtwCard.tsx
function BtwCard(props) {
	const view = props.useBtw((current) => current);
	if (view.visible !== true) return null;
	return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
		"data-btw-card": "",
		"data-btw-session": props.sessionId,
		"data-btw-state": view.state,
		role: "region",
		"aria-live": "polite",
		children: view.text
	});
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

// src/client/locales.ts
const NS = "dsh-btw";
const en = {
	"btw.placeholder": "Side question — doesn't interrupt the agent",
	"btw.status.accepting": "Sending…",
	"btw.status.streaming": "Answering…",
	"btw.status.retrying": "Retrying ({n}/{max})…",
	"btw.status.waiting": "Waiting for capacity (concurrency limit)…",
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
	"btw.error.quota": "Insufficient balance or quota at the provider (402).",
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
	"btw.thread.counter": "{n}/{max}",
	"btw.thread.older": "{k} earlier exchanges",
	"btw.command": "Side question",
	"btw.command.description": "Ask about this conversation without interrupting the agent or writing to the session",
	"btw.card.title": "Side question",
	"btw.card.region": "Side question answer",
	"btw.card.empty": "No side question yet. Type /btw followed by your question.",
	"btw.card.openTurn": "Asked while the agent was working",
	"btw.card.cancelled": "Interrupted",
	"btw.card.thinking": "Thinking…",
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
	"btw.error.quota": "Saldo ou cota insuficiente no provedor (402).",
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
	"btw.thread.counter": "{n}/{max}",
	"btw.thread.older": "{k} trocas anteriores",
	"btw.command": "Pergunta lateral",
	"btw.command.description": "Pergunte sobre esta conversa sem interromper o agente nem escrever na sessão",
	"btw.card.title": "Pergunta lateral",
	"btw.card.region": "Resposta da pergunta lateral",
	"btw.card.empty": "Nenhuma pergunta lateral ainda. Digite /btw seguido da sua pergunta.",
	"btw.card.openTurn": "Perguntado enquanto o agente trabalhava",
	"btw.card.cancelled": "Interrompida",
	"btw.card.thinking": "Pensando…",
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
	"btw.error.quota": "提供方余额或配额不足（402）。",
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
	"btw.thread.counter": "{n}/{max}",
	"btw.thread.older": "{k} 条更早的交流",
	"btw.command": "侧问",
	"btw.command.description": "针对当前对话提问，不打断智能体，也不写入会话",
	"btw.card.title": "侧问",
	"btw.card.region": "侧问回答",
	"btw.card.empty": "还没有侧问。输入 /btw 后跟上你的问题。",
	"btw.card.openTurn": "在智能体工作时提问",
	"btw.card.cancelled": "已中断",
	"btw.card.thinking": "思考中…",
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
function describeError(code, hostMessage, t) {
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
function reduceChunk(view, chunk) {
	if (!isRecord(chunk)) return view;
	switch (chunk["kind"]) {
		case "accepted": {
			const exchangeId = chunk["exchangeId"];
			if (typeof exchangeId !== "string") return view;
			const openTurn = chunk["openTurn"];
			const route = chunk["route"];
			return {
				...view,
				state: "streaming",
				exchangeId,
				...typeof openTurn === "boolean" ? { openTurn } : {},
				...isRoute(route) ? { route } : {}
			};
		}
		case "reasoning-delta": {
			const text = chunk["text"];
			return typeof text === "string" ? {
				...view,
				reasoning: view.reasoning + text
			} : view;
		}
		case "text-delta": {
			const text = chunk["text"];
			return typeof text === "string" ? {
				...view,
				text: view.text + text
			} : view;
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
				...view,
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
			return {
				...view,
				state: "error",
				error: {
					code,
					message,
					...retryable ? { retryable } : {}
				}
			};
		}
		default: return view;
	}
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
	pending;
	controller;
	handle;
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
		const seq = ++this.seq;
		const controller = new AbortController();
		this.controller = controller;
		this.setView({
			...INITIAL_VIEW,
			state: "accepting",
			visible: true,
			question: text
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
				this.setView({
					...this.current,
					state: "streaming",
					exchangeId: result.value.exchangeId,
					openTurn: result.value.openTurn,
					...isRoute(result.value.route) ? { route: result.value.route } : {}
				});
				settle();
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
		if (state === "accepting") {
			const pending = this.pending;
			if (pending === void 0) return;
			this.seq += 1;
			this.pending = void 0;
			pending.settle(new BtwAskError("btw/aborted", this.deps.t("btw.error.aborted")));
			this.abortLive();
			this.setView(pending.previous);
			return;
		}
		if (state !== "streaming" && state !== "degraded") return;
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
	reopen() {
		if (this.disposed) return;
		this.setView({
			...this.current,
			visible: true
		});
	}
	hide() {
		if (this.disposed) return;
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
		this.setView(INITIAL_VIEW);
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
	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		this.seq += 1;
		const pending = this.pending;
		this.pending = void 0;
		this.abortLive();
		pending?.settle(new BtwAskError("btw/aborted", this.deps.t("btw.error.aborted")));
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
				this.setView(reduceChunk(this.current, chunk));
				if (isTerminalChunk(chunk)) return;
			}
			if (this.seq !== seq) return;
			this.setView(this.errorView("btw/internal", this.deps.t("btw.error.interrupted")));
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
	errorView(code, message, error) {
		return {
			...this.current,
			state: "error",
			error: {
				code,
				message,
				...retryableOf(error) ? { retryable: true } : {}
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
	constructor(deps) {
		this.deps = deps;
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
		const stores = [...this.stores.values()];
		this.stores.clear();
		this.live = /* @__PURE__ */ new Set();
		for (const store of stores) store.dispose();
	}
};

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
function isUsableList(value) {
	if (!isObjectLike(value)) return false;
	const record = value;
	return typeof record["getSnapshot"] === "function" && typeof record["subscribe"] === "function";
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
			const effect = scope.effect;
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
				}
			});
			undo.push(() => {
				stores.disposeAll();
			});
			const sessions = services.sessions;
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
			const faceOf = (sessionId) => {
				const cached = faces.get(sessionId);
				if (cached !== void 0) return cached;
				const store = stores.of(sessionId);
				const face = {
					hooks: { btw: store.view },
					cancel: () => {
						store.cancel();
					},
					hide: () => {
						store.hide();
					}
				};
				faces.set(sessionId, face);
				return face;
			};
			const list = sessions.list;
			if (isUsableList(list)) {
				const readyList = list;
				const sync = () => {
					const snapshot = readyList.getSnapshot();
					if (snapshot.phase !== "ready") return;
					const removed = stores.sweep(new Set(snapshot.ids));
					for (const sessionId of removed) faces.delete(sessionId);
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