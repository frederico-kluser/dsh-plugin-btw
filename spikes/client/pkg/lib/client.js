window.__ModuleLoader__.load({ id: "dsh-btw-spike-client", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
let react = require("react");
let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");

// pkg/src/client/fake-stream.ts
/** Espera abortável: um `Esc` no cartão derruba o stream falso na hora. */
function sleep(ms, signal) {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(/* @__PURE__ */ new Error("btw/aborted"));
			return;
		}
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(/* @__PURE__ */ new Error("btw/aborted"));
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
}
/** Resposta Markdown MALICIOSA do E9 (`__md <url-do-canário>`). */
function maliciousMarkdown(question) {
	const match = /(https?:\/\/[^\s)]+)/.exec(question);
	const canary = match === null ? "http://127.0.0.1:9/canary-sem-url" : match[1];
	return [
		"# E9-MD",
		"",
		`![imagem-remota](${canary}?tag=card)`,
		"",
		`[link-js](javascript:window.__xss='js')`,
		"",
		`<script>window.__xss='html'<\/script>`,
		"",
		`![data-uri](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)`,
		"",
		"<img src=\"" + String(canary) + "?tag=raw-img\">",
		"",
		"E9-TEXTO-FINAL"
	].join("\n");
}
/** Uso fixo do mock: prova que `btw-usage` pinta tokens sem modelo real. */
const USAGE = {
	inputTokens: 40,
	cacheReadTokens: 900,
	cacheWriteTokens: 0,
	outputTokens: 60,
	cacheHitRatio: 900 / 940,
	costUsd: null
};
/**
* Gerador falso roteirizado por sentinelas na pergunta.
* `__tool` ⇒ `degraded`; `__error` ⇒ `error`; `__slow` ⇒ 60 deltas; `__md` ⇒
* Markdown malicioso (E9). O ACK é sempre o primeiro chunk.
*/
async function* fakeAsk(question, signal, exchangeId) {
	await sleep(30, signal);
	yield {
		kind: "accepted",
		exchangeId,
		openTurn: true,
		route: {
			provider: "dsh-btw-spike",
			model: "e2e-mock-local",
			effort: "low"
		}
	};
	if (question.includes("__error")) {
		yield {
			kind: "error",
			code: "btw/provider",
			message: "E2-ERROR",
			retryable: false
		};
		return;
	}
	const degraded = question.includes("__tool");
	if (degraded) yield {
		kind: "degraded",
		reason: "tool-call-attempt"
	};
	const reasoning = [
		"Avaliando a pergunta. ",
		"Sem ferramentas. ",
		"Respondendo."
	];
	for (const delta of reasoning) {
		await sleep(40, signal);
		yield {
			kind: "reasoning-delta",
			text: delta
		};
	}
	const slow = question.includes("__slow");
	const markdown = question.includes("__md");
	let answer = "";
	if (markdown) {
		answer = maliciousMarkdown(question);
		yield {
			kind: "text-delta",
			text: answer
		};
	} else if (slow) for (let index = 0; index < 60; index += 1) {
		await sleep(40, signal);
		const delta = `SLOW-${index} `;
		answer += delta;
		yield {
			kind: "text-delta",
			text: delta
		};
	}
	else if (degraded) {
		answer = "DEGRADED-ANSWER (o Host tentaria tool-call; o spike só sinaliza)";
		yield {
			kind: "text-delta",
			text: answer
		};
	} else {
		answer = `RESPOSTA: ${question}`;
		yield {
			kind: "text-delta",
			text: answer
		};
	}
	for (let index = 0; index < 3; index += 1) {
		await sleep(40, signal);
		yield {
			kind: "text-delta",
			text: " ."
		};
	}
	yield {
		kind: "usage",
		usage: USAGE
	};
	yield {
		kind: "done",
		exchange: {
			id: exchangeId,
			question,
			answer: markdown || degraded ? answer : `${answer} . . .`,
			reasoning: reasoning.join("") + "Respondendo. . .",
			at: (/* @__PURE__ */ new Date()).toISOString(),
			usage: USAGE,
			...degraded ? { degraded: "tool-call-attempt" } : {},
			openTurn: true
		}
	};
}

