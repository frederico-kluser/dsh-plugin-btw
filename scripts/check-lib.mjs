#!/usr/bin/env node
/**
 * Guarda do `lib/` commitado (ADR-13): `lib/index.js` e `lib/client.cjs` são o
 * que `dsh plugin add` instala a partir do git, então precisam ser iguais a um
 * build fresco das fontes.
 *
 * Reconstrói com tsdown, compara com o commit (`git diff` + untracked), confere
 * que todo arquivo em `lib/` casa com uma entrada `lib/...` de
 * `package.json#files` (suporta `*` e `**`) e que toda entrada EXATA existe.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]+$/, '')
const LIB = join(ROOT, 'lib')

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' })
}

function fail(message) {
  console.error(`Erro: ${message} — Solução: rode "pnpm run build" no Mac e commite lib/`)
  process.exit(1)
}

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

/** Converte uma entrada de `package.json#files` em RegExp (suporta `*` e `**`). */
function fileEntryToRegex(entry) {
  let pattern = ''
  for (let i = 0; i < entry.length; i += 1) {
    const char = entry[i]
    if (char === '*') {
      if (entry[i + 1] === '*') {
        pattern += '.*'
        i += 1
      } else {
        pattern += '[^/]*'
      }
    } else if ('\\^$.|?+()[]{}'.includes(char)) {
      pattern += `\\${char}`
    } else {
      pattern += char
    }
  }
  return new RegExp(`^${pattern}$`)
}

// 1. Reconstrução determinística a partir das fontes.
execFileSync('pnpm', ['exec', 'tsdown', '--config', 'tsdown.config.ts'], { cwd: ROOT, stdio: 'inherit' })

// 2. `lib/` tem de ficar idêntico ao commit.
const changed = git(['diff', '--name-only', 'HEAD', '--', 'lib']).trim()
const untracked = git(['ls-files', '--others', '--exclude-standard', '--', 'lib']).trim()
const dirty = [...changed.split('\n'), ...untracked.split('\n')].map(line => line.trim()).filter(Boolean)
if (dirty.length > 0) fail(`lib/ difere do commit (${dirty.join(', ')})`)

if (!existsSync(LIB)) fail('lib/ não existe depois do build')

// 3. Confronto com package.json#files.
const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const libEntries = manifest.files.filter(entry => entry.startsWith('lib/'))
if (libEntries.length === 0) fail('package.json#files não lista nenhum arquivo de lib/')
const matchers = libEntries.map(entry => ({ entry, regex: fileEntryToRegex(entry) }))

for (const entry of libEntries.filter(item => !item.includes('*'))) {
  if (!existsSync(join(ROOT, entry))) fail(`package.json#files lista ${entry}, que não existe`)
}

const orphans = walk(LIB)
  .map(full => full.slice(ROOT.length + 1))
  .filter(relative => !matchers.some(({ regex }) => regex.test(relative)))
if (orphans.length > 0) fail(`lib/ tem arquivo fora de package.json#files (${orphans.join(', ')})`)

console.log('check-lib: lib/ == build fresco')
