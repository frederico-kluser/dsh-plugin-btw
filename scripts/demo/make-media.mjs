#!/usr/bin/env node
/**
 * scripts/demo/make-media.mjs — converte a captura da demo na mídia do README.
 *
 *   node scripts/demo/make-media.mjs <pasta-da-execução> <destino>
 *
 * - prints (`<run>/showcase/out/demo/*.png`) → PNG de paleta (256 cores, sem
 *   pontilhado: texto nítido, arquivo pequeno) em `<destino>/btw-<nome>.png`;
 * - quadros do GIF (`<run>/showcase-gif/out/demo/gif/frames.ffconcat`, com o
 *   recorte de `gif.json`) → `<destino>/btw-demo.gif`: `GIF_FPS` quadros por
 *   segundo (padrão 10), paleta de `GIF_COLORS` cores (padrão 128) calculada
 *   sobre o vídeo inteiro e só os retângulos que mudam entre quadros.
 *
 * Exige `ffmpeg` no PATH (exit 3 sem ele). Imprime o tamanho de cada arquivo.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** Erro no formato do projeto. */
function die(what, solution, code = 1) {
  console.error(`Erro: ${what} — Solução: ${solution}`)
  process.exit(code)
}

/** Roda o ffmpeg silencioso (só erros) e aborta se ele falhar. */
function ffmpeg(args) {
  const result = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] })
  if (result.error !== undefined) die(`ffmpeg indisponível (${result.error.message})`, 'instale o ffmpeg na máquina de execução', 3)
  if (result.status !== 0) die(`ffmpeg saiu com ${result.status}`, 'veja a mensagem do ffmpeg acima')
}

/** Inteiro positivo de uma variável de ambiente, ou o padrão. */
function envInt(name, fallback) {
  const value = Number.parseInt(process.env[name] ?? '', 10)
  return Number.isFinite(value) && value > 0 ? value : fallback
}

const kib = (path) => `${(statSync(path).size / 1024).toFixed(0)} KiB`
const even = (value) => value - (value % 2)

const [runArg, destArg] = process.argv.slice(2)
if (runArg === undefined || destArg === undefined) {
  die('uso: make-media.mjs <pasta-da-execução> <destino>', 'passe a pasta do run-demo.sh e o destino (docs/images)', 2)
}
const run = resolve(runArg)
const dest = resolve(destArg)
mkdirSync(dest, { recursive: true })
let produced = 0

const shots = join(run, 'showcase', 'out', 'demo')
if (existsSync(shots)) {
  for (const name of readdirSync(shots).filter((file) => file.endsWith('.png')).sort()) {
    const out = join(dest, `btw-${name}`)
    ffmpeg([
      '-i', join(shots, name),
      '-vf', 'split[a][b];[a]palettegen=max_colors=256:stats_mode=single[p];[b][p]paletteuse=dither=none',
      '-frames:v', '1',
      out,
    ])
    console.log(`${out} ${kib(out)}`)
    produced += 1
  }
}

const frames = join(run, 'showcase-gif', 'out', 'demo', 'gif', 'frames.ffconcat')
if (existsSync(frames)) {
  const layout = JSON.parse(readFileSync(join(run, 'showcase-gif', 'out', 'demo', 'gif.json'), 'utf8'))
  const { x, y, width, height } = layout.crop
  const fps = envInt('GIF_FPS', 10)
  const colors = Math.min(256, envInt('GIF_COLORS', 128))
  const out = join(dest, 'btw-demo.gif')
  ffmpeg([
    '-f', 'concat', '-safe', '0', '-i', frames,
    '-vf', [
      `crop=${even(width)}:${even(height)}:${x}:${y}`,
      `fps=${fps}`,
      'split[a][b];[a]palettegen=max_colors=' + colors + ':stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
    ].join(','),
    '-loop', '0',
    out,
  ])
  console.log(`${out} ${kib(out)} (${even(width)}×${even(height)}, ${fps} fps, ${colors} cores)`)
  produced += 1
}

if (produced === 0) die(`nada para converter em ${run}`, 'rode scripts/demo/run-demo.sh antes (as pastas showcase/ e showcase-gif/ ficam na execução)')