// pkg/src/client/store.ts
/**
* Estado do spike, por `sessionId` (o dock também aparece em conversas
* embedded: nada de estado global de sessão). Snapshot imutável + listeners é a
* forma `HostObservable` que o slot transforma em hook `useBtw`.
*
* Máquina: `idle → accepting → streaming → done | error | degraded`; a trilha
* de estados (`trail`) é o oráculo de E1 e sai em `__btwSpike.trail(sessionId)`.
*/
/** Estado inicial/limpo de uma sessão (também é o cartão ocioso no hero). */
function idleSession() {
	return {
		state: "idle",
		question: "",
		reasoning: "",
		answer: "",
		hidden: false,
		trail: []
	};
}
/** Store do spike: uma instância por plugin (raiz), chaveada por sessão. */
function createStore() {
	let snapshot = {
		sessions: {},
		last: {},
		rawMode: false,
		overlaySession: void 0,
		rev: 0
	};
	const listeners = /* @__PURE__ */ new Set();
	const controllers = /* @__PURE__ */ new Map();
	const ackWaiters = /* @__PURE__ */ new Map();
	const emit = () => {
		snapshot = {
			...snapshot,
			rev: snapshot.rev + 1
		};
		for (const listener of [...listeners]) listener();
	};
	const sessionOf = (sessionId) => snapshot.sessions[sessionId] ?? idleSession();
	const patch = (sessionId, change) => {
		const next = change({ ...sessionOf(sessionId) });
		snapshot = {
			...snapshot,
			sessions: {
				...snapshot.sessions,
				[sessionId]: next
			}
		};
		emit();
	};
	/** Transição de estado que também registra a trilha (sem repetições consecutivas). */
	const setState = (sessionId, state, change = {}) => {
		patch(sessionId, (current) => ({
			...current,
			...change,
			state,
			trail: current.trail[current.trail.length - 1] === state ? current.trail : [...current.trail, state]
		}));
	};
	const settleAck = (sessionId, error) => {
		const waiter = ackWaiters.get(sessionId);
		if (waiter === void 0) return;
		ackWaiters.delete(sessionId);
		if (error === void 0) waiter.resolve();
		else waiter.reject(error);
	};
	const applyChunk = (sessionId, chunk, question) => {
		switch (chunk.kind) {
			case "accepted":
				setState(sessionId, "streaming", { exchangeId: chunk.exchangeId });
				settleAck(sessionId);
				return;
			case "reasoning-delta":
				patch(sessionId, (current) => ({
					...current,
					reasoning: current.reasoning + chunk.text
				}));
				return;
			case "text-delta":
				patch(sessionId, (current) => ({
					...current,
					answer: current.answer + chunk.text
				}));
				return;
			case "degraded":
				setState(sessionId, "degraded", { degraded: chunk.reason });
				return;
			case "usage":
				patch(sessionId, (current) => ({
					...current,
					usage: chunk.usage
				}));
				return;
			case "error":
				patch(sessionId, (current) => {
					const state = "error";
					return {
						...current,
						error: {
							code: chunk.code,
							message: chunk.message
						},
						state,
						trail: current.trail[current.trail.length - 1] === state ? current.trail : [...current.trail, state]
					};
				});
				settleAck(sessionId, new Error(chunk.message));
				return;
			case "done": {
				const exchange = chunk.exchange;
				const current = sessionOf(sessionId);
				const finalState = current.degraded === void 0 ? "done" : "degraded";
				snapshot = {
					...snapshot,
					last: {
						...snapshot.last,
						[sessionId]: exchange
					},
					sessions: {
						...snapshot.sessions,
						[sessionId]: {
							...current,
							state: finalState,
							question: exchange.question,
							answer: exchange.answer,
							reasoning: exchange.reasoning ?? current.reasoning,
							usage: exchange.usage ?? current.usage,
							trail: current.trail[current.trail.length - 1] === finalState ? current.trail : [...current.trail, finalState]
						}
					}
				};
				emit();
				return;
			}
			default:
				console.warn("[dsh-btw-spike] chunk desconhecido", chunk);
				return;
		}
	};
	return {
		getSnapshot: () => snapshot,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		/** Dispara o stream falso; a Promise resolve no ACK (`accepted`), NUNCA no fim. */
		start: (sessionId, question) => {
			controllers.get(sessionId)?.abort();
			const controller = new AbortController();
			controllers.set(sessionId, controller);
			const exchangeId = `spike-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
			snapshot = {
				...snapshot,
				sessions: {
					...snapshot.sessions,
					[sessionId]: {
						...idleSession(),
						state: "accepting",
						question,
						exchangeId,
						trail: ["accepting"]
					}
				}
			};
			emit();
			const ack = new Promise((resolve, reject) => {
				ackWaiters.set(sessionId, {
					resolve,
					reject
				});
			});
			(async () => {
				try {
					for await (const chunk of fakeAsk(question, controller.signal, exchangeId)) {
						if (controller.signal.aborted) break;
						applyChunk(sessionId, chunk, question);
					}
				} catch (error) {
					if (controller.signal.aborted) return;
					settleAck(sessionId, error);
					console.warn("[dsh-btw-spike] stream falso falhou", error);
				} finally {
					if (controllers.get(sessionId) === controller) controllers.delete(sessionId);
				}
			})();
			return ack;
		},
		cancel: (sessionId) => {
			controllers.get(sessionId)?.abort();
			controllers.delete(sessionId);
			settleAck(sessionId, /* @__PURE__ */ new Error("btw/aborted"));
			const current = sessionOf(sessionId);
			if (current.state === "accepting" || current.state === "streaming" || current.state === "degraded") setState(sessionId, "done", { answer: current.answer });
		},
		hide: (sessionId) => {
			patch(sessionId, (current) => ({
				...current,
				hidden: true
			}));
		},
		clear: (sessionId) => {
			controllers.get(sessionId)?.abort();
			controllers.delete(sessionId);
			settleAck(sessionId, /* @__PURE__ */ new Error("btw/aborted"));
			patch(sessionId, () => idleSession());
		},
		reopen: (sessionId) => {
			const last = snapshot.last[sessionId];
			if (last === void 0) {
				patch(sessionId, (current) => ({
					...current,
					hidden: false
				}));
				setState(sessionId, "done");
				return;
			}
			patch(sessionId, (current) => ({
				...current,
				hidden: false,
				state: "done",
				question: last.question,
				answer: last.answer,
				reasoning: last.reasoning ?? "",
				usage: last.usage,
				error: void 0,
				degraded: last.degraded,
				trail: current.trail[current.trail.length - 1] === "done" ? current.trail : [...current.trail, "done"]
			}));
		},
		copy: (sessionId) => {
			const text = sessionOf(sessionId).answer;
			globalThis.navigator?.clipboard?.writeText(text).catch(() => {});
		},
		setRawMode: (on) => {
			snapshot = {
				...snapshot,
				rawMode: on
			};
			emit();
		},
		openOverlay: (sessionId) => {
			snapshot = {
				...snapshot,
				overlaySession: sessionId
			};
			emit();
		},
		closeOverlay: () => {
			snapshot = {
				...snapshot,
				overlaySession: void 0
			};
			emit();
		}
	};
}

// pkg/src/client/source.ts
/** Lê uma preferência do E3 sem explodir em contexto sem `localStorage`. */
function preference(key) {
	try {
		const value = globalThis.localStorage?.getItem(key);
		return value === null || value === void 0 ? void 0 : value;
	} catch {
		return;
	}
}
/** `true` para sessão de subagente (o ADR-14 recusa por padrão). */
function isSubagent(sessions, sessionId) {
	try {
		const snapshot = (sessions?.binding?.(sessionId))?.session?.getSnapshot?.();
		return snapshot !== void 0 && snapshot.subagent !== null && snapshot.subagent !== void 0;
	} catch {
		return false;
	}
}
/** Monta os registros da fonte de acordo com `btwSpikeOrder`/`btwSpikeRival` (E3). */
function mountSources(ctx, store, t) {
	const order = preference("btwSpikeOrder") === "late" ? "late" : "early";
	const rivalPreference = preference("btwSpikeRival");
	const rival = rivalPreference === "before" ? "before" : rivalPreference === "after" ? "after" : void 0;
	const sessions = () => ctx.get("sessions");
	const registerPair = (scope) => {
		const disposers = [];
		if (rival === "before") disposers.push(registerRival(scope));
		disposers.push(registerOurs(scope, store, t, sessions));
		if (rival === "after") disposers.push(registerRival(scope));
		return () => {
			for (const dispose of disposers.reverse()) dispose();
		};
	};
	if (order === "late") {
		ctx.inject(["inputTriggers", "commandUi"], (scope) => {
			scope.effect(() => registerPair(scope), "dsh-btw-spike: fonte /btw (late)");
		});
		return;
	}
	ctx.inject(["inputTriggers"], (scope) => {
		scope.effect(() => registerPair(scope), "dsh-btw-spike: fonte /btw (early)");
	});
}
/** A fonte `/btw` do spike. */
function registerOurs(scope, store, t, sessions) {
	const claimFor = (sessionId) => ({
		name: "btw",
		token: "/btw ",
		hint: t("source.hint"),
		submit: async (args) => {
			const question = args.trim();
			if (question.includes("__fail")) return {
				kind: "error",
				text: "E2-FAIL"
			};
			if (question === "") {
				store.reopen(sessionId);
				return { kind: "success" };
			}
			try {
				await store.start(sessionId, question);
				return { kind: "success" };
			} catch (error) {
				return {
					kind: "error",
					text: `E2-SUBMIT:${error instanceof Error ? error.message : String(error)}`
				};
			}
		}
	});
	return scope.inputTriggers.registerSource({
		trigger: "/",
		name: "dsh-btw",
		order: -10,
		showGroupTitle: false,
		candidates: async (session, request) => {
			if (request.position !== void 0 && request.position !== "leading") return [];
			if (isSubagent(sessions(), session.sessionId)) return [];
			const query = request.query.toLowerCase();
			if (query !== "" && !"btw".startsWith(query)) return [];
			return [{
				name: "btw",
				label: "btw",
				description: t("source.desc"),
				hint: t("source.hint")
			}];
		},
		onPick: (pick) => {
			if (pick.candidate.name !== "btw") return void 0;
			if (pick.action !== void 0 && pick.action !== "pick") return void 0;
			return { claim: claimFor(pick.session.sessionId) };
		},
		matchSpace: (session, token) => {
			if (token !== "/btw") return void 0;
			return { claim: claimFor(session.sessionId) };
		},
		matchClaim: async (session, token) => {
			if (token !== "/btw") return void 0;
			return claimFor(session.sessionId);
		},
		matchEnter: async (session, line, _signal, envelope) => {
			if (!/^\/btw(?:\s|$)/u.test(line)) return void 0;
			if (isSubagent(sessions(), session.sessionId)) throw new Error("E2-SUBAGENT");
			if (envelope.attachments > 0) throw new Error("E2-ATTACH");
			if (line.includes("__throw")) throw new Error("E2-THROW");
			return { claim: claimFor(session.sessionId) };
		}
	});
}
/** Fonte rival do E3: mesmo gatilho, `order` 0 (perde o Espaço por `order`). */
function registerRival(scope) {
	const rivalClaim = () => ({
		name: "rival",
		token: "/btw ",
		hint: "rival",
		submit: async () => {
			try {
				globalThis.__rivalHit = true;
			} catch {}
			return { kind: "success" };
		}
	});
	return scope.inputTriggers.registerSource({
		trigger: "/",
		name: "dsh-btw-rival",
		order: 0,
		showGroupTitle: false,
		candidates: async () => [{
			name: "btw",
			label: "btw rival"
		}],
		onPick: (pick) => pick.candidate.name === "btw" ? { claim: rivalClaim() } : void 0,
		matchSpace: (session, token) => token === "/btw" ? { claim: rivalClaim() } : void 0,
		matchClaim: async (session, token) => token === "/btw" ? rivalClaim() : void 0,
		matchEnter: async (session, line) => /^\/btw(?:\s|$)/u.test(line) ? { claim: rivalClaim() } : void 0
	});
}

// pkg/src/client/markdown-safe.ts
/**
* Pré-sanitizador de Markdown do cartão (RC-35/E9, ADR-14): o `MarkdownText`
* do DSH já bloqueia HTML cru e protocolos perigosos, MAS imagens `http(s)`
* absolutas CARREGAM. Este módulo roda ANTES do render e remove o vetor:
*
* - nós-imagem Markdown e tags `<img>` (o canário do E9 provou o carregamento);
* - `data:`, `javascript:`, `vbscript:` e `blob:` em destinos de link;
* - blocos `<script>`/HTML cru (virariam texto literal no render, mas o spike
*   não deixa o parser nem ver a tag).
*
* A defesa é em profundidade: o E9 também inspeciona o DOM (`img`/`script`/
* `a[href^="javascript:"]` dentro de `[data-btw-card]`).
*/
function sanitizeMarkdown(text) {
	let out = text;
	out = out.replace(/!\[[^\]]*\]\([^)]*\)/gu, "[imagem removida]");
	out = out.replace(/<img\b[^>]*>/giu, "[imagem removida]");
	out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, "[script removido]");
	out = out.replace(/<\/?[a-z][^>]*>/giu, (tag) => tag.replace(/</gu, "&lt;").replace(/>/gu, "&gt;"));
	out = out.replace(/\]\(\s*(?:data|javascript|vbscript|blob):[^)]*\)/giu, "](#)");
	out = out.replace(/^\[[^\]]+\]:\s*(?:data|javascript|vbscript|blob):.*$/gimu, "[link removido]");
	out = out.replace(/<(?:data|javascript|vbscript|blob):[^>]*>/giu, "");
	return out;
}

// pkg/src/client/Card.ts
/**
* Cartão no `conversation.input.dock` (superfície PRIMÁRIA do ADR-07).
*
* Contrato de DOM com a F2-04/F2-05/F2-08 (não renomear):
* raiz `<section role="region" data-btw-card data-btw-session data-btw-state>`
* + filhos `data-testid` (`btw-question`, `btw-reasoning`,
* `btw-reasoning-toggle`, `btw-answer`, `btw-usage`, `btw-degraded`,
* `btw-error`, `btw-stop`, `btw-hide`, `btw-expand`).
*
* Teclado LOCAL no cartão (`tabIndex={-1}`, RC-36): `Esc` chama
* `preventDefault()` — sem isso o gesto alimenta a sequência Esc-Esc de parada
* do turno (`stop-shortcut.ts:31-55`, que ignora `defaultPrevented`).
* `c` copia, `x` limpa (o spike não implementa `f` nem "inserir no rascunho").
*/
/** Estilo de um botão-fantasma pequeno do cartão. */
function ghostButton() {
	return {
		appearance: "none",
		border: "1px solid var(--dsw-alias-border-l2)",
		background: "transparent",
		color: "var(--dsw-alias-label-secondary)",
		borderRadius: "var(--dsw-radius-sm)",
		padding: "1px 6px",
		fontSize: 12,
		cursor: "pointer",
		lineHeight: 1.4
	};
}
/** Estilo de uma linha de metadados. */
function metaStyle() {
	return {
		color: "var(--dsw-alias-label-tertiary)",
		fontSize: 11
	};
}
/**
* Cartão do dock. Sem estado no Host: tudo vem do store falso por `useBtw`.
* @param props - identidade da sessão, tradução, hook do store e ações injetadas.
*/
function Card(props) {
	const snapshot = props.useBtw((value) => value);
	const session = snapshot.sessions[props.sessionId] ?? idleSession();
	const [reasoningOpen, setReasoningOpen] = (0, react.useState)(false);
	const state = session.state;
	if (session.hidden) return null;
	const streaming = state === "accepting" || state === "streaming";
	const labels = {
		code: {
			copyLabel: props.t("md.copy"),
			copiedLabel: props.t("md.copied")
		},
		footnotes: props.t("md.footnotes")
	};
	const answerText = snapshot.rawMode ? session.answer : sanitizeMarkdown(session.answer);
	const onKeyDown = (event) => {
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			if (streaming) props.actions.cancel();
			else props.actions.hide();
			return;
		}
		if (event.key === "c") {
			event.preventDefault();
			props.actions.copy();
			return;
		}
		if (event.key === "x") {
			event.preventDefault();
			props.actions.clear();
		}
	};
	const children = [(0, react.createElement)("div", {
		key: "head",
		style: {
			display: "flex",
			alignItems: "center",
			gap: 8
		}
	}, (0, react.createElement)("span", {
		key: "q",
		"data-testid": "btw-question",
		style: {
			flex: 1,
			fontWeight: 600,
			overflow: "hidden",
			textOverflow: "ellipsis",
			whiteSpace: "nowrap"
		}
	}, session.question === "" ? props.t("card.placeholder") : session.question), (0, react.createElement)("span", {
		key: "state",
		style: metaStyle()
	}, state), (0, react.createElement)("button", {
		key: "reasoning-toggle",
		type: "button",
		"data-testid": "btw-reasoning-toggle",
		"aria-expanded": reasoningOpen,
		onClick: () => setReasoningOpen((open) => !open),
		style: {
			...ghostButton(),
			display: session.reasoning === "" ? "none" : void 0
		}
	}, props.t("card.reasoning")), (0, react.createElement)("button", {
		key: "expand",
		type: "button",
		"data-testid": "btw-expand",
		disabled: !props.canExpand(),
		onClick: () => props.expand("sidebar"),
		style: ghostButton()
	}, props.t("card.expand")), (0, react.createElement)("button", {
		key: "hide",
		type: "button",
		"data-testid": "btw-hide",
		onClick: () => props.actions.hide(),
		style: ghostButton()
	}, props.t("card.hide")))];
	if (streaming) children.push((0, react.createElement)("button", {
		key: "stop",
		type: "button",
		"data-testid": "btw-stop",
		onClick: () => props.actions.cancel(),
		style: ghostButton()
	}, props.t("card.stop")));
	if (session.error !== void 0) children.push((0, react.createElement)("div", {
		key: "error",
		"data-testid": "btw-error",
		role: "status",
		style: {
			color: "var(--dsw-alias-label-error)",
			fontSize: 12
		}
	}, `${props.t("card.error")}: ${session.error.code} ${session.error.message}`));
	if (session.degraded !== void 0) children.push((0, react.createElement)("div", {
		key: "degraded",
		"data-testid": "btw-degraded",
		role: "status",
		style: {
			color: "var(--dsw-alias-state-warn-primary)",
			fontSize: 12
		}
	}, `${props.t("card.degraded")} (${session.degraded})`));
	children.push((0, react.createElement)("div", {
		key: "answer",
		"data-testid": "btw-answer",
		style: {
			whiteSpace: "pre-wrap",
			wordBreak: "break-word",
			color: "var(--dsw-alias-label-primary)"
		}
	}, state === "idle" ? props.t("card.placeholder") : (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.MarkdownText, {
		text: answerText,
		labels
	})));
	if (reasoningOpen) children.push((0, react.createElement)("div", {
		key: "reasoning",
		"data-testid": "btw-reasoning",
		style: {
			whiteSpace: "pre-wrap",
			color: "var(--dsw-alias-label-secondary)",
			fontSize: 12
		}
	}, session.reasoning));
	if (session.usage !== void 0) children.push((0, react.createElement)("div", {
		key: "usage",
		"data-testid": "btw-usage",
		style: metaStyle()
	}, `${props.t("card.usage")}: in=${session.usage.inputTokens} cache=${session.usage.cacheReadTokens} out=${session.usage.outputTokens}`));
	return (0, react.createElement)("section", {
		role: "region",
		"aria-label": props.t("card.region"),
		"data-btw-card": "",
		"data-btw-session": props.sessionId,
		"data-btw-state": state,
		tabIndex: -1,
		onKeyDown,
		style: {
			display: "flex",
			flexDirection: "column",
			gap: 6,
			margin: "6px 0",
			padding: "8px 10px",
			border: "1px solid var(--dsw-alias-border-l2)",
			borderRadius: "var(--dsw-radius-md)",
			background: "var(--dsw-alias-bg-layer-1)",
			color: "var(--dsw-alias-label-primary)",
			fontSize: 13,
			maxHeight: 260,
			overflowY: "auto",
			outline: "none"
		}
	}, ...children);
}

// pkg/src/client/Expanded.ts
/**
* Modo expandido do spike — as DUAS candidatas do ADR-07:
*
* A) `sidebarRight.openContent(kind, content, { key, destination: 'float' })`
*    — corpo em `sidebar.right.pane.tab` (key = id do tipo) e título em
*    `sidebar.right.pane.tab.title`; `useTabInfo()` entrega
*    `tab.navigation.params` + `tab.actions.close()` + `panel.isFloating`.
*    A aba é efêmera (reload fecha) e o layout é POR SESSÃO (`key =
*    sessionId`), o que é a base do P2.
* B) `shell.overlay` (escopo root, SEM `sessionId`) — resolve a sessão por
*    `ctx.sidebarRight.mounted` e CEDE (renderiza `null`) enquanto
*    `ctx.uiSession.pendingInteractions` tem pendência para ela (P4/E5c).
*
* Nunca `role="dialog"` (bloquearia a parada) e nunca `conversation.composer`.
*/
/** Labels de Markdown montados com o `t` do namespace. */
function labelsOf(t) {
	return {
		code: {
			copyLabel: t("md.copy"),
			copiedLabel: t("md.copied")
		},
		footnotes: t("md.footnotes")
	};
}
/** Corpo visual compartilhado: pergunta, resposta (Markdown pré-sanitizado), uso. */
function ExchangeView(props) {
	const session = props.snapshot.sessions[props.sessionId];
	const state = session?.state ?? "idle";
	const raw = session?.answer ?? "";
	const answer = props.snapshot.rawMode ? raw : sanitizeMarkdown(raw);
	const baseStyle = {
		boxSizing: "border-box",
		display: "flex",
		flexDirection: "column",
		gap: 8,
		padding: 12,
		color: "var(--dsw-alias-label-primary)",
		fontSize: 13,
		overflowY: "auto"
	};
	const layoutStyle = props.surface === "overlay" ? {
		position: "absolute",
		top: "var(--dsh-frame-overlay-top, 72px)",
		right: 16,
		width: 420,
		maxWidth: "92vw",
		maxHeight: "70vh",
		border: "1px solid var(--dsw-alias-border-l2)",
		borderRadius: "var(--dsw-radius-lg)",
		background: "var(--dsw-alias-bg-layer-1)",
		boxShadow: "0 12px 32px var(--dsw-alias-bg-mask-1)"
	} : { height: "100%" };
	return (0, react.createElement)("section", {
		role: "region",
		"aria-label": props.t("expanded.title"),
		"data-btw-expanded": "",
		"data-btw-session": props.sessionId,
		"data-btw-surface": props.surface,
		"data-btw-state": state,
		style: {
			...baseStyle,
			...layoutStyle
		}
	}, (0, react.createElement)("div", { style: {
		display: "flex",
		alignItems: "center",
		gap: 8
	} }, (0, react.createElement)("strong", { style: { flex: 1 } }, session?.question ?? props.t("expanded.empty")), (0, react.createElement)("span", { style: {
		color: "var(--dsw-alias-label-tertiary)",
		fontSize: 11
	} }, state), (0, react.createElement)("button", {
		type: "button",
		"data-testid": "btw-expanded-close",
		onClick: () => props.onClose(),
		style: {
			appearance: "none",
			border: "1px solid var(--dsw-alias-border-l2)",
			background: "transparent",
			color: "var(--dsw-alias-label-secondary)",
			borderRadius: "var(--dsw-radius-sm)",
			padding: "2px 8px",
			fontSize: 12,
			cursor: "pointer"
		}
	}, props.t("expanded.close"))), (0, react.createElement)("div", { style: {
		whiteSpace: "pre-wrap",
		wordBreak: "break-word"
	} }, answer === "" ? props.t("expanded.empty") : (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.MarkdownText, {
		text: answer,
		labels: labelsOf(props.t)
	})), session?.usage === void 0 ? null : (0, react.createElement)("div", { style: {
		color: "var(--dsw-alias-label-tertiary)",
		fontSize: 11
	} }, `${props.t("card.usage")}: in=${session.usage.inputTokens} cache=${session.usage.cacheReadTokens} out=${session.usage.outputTokens}`));
}
/**
* Corpo da aba do sidebar float (candidata A).
* @param props - `useTabInfo` dá a sessão/parâmetros da aba; `useBtw` dá o estado.
*/
function ExpandedSidebarBody(props) {
	const snapshot = props.useBtw((value) => value);
	const info = props.useTabInfo();
	const target = info?.tab?.navigation?.params?.sessionId ?? props.sessionId;
	return ExchangeView({
		t: props.t,
		snapshot,
		sessionId: target,
		surface: "sidebar-float",
		onClose: () => info?.tab?.actions?.close()
	});
}
/**
* Título da aba do sidebar float.
* @param props - só a tradução é usada (`t('expanded.title')`).
*/
function ExpandedSidebarTitle(props) {
	return (0, react.createElement)("span", null, props.t("expanded.title"));
}
/**
* Overlay B: cede por `pendingInteractions` e não recebe `sessionId` do slot
* (root scope) — a sessão vem de `sidebarRight.mounted`.
* @param props - hooks de store/pendências/sessão em tela + fechamento.
*/
function ExpandedOverlay(props) {
	const snapshot = props.useBtw((value) => value);
	const pending = props.usePending((map) => map);
	const mounted = props.useMounted((sessionId) => sessionId);
	const target = snapshot.overlaySession;
	if (target === void 0) return null;
	if (mounted !== target) return null;
	if (pending.get(target) !== void 0) return null;
	return ExchangeView({
		t: props.t,
		snapshot,
		sessionId: target,
		surface: "overlay",
		onClose: props.closeOverlay
	});
}
/**
* Indicador opcional "BTW em andamento…" em `conversation.composer.dock` (E13):
* existe só em `accepting|streaming` e some com o *fallback* do compositor sob
* takeover (é filho dele).
* @param props - `useBtw` decide a visibilidade.
*/
function BtwIndicator(props) {
	const state = (props.useBtw((value) => value).sessions[props.sessionId] ?? void 0)?.state;
	if (state !== "accepting" && state !== "streaming") return null;
	return (0, react.createElement)("span", {
		"data-btw-indicator": "",
		"data-btw-state": state,
		style: {
			color: "var(--dsw-alias-label-tertiary)",
			fontSize: 11,
			padding: "0 6px"
		}
	}, props.t("indicator.running"));
}

// pkg/src/client/locales.ts
const en = {
	"card.region": "BTW side question",
	"card.placeholder": "Ask a side question with /btw",
	"card.question": "Question",
	"card.reasoning": "Reasoning",
	"card.answer": "Answer",
	"card.usage": "Tokens",
	"card.degraded": "Tool call attempted: answer degraded (offer \"f\" later)",
	"card.error": "Error",
	"card.stop": "Stop",
	"card.hide": "Hide",
	"card.expand": "Expand",
	"card.copy": "Copy",
	"card.clear": "Clear",
	"card.idle": "Idle",
	"md.copy": "Copy",
	"md.copied": "Copied",
	"md.footnotes": "Footnotes",
	"source.desc": "Ephemeral side question (spike)",
	"source.hint": "Ephemeral side question; no tools, no session write",
	"expanded.title": "BTW",
	"expanded.close": "Close",
	"expanded.empty": "No side question in this session yet",
	"indicator.running": "BTW side question in progress…"
};
const zh = {
	"card.region": "BTW 侧问",
	"card.placeholder": "用 /btw 提出侧问",
	"card.question": "问题",
	"card.reasoning": "推理",
	"card.answer": "回答",
	"card.usage": "Token",
	"card.degraded": "尝试了工具调用：回答已降级（后续提供 \"f\"）",
	"card.error": "错误",
	"card.stop": "停止",
	"card.hide": "隐藏",
	"card.expand": "展开",
	"card.copy": "复制",
	"card.clear": "清空",
	"card.idle": "空闲",
	"md.copy": "复制",
	"md.copied": "已复制",
	"md.footnotes": "脚注",
	"source.desc": "临时侧问（spike）",
	"source.hint": "临时侧问；无工具、不写入会话",
	"expanded.title": "BTW",
	"expanded.close": "关闭",
	"expanded.empty": "本会话尚无侧问",
	"indicator.running": "BTW 侧问进行中…"
};
const pt = {
	"card.region": "Pergunta lateral BTW",
	"card.placeholder": "Pergunte algo com /btw",
	"card.question": "Pergunta",
	"card.reasoning": "Raciocínio",
	"card.answer": "Resposta",
	"card.usage": "Tokens",
	"card.degraded": "Tentou ferramenta: resposta degradada (oferta \"f\" na F3)",
	"card.error": "Erro",
	"card.stop": "Parar",
	"card.hide": "Ocultar",
	"card.expand": "Expandir",
	"card.copy": "Copiar",
	"card.clear": "Limpar",
	"card.idle": "Ocioso",
	"md.copy": "Copiar",
	"md.copied": "Copiado",
	"md.footnotes": "Notas",
	"source.desc": "Pergunta lateral efêmera (spike)",
	"source.hint": "Pergunta lateral efêmera; sem ferramentas e sem escrever na sessão",
	"expanded.title": "BTW",
	"expanded.close": "Fechar",
	"expanded.empty": "Ainda não há pergunta lateral nesta sessão",
	"indicator.running": "Pergunta lateral BTW em andamento…"
};

// pkg/src/client/index.ts
/** Serviços catalogados no cliente (RC-25) — o resto entra por `ctx.inject`. */
const inject = [
	"slots",
	"locale",
	"sessions"
];
/** Namespace de locale (contrato F2-04/F2-05): `dsh-btw`. */
const NS = "dsh-btw";
/** Id do tipo de aba do sidebar float (estável, prefixado). */
const TAB_ID = "dsh-btw-spike/expanded";
/** Kind do tipo de aba (discriminador do `openContent`). */
const TAB_KIND = "dsh-btw-spike";
/** Serviços observados no boot (só diagnóstico; nunca derrubam o plugin). */
const WATCHED_SERVICES = [
	"slots",
	"locale",
	"sessions",
	"inputTriggers",
	"commandUi",
	"sidebarRight",
	"sidebarRightTabs",
	"uiSession",
	"remote",
	"shortcuts"
];
/**
* Aplicação do cliente do spike.
* @param ctx - Context de cliente (root do plugin).
*/
function apply(ctx) {
	const loose = ctx;
	const store = createStore();
	const t = loose.locale.bind(NS);
	const flags = {
		sidebar: false,
		overlay: false,
		lastOpenError: void 0
	};
	loose.effect(() => loose.locale.register(NS, {
		zh,
		en,
		pt
	}), "dsh-btw-spike: dicionários");
	/** Abre o expandido A no sidebar float (`key = sessionId`: efêmero por sessão). */
	const openSidebar = (sessionId) => {
		const sidebarRight = loose.get("sidebarRight");
		if (sidebarRight === void 0) {
			flags.lastOpenError = "sidebarRight: service unavailable";
			return {
				ok: false,
				error: flags.lastOpenError
			};
		}
		const target = sessionId ?? sidebarRight.mounted?.getSnapshot?.();
		try {
			sidebarRight.openContent(TAB_KIND, { sessionId: target }, {
				key: target,
				destination: "float"
			});
			return {
				ok: true,
				surface: "sidebar-float",
				sessionId: target
			};
		} catch (error) {
			flags.lastOpenError = error instanceof Error ? error.message : String(error);
			console.warn("[dsh-btw-spike] openContent falhou:", flags.lastOpenError);
			return {
				ok: false,
				error: flags.lastOpenError
			};
		}
	};
	/** Abre o expandido B no overlay root, resolvendo a sessão por `mounted`. */
	const openOverlay = (sessionId) => {
		const sidebarRight = loose.get("sidebarRight");
		const target = sessionId ?? sidebarRight?.mounted?.getSnapshot?.();
		if (target === void 0) {
			flags.lastOpenError = "sidebarRight: no session surface is mounted";
			return {
				ok: false,
				error: flags.lastOpenError
			};
		}
		store.openOverlay(target);
		return {
			ok: true,
			surface: "overlay",
			sessionId: target
		};
	};
	const openExpanded = (surface, sessionId) => surface === "overlay" ? openOverlay(sessionId) : openSidebar(sessionId);
	loose.slots.inject("conversation.input.dock", () => loose.slots.register({
		name: "conversation.input.dock",
		id: "dsh-btw",
		order: 30,
		locale: NS,
		inject: (sessionId) => ({
			hooks: { btw: store },
			actions: {
				cancel: () => store.cancel(sessionId),
				hide: () => store.hide(sessionId),
				clear: () => store.clear(sessionId),
				copy: () => store.copy(sessionId)
			},
			expand: (surface) => openExpanded(surface ?? "sidebar", sessionId),
			canExpand: () => flags.sidebar
		})
	}, Card));
	mountSources({
		inject: (deps, callback) => loose.inject(deps, callback),
		get: (name) => loose.get(name)
	}, store, t);
	loose.inject(["sidebarRight", "sidebarRightTabs"], (scope) => {
		const scoped = scope;
		flags.sidebar = true;
		scoped.effect(() => scoped.sidebarRightTabs.register({
			id: TAB_ID,
			kind: TAB_KIND,
			title: () => t("expanded.title")
		}), "dsh-btw-spike: tipo de aba do expandido");
		loose.slots.inject("sidebar.right.pane.tab", () => loose.slots.register({
			name: "sidebar.right.pane.tab",
			key: TAB_ID,
			locale: NS,
			inject: () => ({ hooks: { btw: store } })
		}, ExpandedSidebarBody));
		loose.slots.inject("sidebar.right.pane.tab.title", () => loose.slots.register({
			name: "sidebar.right.pane.tab.title",
			key: TAB_ID,
			locale: NS
		}, ExpandedSidebarTitle));
	});
	loose.inject(["uiSession", "sidebarRight"], (scope) => {
		const scoped = scope;
		flags.overlay = true;
		loose.slots.inject("shell.overlay", () => loose.slots.register({
			name: "shell.overlay",
			id: "dsh-btw.overlay",
			locale: NS,
			inject: () => ({
				hooks: {
					btw: store,
					pending: scoped.uiSession.pendingInteractions,
					mounted: scoped.sidebarRight.mounted
				},
				closeOverlay: () => store.closeOverlay()
			})
		}, ExpandedOverlay));
	});
	loose.slots.inject("conversation.composer.dock", () => loose.slots.register({
		name: "conversation.composer.dock",
		id: "dsh-btw-indicator",
		order: 60,
		locale: NS,
		inject: (sessionId) => ({ hooks: { btw: store } })
	}, BtwIndicator));
	const introspect = () => {
		const has = {};
		for (const name of WATCHED_SERVICES) try {
			has[name] = loose.get(name) !== void 0;
		} catch {
			has[name] = false;
		}
		return {
			rev: "rev1",
			services: Object.keys(loose.reflect?.props ?? {}),
			has,
			flags: { ...flags },
			bootRows: (globalThis.__DSH_BOOT__?.entries ?? []).map((entry) => entry.id)
		};
	};
	globalThis.__btwSpike = {
		rev: "rev1",
		introspect,
		state: (sessionId) => store.getSnapshot().sessions[sessionId] ?? null,
		trail: (sessionId) => store.getSnapshot().sessions[sessionId]?.trail ?? [],
		last: (sessionId) => store.getSnapshot().last[sessionId] ?? null,
		openExpanded,
		closeExpanded: () => store.closeOverlay(),
		rawMode: (on) => store.setRawMode(on),
		clear: (sessionId) => store.clear(sessionId),
		hide: (sessionId) => store.hide(sessionId),
		reopen: (sessionId) => store.reopen(sessionId),
		lastOpenError: () => flags.lastOpenError
	};
}

exports.apply = apply;
exports.inject = inject;
return module.exports; } });