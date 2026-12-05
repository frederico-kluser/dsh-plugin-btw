/**
 * Constantes compartilhadas da revisão de segurança (F5-04/T6).
 *
 * Modos POSIX esperados do `private-jsonl` (ADR-09/14): diretório e arquivo do
 * fio lateral são owner-only; o temporário da escrita atômica também.
 */

/** Modos em octal observados/esperados (impressos no relatório S4). */
export const DSH_SECURITY_FS_MODES = Object.freeze({
  dir: 0o700,
  file: 0o600,
  tmp: 0o600,
} as const)

/** Teto de chars de UMA linha de diagnóstico do plugin (F2-02/S5). */
export const PLUGIN_LOG_LINE_MAX = 300

/** Teto de chars da mensagem de um chunk `error` (S5). */
export const ERROR_MESSAGE_MAX = 300

/** Teto de bytes da resposta lateral (ADR-14; S6). */
export const MAX_ANSWER_BYTES = 262_144

/** Teto de chars da pergunta lateral (ADR-14; S6). */
export const MAX_QUESTION_CHARS = 8_000

/** Watchdog padrão em ms (ADR-14; S6). */
export const WATCHDOG_MS = 600_000
