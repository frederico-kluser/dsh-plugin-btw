/**
 * `security-policy` — o contrato DOCUMENTAL da segurança (F5-04/T6).
 *
 * Oráculos: `SECURITY.md` tem os títulos obrigatórios (template da skill
 * `opensource-project`), o SLA numérico, o link para a revisão e NENHUM marcador
 * de template (`{{…}}`, `<PIN_SHA>`); `docs/SECURITY-REVIEW.md` tem todas as
 * seções, ≥ 24 ameaças `T01…`, achados com severidade/correção/regressão e
 * **K9: 0 altos abertos**; todo `teste` citado no mapa/STRIDE aponta para um
 * arquivo de teste EXISTENTE; nenhum segredo real nos documentos.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { countGenericSecrets } from './_support/canary.ts'

/** Raiz do repositório. */
const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

/** Lê um documento do repositório. */
function read(relative: string): string {
  return readFileSync(join(ROOT, relative), 'utf8')
}

/** `SECURITY.md` final. */
const SECURITY = read('SECURITY.md')

/** `docs/SECURITY-REVIEW.md` final. */
const REVIEW = read('docs/SECURITY-REVIEW.md')

/** Títulos obrigatórios da política de reporte (template da skill). */
const POLICY_HEADINGS = [
  '## Supported Versions',
  '## Reporting a Vulnerability',
  '### Our SLA',
  '## Coordinated Disclosure',
  '## Scope',
  '## Hardening',
  '## Security model',
  '## Contact',
]

/** Títulos obrigatórios da revisão (ordem fixa do ROADMAP). */
const REVIEW_HEADINGS = [
  '## 1. Escopo, commit revisado e método',
  '## 2. Ativos',
  '## 3. Atores e fronteiras de confiança',
  '## 4. Tabela STRIDE',
  '## 5. Achados',
  '## 6. Riscos aceitos e limitações',
  '## 7. Privacidade',
  '## 8. Mapa requisitos → testes',
  '## 9. Contagens e evidências',
  '## 10. Como reexecutar',
]

test('policy-1: SECURITY.md mantém as seções do template + Security model', () => {
  for (const heading of POLICY_HEADINGS) {
    assert.ok(SECURITY.includes(heading), `seção obrigatória ausente: ${heading}`)
  }
  assert.ok(SECURITY.includes('## Security model'), 'resumo do modelo de segurança')
  assert.ok(SECURITY.includes('docs/SECURITY-REVIEW.md'), 'link para docs/SECURITY-REVIEW.md')
  assert.ok(SECURITY.includes('https://github.com/frederico-kluser/dsh-plugin-btw/security/advisories/new'), 'URL de relato privado')
  assert.ok(SECURITY.includes('kluserhuu@gmail.com'), 'e-mail de contato existente')
  assert.ok(SECURITY.includes('Private vulnerability reporting'), 'passo do titular registrado (F5-08)')
})

test('policy-2: SLA numérico e canais de divulgação coordenada', () => {
  assert.ok(SECURITY.includes('48 hours'), 'ack em 48 h')
  assert.ok(SECURITY.includes('3 business days'), 'triagem em 3 dias úteis')
  assert.ok(SECURITY.includes('every **7 days**'), 'atualizações a cada 7 dias')
  assert.ok(SECURITY.includes('30 days'), 'correção crítica em 30 dias')
  assert.ok(SECURITY.includes('90 days'), 'correção demais + embargo em 90 dias')
  assert.ok(SECURITY.includes('Coordinated Disclosure'), 'divulgação coordenada')
})

test('policy-3: Scope lista dentro/fora com os itens exigidos', () => {
  const required = [
    'XSS in the card',
    'Lateral content leaking into the parent session',
    'Session authorization bypass',
    'Writes outside `$DSH_HOME/btw-sidecar`',
    'Tool execution by `/btw`',
    'Secrets in logs',
    'DSH core',
    'third-party plugins',
    'not a security boundary',
  ]
  for (const item of required) {
    assert.ok(SECURITY.includes(item), `item de escopo ausente: ${item}`)
  }
})

test('policy-4: nenhum marcador de template residual nem segredo nos documentos', () => {
  for (const [name, text] of [['SECURITY.md', SECURITY], ['docs/SECURITY-REVIEW.md', REVIEW]] as const) {
    assert.equal(/\{\{[^}]*\}\}/u.test(text), false, `${name}: marcador de template {{…}}`)
    assert.equal(text.includes('<PIN_SHA>'), false, `${name}: <PIN_SHA>`)
    assert.deepEqual(countGenericSecrets(text), [], `${name}: padrão genérico de segredo no documento`)
    // Canários da suíte S5 são FALSOS, mas nem eles podem vazar para docs.
    assert.equal(/sk-btw-canary-[0-9a-f]{8,}/u.test(text), false, `${name}: canário de teste no documento`)
  }
})

