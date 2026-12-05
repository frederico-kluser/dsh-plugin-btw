/**
 * i18n mínimo do `/btw` (F2-02): dicionários `en`, `pt` e `zh` com as MESMAS
 * chaves e os MESMOS `{placeholders}`, o catálogo canônico do Apêndice E.2 do
 * ROADMAP (menos a chave de tripwire, que é documentação) e as chaves
 * novas da F2-02 (listadas no relatório do PR).
 *
 * Regras do DSH (client-locale): `locale.register(ns, dicts)` exige `zh`+`en`
 * no TIPO e lança em duplicata `(ns, locale)`; `bind(ns)(key, params)` troca
 * `{param}` e devolve a própria chave quando ela não existe. Nada aqui importa
 * o DSH: as funções recebem a função `t` já ligada ao namespace.
 */

/** Namespace de locale do plugin (`dsh-btw`, prefixo das chaves `btw.`). */
export const NS = 'dsh-btw'

/** Dicionário inglês — baseline do catálogo (Apêndice E.2 + F2-02). */
export const en = {
  'btw.placeholder': "Side question — doesn't interrupt the agent",
  'btw.status.accepting': 'Sending…',
  'btw.status.streaming': 'Answering…',
  'btw.status.retrying': 'Retrying ({n}/{max})…',
  'btw.status.waiting': 'Waiting for capacity (concurrency limit)…',
  'btw.footer.usage': '{in} in · {out} out · cache {hit}% · ≈ ${cost}',
  'btw.reasoning.toggle': 'Reasoning ({tokens} tokens)',
  'btw.degraded.tool': 'This question needs tools. Press f to continue in a sub-agent.',
  'btw.degraded.maxTokens': 'The answer was cut off by the length limit.',
  'btw.error.noHeader': 'There is no history to consult yet: send the agent a message first.',
  'btw.error.subagent': "/btw isn't available in sub-agent sessions.",
  'btw.error.busy': 'A side question is already running in this session.',
  'btw.error.tooLong': 'Question too long (max {max} characters).',
  'btw.error.attachments': "Side questions don't accept attachments.",
  'btw.error.provider': 'The provider refused or failed ({code}). {hint}',
  'btw.error.quota': 'Insufficient balance or quota at the provider (402).',
  'btw.error.compat': '/btw plugin in degraded mode: {problem}. See the DSH log.',
  'btw.error.disabled': '/btw is disabled in the configuration.',
  'btw.action.copy': 'Copy (c)',
  'btw.action.clear': 'Clear (x)',
  'btw.action.hide': 'Hide (Esc)',
  'btw.action.insert': 'Insert into draft',
  'btw.action.promote': 'Continue in a sub-agent (f)',
  'btw.action.stop': 'Stop',
  'btw.action.retry': 'Try again',
  'btw.promote.warning': "The sub-agent can't ask for approvals: actions that need approval will fail.",
  'btw.promote.parentWakes': 'The result will come back as a message in the main thread.',
  'btw.promote.snapshot': 'The main agent is mid-turn: the sub-agent gets a text summary of the step in progress.',
  'btw.promote.created': 'Sub-agent created: {name}',
  'btw.promote.unavailable': "Promotion isn't available in this profile.",
  'btw.promote.promoting': 'Creating the sub-agent…',
  'btw.promote.open': 'Open sub-agent',
  'btw.promote.callerResult': 'The result will stay in the sub-agent conversation; the main thread will not be notified.',
  'btw.promote.error.depth': "Can't promote: the sub-agent depth limit was reached.",
  'btw.promote.error.capacity': 'The sub-agent capacity is full. Try again in a moment.',
  'btw.promote.error.busy': 'The service is busy right now. Try again in a moment.',
  'btw.promote.error.parentRunning': 'The main agent is busy; try again in a moment.',
  'btw.promote.error.persistence': "The sub-agent couldn't be persisted. Try promotion.delivery: 'caller' in the configuration.",
  'btw.promote.error.notLive': 'The parent session is no longer live; promotion is not possible.',
  'btw.promote.error.notFound': 'That side exchange was not found; it may have been cleared.',
  'btw.promote.error.generic': 'Promotion failed. {hint}',
  'btw.keys.hintPromote': 'f promote',
  'btw.thread.counter': '{n}/{max}',
  'btw.thread.older': '{k} earlier exchanges',
  'btw.confirm.clear': 'Press x again to clear {n} exchanges.',
  'btw.copy.done': 'Copied the answer to the clipboard.',
  'btw.copy.failed': "Couldn't copy the answer to the clipboard.",
  'btw.insert.done': 'Inserted the answer into the draft.',
  'btw.insert.busy': "The composer is busy; the answer wasn't inserted.",
  'btw.insert.fallback': "Couldn't insert it; the answer was copied — paste it into the draft.",
  'btw.thread.none': 'Nothing is kept in this mode (persistence: none).',
  'btw.thread.position': 'Exchange {i} of {n}',
  'btw.keys.hint': 'c copy · x clear (twice) · [ ] navigate · Esc hide',
  'btw.followup.label': 'Follow-up side question',
  'btw.command': 'Side question',
  'btw.command.description': 'Ask about this conversation without interrupting the agent or writing to the session',
  'btw.card.title': 'Side question',
  'btw.card.region': 'Side question answer',
  'btw.card.empty': 'No side question yet. Type /btw followed by your question.',
  'btw.card.openTurn': 'Asked while the agent was working',
  'btw.card.cancelled': 'Interrupted',
  'btw.card.thinking': 'Thinking…',
  'btw.card.expand': 'Expand',
  'btw.expanded.title': 'Side question (expanded)',
  'btw.expanded.close': 'Close',
  'btw.indicator.running': 'BTW running…',
  'btw.footer.usageNoCost': '{in} in · {out} out · cache {hit}%',
  'btw.footer.usageNoCache': '{in} in · {out} out · ≈ ${cost}',
  'btw.footer.usageBasic': '{in} in · {out} out',
  'btw.error.invalidRequest': 'The side question could not be sent: {message}',
  'btw.error.aborted': 'The side question was cancelled.',
  'btw.error.internal': 'Something went wrong in the /btw service: {message}',
  'btw.error.context': 'The conversation no longer fits the model context window.',
  'btw.error.denied': 'You do not have access to side questions in this session.',
  'btw.error.transport': 'The connection to the Host was lost.',
  'btw.error.ackTimeout': 'The Host did not confirm the side question in time.',
  'btw.error.interrupted': 'The answer was interrupted before it finished.',
  'btw.error.generic': 'The side question failed.',
} as const

