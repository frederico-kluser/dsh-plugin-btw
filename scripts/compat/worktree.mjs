#!/usr/bin/env node
/**
 * scripts/compat/worktree.mjs — worktrees isoladas das tags do DSH.
 *
 *   node scripts/compat/worktree.mjs ensure <tag>   # cria/reaproveita a worktree da tag
 *   node scripts/compat/worktree.mjs list          # checkout principal + worktrees + tag de cada uma
 *   node scripts/compat/worktree.mjs path <tag>    # imprime o caminho que serve a tag
 *   node scripts/compat/worktree.mjs remove <tag>  # remove SÓ worktrees sob worktreeRoot
 *
 * O checkout principal (/Volumes/Ext2TB/Projects/deepseek-harness) só serve a
 * tag em que ELE está; nunca é criado/removido/escrito aqui. Uma worktree cujo
 * HEAD não é o commit da matriz (tag movida) ou que está suja faz o script
 * parar em vez de testar outra árvore.
 */
import {
  checkoutForTag, ensureWorktree, loadMatrix, listWorktrees, removeWorktree, tagEntry,
} from './lib.mjs'

function usage() {
  process.stderr.write('uso: node scripts/compat/worktree.mjs ensure|path|remove <tag> | list\n')
  process.exit(2)
}

function main(argv) {
  const [command, tag] = argv
  const matrix = loadMatrix()
  switch (command) {
    case 'ensure': {
      if (tag === undefined) usage()
      const worktree = ensureWorktree(matrix, tag)
      process.stdout.write(`${worktree.path}\n`)
      process.stderr.write(`worktree: ${tag} em ${worktree.path}${worktree.primary ? ' (checkout principal)' : ''} @ ${worktree.commit}\n`)
      return 0
    }
    case 'path': {
      if (tag === undefined) usage()
      tagEntry(matrix, tag)
      process.stdout.write(`${checkoutForTag(matrix, tag)}\n`)
      return 0
    }
    case 'remove': {
      if (tag === undefined) usage()
      const result = removeWorktree(matrix, tag)
      process.stdout.write(`${result.removed ? 'removida' : 'ausente'}: ${result.path}\n`)
      return 0
    }
    case 'list': {
      const rows = listWorktrees(matrix)
      for (const row of rows) {
        const labels = []
        if (row.primary) labels.push('principal')
        if (row.tag !== null) labels.push(`tag=${row.tag}`)
        if (row.detached) labels.push('detached')
        if (row.branch !== null) labels.push(`branch=${row.branch}`)
        process.stdout.write(`${row.path}\t${labels.join(' ')}\n`)
      }
      return 0
    }
    default:
      usage()
  }
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
}