test('review-1: todas as seções da revisão, ≥ 24 ameaças e K9 = 0 altos abertos', () => {
  for (const heading of REVIEW_HEADINGS) {
    assert.ok(REVIEW.includes(heading), `seção obrigatória ausente: ${heading}`)
  }
  const threatRows = [...REVIEW.matchAll(/^\| (T\d{2}) \|/gmu)].map(match => match[1])
  assert.ok(threatRows.length >= 24, `≥ 24 ameaças STRIDE (tem ${threatRows.length})`)
  // Ids únicos e sequenciais a partir de T01.
  assert.equal(new Set(threatRows).size, threatRows.length, 'ids de ameaça únicos')
  for (let index = 0; index < threatRows.length; index += 1) {
    assert.equal(threatRows[index], `T${String(index + 1).padStart(2, '0')}`, 'ameaças numeradas em sequência')
  }
  const strided = new Set(['Spoofing', 'Tampering', 'Repudiation', 'Information disclosure', 'Denial of service', 'Elevation of privilege'])
  for (const category of strided) {
    assert.ok(REVIEW.includes(`| ${category} |`), `categoria STRIDE coberta: ${category}`)
  }
  assert.ok(/K9:\s*0 achados altos abertos/u.test(REVIEW), 'K9 declarado com 0 altos abertos')
  assert.ok(REVIEW.includes('0 Crítico/Alto'), 'nenhum Crítico/Alto')
  // Todo status é uma das três classes do contrato.
  for (const row of REVIEW.split('\n').filter(line => /^\| T\d{2} \|/u.test(line))) {
    assert.ok(/(?:mitigada|aceita|achado F-\d{2})/u.test(row), `status da ameaça: ${row.slice(0, 40)}`)
  }
})

test('review-2: achados com severidade, correção e teste de regressão', () => {
  for (const finding of ['F-01', 'F-02']) {
    assert.ok(REVIEW.includes(`### ${finding}`), `achado ${finding} documentado`)
  }
  assert.ok(/### F-01 — Médio/u.test(REVIEW), 'F-01 classificado')
  assert.ok(/### F-02 — Médio/u.test(REVIEW), 'F-02 classificado')
  assert.ok(/### F-01[^#]*?Regressão:/u.test(REVIEW), 'F-01 com regressão')
  assert.ok(/### F-02[^#]*?Regressão:/u.test(REVIEW), 'F-02 com regressão')
  assert.ok(REVIEW.includes('src/host/framing.ts'), 'F-01 aponta o arquivo corrigido')
  assert.ok(REVIEW.includes('src/host/service.ts'), 'F-02 aponta o arquivo corrigido')
})

test('review-3: todo teste citado (mapa/STRIDE) existe no repositório', () => {
  const references = [...REVIEW.matchAll(/(?:`|\b)(test\/[A-Za-z0-9_./-]+\.test\.ts)/gu)].map(match => match[1] ?? '')
  assert.ok(references.length >= 10, `revisão cita ≥ 10 arquivos de teste (tem ${references.length})`)
  for (const relative of new Set(references)) {
    assert.ok(existsSync(resolve(ROOT, relative)), `teste citado na revisão não existe: ${relative}`)
    assert.ok(relative.startsWith('test/'), 'referência canônica')
  }
})

test('review-4: mapa N5/R2/R6/K9 e privacidade/egress documentados', () => {
  for (const requirement of ['N5', 'R2', 'R6', 'K9']) {
    assert.ok(REVIEW.includes(`**${requirement}**`) || REVIEW.includes(`**${requirement}** (`), `requisito mapeado: ${requirement}`)
  }
  assert.ok(REVIEW.includes('## 7. Privacidade'), 'seção de privacidade')
  assert.ok(REVIEW.includes('0 telemetria') || REVIEW.includes('nenhuma') || REVIEW.includes('Nenhuma'), 'telemetria declarada')
  assert.ok(REVIEW.includes('private-jsonl'), 'retenção private-jsonl documentada')
  assert.ok(REVIEW.includes('DSH_SECURITY_AUDIT=1'), 'como reexecutar a auditoria')
})

test('policy-5: documentos existem e a revisão não promete o que não tem teste', () => {
  assert.ok(existsSync(join(ROOT, 'SECURITY.md')))
  assert.ok(existsSync(join(ROOT, 'docs/SECURITY-REVIEW.md')))
  // Nenhuma afirmação de "mitigada" sem linha na tabela STRIDE (contagem simples).
  const mitigated = (REVIEW.match(/\| mitigada \|/gu) ?? []).length
  assert.ok(mitigated >= 24, `≥ 24 ameaças mitigadas com teste (tem ${mitigated})`)
  // O template da skill incluía <PIN_SHA> na seção Hardening; o pin real é SHA.
  assert.match(SECURITY, /owner\/repo@<full-commit-sha>/u, 'Hardening descreve o pin por SHA')
})