/** Chave de i18n do plugin (união das chaves do dicionário inglês). */
export type BtwKey = keyof typeof en

/** Dicionário pt-BR — mesmos textos do Apêndice E.2 (coluna pt-BR) + F2-02. */
export const pt: Record<BtwKey, string> = {
  'btw.placeholder': 'Pergunta lateral — não interrompe o agente',
  'btw.status.accepting': 'Enviando…',
  'btw.status.streaming': 'Respondendo…',
  'btw.status.retrying': 'Tentando de novo ({n}/{max})…',
  'btw.status.waiting': 'Aguardando vaga (limite de concorrência)…',
  'btw.footer.usage': '{in} entrada · {out} saída · cache {hit}% · ≈ US$ {cost}',
  'btw.reasoning.toggle': 'Raciocínio ({tokens} tokens)',
  'btw.degraded.tool': 'Esta pergunta exige acesso a ferramentas. Pressione f para continuar num subagente.',
  'btw.degraded.maxTokens': 'A resposta foi cortada pelo limite de tamanho.',
  'btw.error.noHeader': 'Ainda não há histórico para consultar: envie uma mensagem ao agente primeiro.',
  'btw.error.subagent': '/btw não está disponível em sessões de subagente.',
  'btw.error.busy': 'Já há uma pergunta lateral em andamento nesta sessão.',
  'btw.error.tooLong': 'Pergunta longa demais (máx. {max} caracteres).',
  'btw.error.attachments': 'Perguntas laterais não aceitam anexos.',
  'btw.error.provider': 'O provedor recusou ou falhou ({code}). {hint}',
  'btw.error.quota': 'Saldo ou cota insuficiente no provedor (402).',
  'btw.error.compat': 'Plugin /btw em modo degradado: {problem}. Veja o log do DSH.',
  'btw.error.disabled': 'O /btw está desativado na configuração.',
  'btw.action.copy': 'Copiar (c)',
  'btw.action.clear': 'Limpar (x)',
  'btw.action.hide': 'Ocultar (Esc)',
  'btw.action.insert': 'Inserir no rascunho',
  'btw.action.promote': 'Continuar num subagente (f)',
  'btw.action.stop': 'Parar',
  'btw.action.retry': 'Tentar de novo',
  'btw.promote.warning': 'O subagente não pode pedir aprovações: ações que exigem aprovação falharão.',
  'btw.promote.parentWakes': 'O resultado voltará como mensagem no fio principal.',
  'btw.promote.snapshot': 'O agente principal está no meio de um turno: o subagente recebe um resumo textual do passo em curso.',
  'btw.promote.created': 'Subagente criado: {name}',
  'btw.promote.unavailable': 'Promoção indisponível neste perfil.',
  'btw.promote.promoting': 'Criando o subagente…',
  'btw.promote.open': 'Abrir subagente',
  'btw.promote.callerResult': 'O resultado ficará na conversa do subagente; o fio principal não será notificado.',
  'btw.promote.error.depth': 'Não é possível promover: o limite de profundidade de subagentes foi atingido.',
  'btw.promote.error.capacity': 'A capacidade de subagentes está cheia. Tente de novo em instantes.',
  'btw.promote.error.busy': 'O serviço está ocupado agora. Tente de novo em instantes.',
  'btw.promote.error.parentRunning': 'O agente principal está ocupado; tente de novo em instantes.',
  'btw.promote.error.persistence': "Não foi possível persistir o subagente. Tente promotion.delivery: 'caller' na configuração.",
  'btw.promote.error.notLive': 'A sessão-pai não está mais viva; não é possível promover.',
  'btw.promote.error.notFound': 'Essa troca lateral não foi encontrada; ela pode ter sido limpa.',
  'btw.promote.error.generic': 'A promoção falhou. {hint}',
  'btw.keys.hintPromote': 'f promover',
  'btw.thread.counter': '{n}/{max}',
  'btw.thread.older': '{k} trocas anteriores',
  'btw.confirm.clear': 'Pressione x de novo para limpar {n} trocas.',
  'btw.copy.done': 'Resposta copiada para a área de transferência.',
  'btw.copy.failed': 'Não foi possível copiar a resposta.',
  'btw.insert.done': 'Resposta inserida no rascunho.',
  'btw.insert.busy': 'O compositor está ocupado; a resposta não foi inserida.',
  'btw.insert.fallback': 'Não foi possível inserir — a resposta foi copiada; cole no rascunho.',
  'btw.thread.none': 'Nada é retido neste modo (persistência: none).',
  'btw.thread.position': 'Troca {i} de {n}',
  'btw.keys.hint': 'c copiar · x limpar (duas vezes) · [ ] navegar · Esc ocultar',
  'btw.followup.label': 'Pergunta lateral de acompanhamento',
  'btw.command': 'Pergunta lateral',
  'btw.command.description': 'Pergunte sobre esta conversa sem interromper o agente nem escrever na sessão',
  'btw.card.title': 'Pergunta lateral',
  'btw.card.region': 'Resposta da pergunta lateral',
  'btw.card.empty': 'Nenhuma pergunta lateral ainda. Digite /btw seguido da sua pergunta.',
  'btw.card.openTurn': 'Perguntado enquanto o agente trabalhava',
  'btw.card.cancelled': 'Interrompida',
  'btw.card.thinking': 'Pensando…',
  'btw.card.expand': 'Expandir',
  'btw.expanded.title': 'Pergunta lateral (expandida)',
  'btw.expanded.close': 'Fechar',
  'btw.indicator.running': 'BTW em andamento…',
  'btw.footer.usageNoCost': '{in} entrada · {out} saída · cache {hit}%',
  'btw.footer.usageNoCache': '{in} entrada · {out} saída · ≈ US$ {cost}',
  'btw.footer.usageBasic': '{in} entrada · {out} saída',
  'btw.error.invalidRequest': 'Não foi possível enviar a pergunta lateral: {message}',
  'btw.error.aborted': 'A pergunta lateral foi cancelada.',
  'btw.error.internal': 'Algo deu errado no serviço /btw: {message}',
  'btw.error.context': 'A conversa não cabe mais na janela de contexto do modelo.',
  'btw.error.denied': 'Você não tem acesso a perguntas laterais nesta sessão.',
  'btw.error.transport': 'A conexão com o Host foi perdida.',
  'btw.error.ackTimeout': 'O Host não confirmou a pergunta lateral a tempo.',
  'btw.error.interrupted': 'A resposta foi interrompida antes de terminar.',
  'btw.error.generic': 'A pergunta lateral falhou.',
}

