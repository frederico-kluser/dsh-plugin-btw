# Validação da memória CoALA — instalação e teste de recuperação (2026-12-06)

Relatório da instalação da memória + catálogo CoALA/SQLite **local deste projeto**
(`.agents/dsh-plugin-btw-coala-agent-skill/`) e do teste que prova que ela **recupera o que
precisamos** antes de abrir ficheiros.

## 1. O que foi instalado

| Item | Valor |
|---|---|
| Skill local | `dsh-plugin-btw-coala-agent-skill` (motor vendored `scripts/coala.py` v3.0.0) |
| Base | `memory/coala.sqlite` (esquema v4, SQLite 3.49.1, FTS5/BM25F, WAL) — ignorada pelo git |
| Política git | `ignore` (`memory/` fora do git; versionam-se `SKILL.md`, `scripts/`, `references/`, `ingest.json`, `coala.json`) |
| Registo para agentes | symlinks `.agents/skills/dsh-plugin-btw-coala-agent-skill` e `.claude/skills/dsh-plugin-btw-coala-agent-skill` |
| Bloco gerido | `AGENTS.md` e `CLAUDE.md` («Memória e catálogo do projeto (CoALA)») |
| Instalação | `python C:\Users\kluse\Agent-Skills\coala-agent-skill\scripts\coala-install.py install --project .` |

## 2. Material ingerido (`ingest.json`, 19 regras)

| Regra | Ficheiros | Segmentos |
|---|---|---|
| contrato (AGENTS.md, SECURITY.md) | 2 | 34 |
| readme (README.md, README.pt-BR.md) | 2 | 147 |
| roadmap (ROADMAP.md) | 1 | 2708 |
| changelog | 1 | 25 |
| adr (`docs/adr/*.md`, 17 ADRs) | 17 | 156 |
| gates (`docs/gates/*.md`) | 5 | 107 |
| validacao (`docs/validation/*.md`) | 9 | 266 |
| dados-validacao (`docs/validation/*.json`) | 1 | 1 |
| upstream (`docs/upstream/*.md`) | 7 | 26 |
| docs (restante `docs/**/*.md`) | 22 | 549 |
| raiz (CONTRIBUTING, THIRD_PARTY_NOTICES) | 2 | 29 |
| readmes (`**/README.md`) | 9 | 96 |
| github (templates `.github/*.md`) | 3 | 22 |
| contratos (`contracts/*.json`) | 1 | 1 |
| workflows (`.github/workflows/*.yml`) | 4 | 4 |
| rulesets (`.github/rulesets/*.json`) | 5 | 5 |
| manifests (package.json, tsconfig*, workspace, cordis.patch) | 6 | 6 |
| locale (`locale/*.json`) | 3 | 3 |
| licencas (third_party/docs licenses) | 4 | 4 |

Catálogo automático de código: **373 ficheiros · 5542 símbolos · 6712 referências** entre ficheiros
(respeita o `.gitignore`; `.agents/`/`.claude/` ficam de fora).
Chaves de supersessão estáveis: `btw/<ficheiro>#<segmento>`.

## 3. Teste de recuperação — 47/47 PASS

Executado com o motor local (processos novos, sem estado de sessão). Log completo com todas as
saídas: `%TEMP%\coala-recovery-report.log`.

| Grupo | Verificações | Resultado |
|---|---|---|
| `recall` de 12 tarefas reais (regras G1–G11, Mac/worktree, cache-safety, ADR-09, ADR-10, ADR-13, ADR-11, G3/segredos, testes, limites, estado/F5, follow-up 20 trocas) | 12 | PASS |
| `recall --no-sync` (só a base, sem re-sync) | 1 | PASS |
| `map` (mapa, subpasta, ADRs) | 3 | PASS |
| `search` (buildSideRequest, mac.sh, createPrivateJsonlPort, ADR-0009, ADR-0012) | 5 | PASS |
| `symbols` (createThreadStore, balancedPrefixLength, probeDsh, createPrivateJsonlPort → `ficheiro:linha`) | 4 | PASS |
| `refs` (quem usa `src/host/store.ts`) | 1 | PASS |
| `get` (texto completo do ADR-0003) | 1 | PASS |
| Descoberta a partir de `src/` + symlinks + bloco `AGENTS.md`/`CLAUDE.md` + `SKILL.md` + gitignore da base | 7 | PASS |
| **BASELINE** | **34** | **34/34 PASS** |

Depois do baseline, o ciclo de aprendizagem foi provado: `add` de uma nota **procedural**
(`coala-memoria-re-sincronizar`), uma **semantic** (`coala-memoria-instalacao`) e um **episodic**
(instalação a pedido do titular) — e as três voltaram por `recall`/`search`/`get`, com `map` a
contá-las e `review` sem problemas (8 verificações). Idempotência e saúde final: `sync` repetido é
NO-OP, installer doctor **SAUDÁVEL 0 falhas/0 avisos**, engine doctor **0 falhas/0 avisos**,
`stats` coerente, `backup` consistente (5 verificações).

**Total: 47/47 PASS.**

Self-tests da ferramenta nesta máquina: motor **81/81 PASS**, instalador **27/27 PASS**.

## 4. Estado após o teste

- 4574 registos totais · 4566 ativos (373 código · 4190 documentos · 3 notas) · 8 superados (histórico de supersessão) · 0 expirados.
- 104 documentos ingeridos; `docs/adr` completo (17 ADRs); `AGENTS.md` e `SECURITY.md` como origem `owner`.
- `review`: 0 notas com ficheiro alterado, 0 quase-duplicadas, 0 notas sem chave, 0 notas longas.

## 5. Como usar / manter

```bash
COALA="python .agents/dsh-plugin-btw-coala-agent-skill/scripts/coala.py"
$COALA map                                   # o que existe (código mais referenciado primeiro)
$COALA recall "<tarefa>" --budget 1500       # pacote: notas + ponteiros (auto-sincroniza)
$COALA search "<termos>" · symbols <nome> · refs <ficheiro> · get <id>
$COALA sync                                  # após mudar documentos/regras (idempotente)
python C:\Users\kluse\Agent-Skills\coala-agent-skill\scripts\coala-install.py install --project .   # re-render da skill
$COALA doctor                                # 0 falhas
```

## 6. Notas e ressalvas

- **Windows**: os modos Unix 0700/0600 não se aplicam; a base fica protegida pela ACL do perfil. `pdftotext` ausente (não há PDFs no material).
- **G1**: a aplicação, o servidor, o build e a suíte de testes **não** rodam no Acer — a verificação usou apenas a ferramenta CoALA local (Python stdlib + SQLite).
- A instalação ficou **no working tree, ainda sem commit/PR** (`main` é protegido por ruleset; o pedido do titular foi a autorização para instalar a memória, não para publicar).
- Durante a validação, `docs/RELEASING.md` e `.github/workflows/release.yml` foram alterados por outra atividade concorrente; o `sync` re-ingere o estado atual e o doctor volta a `0 avisos`.
- O veto antigo do `ROADMAP.md` («NÃO instale CoALA dentro do repositório do plugin sem pedido do titular») está cumprido: houve pedido explícito do titular em 2026-12-06.
