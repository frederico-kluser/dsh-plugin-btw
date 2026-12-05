#!/usr/bin/env node
/**
 * scripts/e2e/suite/scan-secrets.mjs — gate de segredos dos logs do E2E.
 *
 * Conta (NUNCA imprime a linha) o que um log de servidor deixou vazar:
 *
 * - linhas com `token=` que NÃO são a URL de boot que o próprio DSH anuncia
 *   (`https?://…/?token=…`) — essa é a única ocorrência permitida;
 * - `sk-[A-Za-z0-9_-]{16,}` (chaves de provedor);
 * - `Bearer <token de 16+ caracteres>`.
 *
 *   node scripts/e2e/suite/scan-secrets.mjs <arquivo>   # uma linha JSON no stdout
 *
 * O runner chama depois de CADA invocação do `with-server.sh` (o log é truncado
 * a cada boot) e soma os contadores no `suite-report.json`.
 *
 * @module suite/scan-secrets
 */

import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'

/** A URL de boot com token é a ÚNICA linha com `token=` aceita. */
const BOOT_URL = /https?:\/\/[^\s"'`]+\/\?token=[^\s"'`]+/
/** Chaves de provedor (`sk-…`). */
const SK_KEY = /sk-[A-Za-z0-9_-]{16,}/g
/** Cabeçalho de autorização Bearer com valor longo. */
const BEARER = /Bearer\s+\S{16,}/g

/**
 * Conta as ocorrências de segredo num texto (sem devolver a linha).
 * @param {string} text - conteúdo do log (pode ser grande).
 * @returns {{ lines: number, tokenLines: number, bootUrlLines: number,
 *   sk: number, bearer: number }} os contadores.
 */
export function scanText(text) {
  const lines = String(text).split('\n')
  let tokenLines = 0
  let bootUrlLines = 0
  let sk = 0
  let bearer = 0
  for (const line of lines) {
    if (line.includes('token=')) {
      if (BOOT_URL.test(line)) bootUrlLines += 1
      else tokenLines += 1
    }
    const skMatches = line.match(SK_KEY)
    if (skMatches !== null) sk += skMatches.length
    const bearerMatches = line.match(BEARER)
    if (bearerMatches !== null) bearer += bearerMatches.length
  }
  return { lines: lines.length, tokenLines, bootUrlLines, sk, bearer }
}

/**
 * CLI: lê o arquivo e imprime os contadores como UMA linha JSON.
 * @returns {void}
 */
function main() {
  const file = process.argv[2]
  if (file === undefined || file === '') {
    console.error('Erro: arquivo ausente — Solução: node scripts/e2e/suite/scan-secrets.mjs <arquivo>')
    process.exit(2)
  }
  let text = ''
  let readable = true
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    readable = false
  }
  const counts = readable
    ? scanText(text)
    : { lines: 0, tokenLines: 0, bootUrlLines: 0, sk: 0, bearer: 0 }
  process.stdout.write(`${JSON.stringify({ file: basename(file), readable, ...counts })}\n`)
  process.exit(0)
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main()