/** Dicionário chinês simplificado — mesmas chaves e placeholders do inglês. */
export const zh: Record<BtwKey, string> = {
  'btw.placeholder': '侧问 — 不会打断智能体',
  'btw.status.accepting': '正在发送…',
  'btw.status.streaming': '正在回答…',
  'btw.status.retrying': '正在重试（{n}/{max}）…',
  'btw.status.waiting': '正在等待可用名额（并发上限）…',
  'btw.footer.usage': '{in} 输入 · {out} 输出 · 缓存 {hit}% · ≈ US$ {cost}',
  'btw.reasoning.toggle': '推理（{tokens} tokens）',
  'btw.degraded.tool': '此问题需要工具权限。按 f 在子代理中继续。',
  'btw.degraded.maxTokens': '回答因长度限制被截断。',
  'btw.error.noHeader': '还没有可查询的历史：请先给智能体发送一条消息。',
  'btw.error.subagent': '/btw 在子代理会话中不可用。',
  'btw.error.busy': '此会话中已有侧问在进行。',
  'btw.error.tooLong': '问题过长（最多 {max} 个字符）。',
  'btw.error.attachments': '侧问不接受附件。',
  'btw.error.provider': '提供方拒绝或失败（{code}）。{hint}',
  'btw.error.quota': '提供方余额或配额不足（402）。',
  'btw.error.compat': '/btw 插件处于降级模式：{problem}。请查看 DSH 日志。',
  'btw.error.disabled': '/btw 已在配置中禁用。',
  'btw.action.copy': '复制 (c)',
  'btw.action.clear': '清除 (x)',
  'btw.action.hide': '隐藏 (Esc)',
  'btw.action.insert': '插入草稿',
  'btw.action.promote': '在子代理中继续 (f)',
  'btw.action.stop': '停止',
  'btw.action.retry': '重试',
  'btw.promote.warning': '子代理无法请求审批：需要审批的操作将失败。',
  'btw.promote.parentWakes': '结果将作为消息回到主线程。',
  'btw.promote.snapshot': '主智能体正在回合中：子代理会收到当前步骤的文字摘要。',
  'btw.promote.created': '子代理已创建：{name}',
  'btw.promote.unavailable': '当前配置不支持提升。',
  'btw.promote.promoting': '正在创建子代理…',
  'btw.promote.open': '打开子代理',
  'btw.promote.callerResult': '结果将保留在子代理对话中；主线程不会收到通知。',
  'btw.promote.error.depth': '无法提升：已达到子代理深度上限。',
  'btw.promote.error.capacity': '子代理容量已满，请稍后重试。',
  'btw.promote.error.busy': '服务当前繁忙，请稍后重试。',
  'btw.promote.error.parentRunning': '主代理当前正忙，请稍后重试。',
  'btw.promote.error.persistence': "无法持久化子代理。请尝试在配置中使用 promotion.delivery: 'caller'。",
  'btw.promote.error.notLive': '父会话已不再运行，无法提升。',
  'btw.promote.error.notFound': '未找到该侧问交流，可能已被清除。',
  'btw.promote.error.generic': '提升失败。{hint}',
  'btw.keys.hintPromote': 'f 提升',
  'btw.thread.counter': '{n}/{max}',
  'btw.thread.older': '{k} 条更早的交流',
  'btw.confirm.clear': '再次按 x 清除 {n} 条交流。',
  'btw.copy.done': '回答已复制到剪贴板。',
  'btw.copy.failed': '无法复制回答。',
  'btw.insert.done': '回答已插入草稿。',
  'btw.insert.busy': '输入框正忙，回答未能插入。',
  'btw.insert.fallback': '无法插入 — 回答已复制，请粘贴到草稿。',
  'btw.thread.none': '此模式不保留任何内容（persistence: none）。',
  'btw.thread.position': '第 {i} 条交流，共 {n} 条',
  'btw.keys.hint': 'c 复制 · x 清除（两次）· [ ] 导航 · Esc 隐藏',
  'btw.followup.label': '后续侧问',
  'btw.command': '侧问',
  'btw.command.description': '针对当前对话提问，不打断智能体，也不写入会话',
  'btw.card.title': '侧问',
  'btw.card.region': '侧问回答',
  'btw.card.empty': '还没有侧问。输入 /btw 后跟上你的问题。',
  'btw.card.openTurn': '在智能体工作时提问',
  'btw.card.cancelled': '已中断',
  'btw.card.thinking': '思考中…',
  'btw.card.expand': '展开',
  'btw.expanded.title': '侧问（展开）',
  'btw.expanded.close': '关闭',
  'btw.indicator.running': 'BTW 进行中…',
  'btw.footer.usageNoCost': '{in} 输入 · {out} 输出 · 缓存 {hit}%',
  'btw.footer.usageNoCache': '{in} 输入 · {out} 输出 · ≈ US$ {cost}',
  'btw.footer.usageBasic': '{in} 输入 · {out} 输出',
  'btw.error.invalidRequest': '无法发送侧问：{message}',
  'btw.error.aborted': '侧问已取消。',
  'btw.error.internal': '/btw 服务出错：{message}',
  'btw.error.context': '对话已超出模型上下文窗口。',
  'btw.error.denied': '你没有权限在此会话中使用侧问。',
  'btw.error.transport': '与 Host 的连接已断开。',
  'btw.error.ackTimeout': 'Host 未能及时确认侧问。',
  'btw.error.interrupted': '回答在完成前被中断。',
  'btw.error.generic': '侧问失败。',
}

