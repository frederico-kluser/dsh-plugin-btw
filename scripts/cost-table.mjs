// scripts/cost-table.mjs — reproduz as tabelas do ROADMAP §3.6 (US$ por 1M tokens)
// Fonte dos preços: https://api-docs.deepseek.com/quick_start/pricing (lida em 2026-12-04). Zero dependências.
const PRICES = {
  'deepseek-flash / off-peak': { hit: 0.003, miss: 0.15, out: 0.6 },
  'deepseek-flash / peak': { hit: 0.006, miss: 0.3, out: 1.2 },
  'deepseek-v4-pro / off-peak': { hit: 0.022, miss: 0.66, out: 1.98 },
  'deepseek-v4-pro / peak': { hit: 0.044, miss: 1.32, out: 3.96 },
}
const cost = (p, { hit = 0, miss = 0, out = 0 }) => (hit * p.hit + miss * p.miss + out * p.out) / 1_000_000
const SUFFIX_IN = 250, SUFFIX_OUT = 400
const single = (p, prefix, preserved) =>
  preserved ? cost(p, { hit: prefix, miss: SUFFIX_IN, out: SUFFIX_OUT }) : cost(p, { miss: prefix + SUFFIX_IN, out: SUFFIX_OUT })
const mainThread = (p, compaction) =>
  cost(p, { hit: 72_000, miss: 5 * 200, out: 5 * 1_000 }) + (compaction ? cost(p, { miss: 150_000, out: 2_000 }) : 0)
const f = (n, d = 4) => n.toFixed(d)
for (const [name, p] of Object.entries(PRICES)) {
  const row = [50_000, 100_000, 200_000].map((k) => {
    const a = single(p, k, true), b = single(p, k, false)
    return `${k / 1000}K: $${f(a)} -> $${f(b)} (${(b / a).toFixed(1)}x)`
  })
  const pres = 5 * single(p, 120_000, true), brk = 5 * single(p, 120_000, false)
  console.log(`${name.padEnd(28)} | ${row.join(' | ')} | 5x@120K: preservado $${f(pres, 5)} · fio s/ compact. $${f(mainThread(p, false), 5)} · fio +1 compact. $${f(mainThread(p, true), 5)} · quebrado $${f(brk, 5)} (${(brk / pres).toFixed(1)}x)`)
}
