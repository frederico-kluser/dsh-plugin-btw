/**
 * scripts/e2e/lib/suite-state.mjs — estado compartilhado entre fases da suíte F5.
 *
 * O grupo `g5` roda `restart-a` e `restart-b` em DUAS invocações do
 * `with-server.sh` sobre o MESMO `E2E_ROOT` (o processo do servidor é morto e
 * recriado): a fase `a` grava a sessão-pai, o `sha256` do marco R2 e o texto da
 * resposta; a fase `b` (origem nova, cliente de fábrica) relê. O arquivo vive em
 * `$OUT_DIR/suite-state.json` com modo `0600`.
 *
 * O conteúdo é SÓ de teste: id de sessão, hash e o texto sintético do mock
 * (`BTW-ANSWER-<n>`). NUNCA a URL/token, nunca pergunta do usuário real.
 *
 * `saveNotes`/`readNotes` são o mesmo mecanismo para as DECISÕES que o relatório
 * da suíte (`docs/validation/f5-e2e.md`) registra: qual ramo do Q14 foi
 * observado, se `btw-open-subagent` existe, o seletor da sessão no painel, os
 * subestados do banner e o delta do ADR-0010. Só texto curto de teste.
 *
 * @module suite-state
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Modo dos arquivos de estado (IDs/hashes/texto de teste: legível só pelo dono). */
const STATE_MODE = 0o600

/** Teto de uma nota (o relatório é gerado a partir delas). */
const MAX_NOTE = 400

/**
 * Caminho do estado do grupo em `$OUT_DIR`.
 * @param {{ OUT_DIR?: string }} env - ambiente do contrato do `ui-e2e`.
 * @returns {string} o caminho do `suite-state.json`.
 */
function statePath(env) {
  if (typeof env?.OUT_DIR !== 'string' || env.OUT_DIR === '') {
    throw new Error('Erro: OUT_DIR ausente — Solução: rode a fase via scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs')
  }
  return join(env.OUT_DIR, 'suite-state.json')
}

/**
 * Grava o estado compartilhado (modo 0600; sobrescreve o anterior).
 * @param {{ OUT_DIR?: string }} env - ambiente do contrato.
 * @param {{ [key: string]: unknown }} value - ids/hashes/texto de teste.
 * @returns {string} o caminho gravado.
 */
export function saveState(env, value) {
  const path = statePath(env)
  mkdirSync(env.OUT_DIR, { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: STATE_MODE })
  return path
}

/**
 * Lê o estado compartilhado (ausente/corrompido ⇒ `null`, nunca lança).
 * @param {{ OUT_DIR?: string }} env - ambiente do contrato.
 * @returns {{ [key: string]: unknown } | null} o estado, ou `null`.
 */
export function loadState(env) {
  try {
    const parsed = JSON.parse(readFileSync(statePath(env), 'utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/**
 * Caminho das notas de decisão do grupo em `$OUT_DIR`.
 * @param {{ OUT_DIR?: string }} env - ambiente do contrato.
 * @returns {string} o caminho do `suite-notes.json`.
 */
function notesPath(env) {
  if (typeof env?.OUT_DIR !== 'string' || env.OUT_DIR === '') {
    throw new Error('Erro: OUT_DIR ausente — Solução: rode a fase via scripts/e2e/with-server.sh node scripts/e2e/ui-e2e.mjs')
  }
  return join(env.OUT_DIR, 'suite-notes.json')
}

/**
 * Grava UMA nota de decisão (merge com as já gravadas; valores aparados em 400
 * caracteres; nenhum segredo/URL é aceito pela fase).
 * @param {{ OUT_DIR?: string }} env - ambiente do contrato.
 * @param {string} key - chave curta (`q14`, `openSubagent`, `promoteDelta`, …).
 * @param {string} value - texto de teste.
 * @returns {string} o caminho gravado.
 */
export function saveNote(env, key, value) {
  const path = notesPath(env)
  let notes = {}
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    if (parsed !== null && typeof parsed === 'object') notes = parsed
  } catch {
    notes = {}
  }
  notes[String(key)] = String(value).slice(0, MAX_NOTE)
  mkdirSync(env.OUT_DIR, { recursive: true })
  writeFileSync(path, `${JSON.stringify(notes, null, 2)}\n`, { mode: STATE_MODE })
  return path
}

/**
 * Lê as notas de decisão do grupo (ausente/corrompido ⇒ `{}`).
 * @param {{ OUT_DIR?: string }} env - ambiente do contrato.
 * @returns {{ [key: string]: string }} as notas.
 */
export function readNotes(env) {
  try {
    const parsed = JSON.parse(readFileSync(notesPath(env), 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return {}
    /** @type {{ [key: string]: string }} */
    const notes = {}
    for (const [key, value] of Object.entries(parsed)) if (typeof value === 'string') notes[key] = value
    return notes
  } catch {
    return {}
  }
}