/** Dicionários completos do namespace, no formato do `locale.register`. */
export const dictionaries: Record<string, Record<string, string>> = { en, pt, zh }

/** `true` quando o texto do Host fala de contexto/janela do modelo. */
const CONTEXT_HINT = /contexto|context|janela|window/i

/** Códigos `btw/*` e de Gateway → chave de mensagem localizada. */
const ERROR_KEYS: Record<string, BtwKey> = {
  'btw/no-header': 'btw.error.noHeader',
  'btw/subagent-unsupported': 'btw.error.subagent',
  'btw/busy': 'btw.error.busy',
  'btw/too-long': 'btw.error.tooLong',
  'btw/aborted': 'btw.error.aborted',
  'btw/provider': 'btw.error.provider',
  'btw/invalid-request': 'btw.error.invalidRequest',
  'btw/compat': 'btw.error.compat',
  'btw/disabled': 'btw.error.disabled',
  'btw/internal': 'btw.error.internal',
  'remote-access/denied': 'btw.error.denied',
}

/**
 * Mapeia o código estável do erro para a chave de mensagem.
 * @param code - código do fio (`btw/*`, `remote-access/*`, `gateway/*`, …).
 * @returns a chave de i18n correspondente.
 */
export function errorKeyOf(code: string): BtwKey {
  const direct = ERROR_KEYS[code]
  if (direct !== undefined) return direct
  if (code.startsWith('gateway/') || code.startsWith('session/')) return 'btw.error.transport'
  return 'btw.error.generic'
}

/**
 * Extrai o token curto de diagnóstico de uma mensagem de provedor.
 * @param message - mensagem do Host (uma linha, pt-BR).
 * @returns um token em maiúsculas (`RATE_LIMIT`), o status HTTP (`429`) ou `provider`.
 */
function providerTokenOf(message: string): string {
  const parenthesized = /\(([A-Za-z0-9_-]{2,64})\)/.exec(message)
  if (parenthesized !== null && parenthesized[1] !== undefined) return parenthesized[1]
  const upper = /\b([A-Z][A-Z0-9_]{1,63})\b/.exec(message)
  if (upper !== null && upper[1] !== undefined) return upper[1]
  const status = /\b(\d{3})\b/.exec(message)
  if (status !== null && status[1] !== undefined) return status[1]
  return 'provider'
}

/**
 * Trunca um texto para no máximo `max` caracteres.
 * @param text - texto original.
 * @param max - teto de caracteres.
 * @returns o texto (possivelmente cortado).
 */
function clip(text: string, max: number): string {
  if (text.length <= max) return text
  return text.slice(0, max)
}

/**
 * Produz a mensagem localizada de um erro do serviço.
 * @param code - código estável do fio.
 * @param hostMessage - mensagem curta vinda do Host (entra só como `hint/problem/message`).
 * @param t - função do namespace (`locale.bind(NS)`).
 * @returns a mensagem pronta para a UI.
 */
export function describeError(code: string, hostMessage: string, t: (key: BtwKey, params?: Record<string, unknown>) => string): string {
  switch (code) {
    case 'btw/provider':
      return t('btw.error.provider', { code: providerTokenOf(hostMessage), hint: clip(hostMessage, 160) })
    case 'btw/compat':
      return t('btw.error.compat', { problem: hostMessage })
    case 'btw/invalid-request':
      return t('btw.error.invalidRequest', { message: hostMessage })
    case 'btw/internal':
      return t('btw.error.internal', { message: hostMessage })
    case 'btw/too-long':
      return CONTEXT_HINT.test(hostMessage) ? t('btw.error.context') : t('btw.error.tooLong', { max: 8000 })
    default:
      return t(errorKeyOf(code))
  }
}
