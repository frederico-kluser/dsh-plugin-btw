# dsh-plugin-btw

<p align="center">
  <a href="https://github.com/frederico-kluser/dsh-plugin-btw/actions/workflows/ci.yml"><img src="https://github.com/frederico-kluser/dsh-plugin-btw/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://securityscorecards.dev/viewer/?uri=github.com/frederico-kluser/dsh-plugin-btw"><img src="https://api.securityscorecards.dev/projects/github.com/frederico-kluser/dsh-plugin-btw/badge" alt="OpenSSF Scorecard"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
</p>

O `/btw` é a **pergunta lateral** do DeepSeek Harness: efêmera, **sem ferramentas**, que não
interrompe o agente em execução, **não escreve na sessão principal** e **preserva o prefixo de
KV-cache**.

> **Status: em desenvolvimento** — o plano completo (fases, ADRs, critérios de aceite) está em
> [`ROADMAP.md`](ROADMAP.md). Este repositório é privado até a fase F5-08.

## Requisitos funcionais

| ID | Requisito | Definição operacional |
|---|---|---|
| **R1** | Não bloqueante | Com o agente em execução, o `/btw` não o interrompe, não entra no inbox dele (followup/steer/inject) e a resposta começa a fluir em paralelo. |
| **R2** | Log zero | Nenhuma mutação observável da sessão-pai: `session.events` de comprimento e hash idênticos, zero `command/run`/`command/done`, zero sessões novas, zero arquivos novos no storage (única exceção: a promoção `f`, R8). |
| **R3** | KV-cache preservado | Prefixo do pedido lateral idêntico byte-a-byte ao do pai + sufixo; `model`/`provider`/`reasoningEffort` herdados; nenhum `cache_control` novo nem `tool_choice` alterado. |
| **R4** | Sem ferramentas | O array `tools` é o mesmo do pai, mas nada executa: `maxTurns = 1`, zero despacho a `ctx.tools` e todo `tool-call` é rejeitado; o sufixo instrui o modelo a não usar ferramentas. |
| **R5** | Turno aberto | Com tool-calls pendentes, o histórico enviado é o maior prefixo balanceado; um resumo factual curto da atividade em curso vai só na mensagem final; nunca `INVALID_REQUEST`. |
| **R6** | Efêmero | Sem sessão-filha durável; estado em memória por padrão, `none` = zero retenção e `private-jsonl` opt-in em `$DSH_HOME/btw-sidecar/` com 0700/0600, TTL e máximo de registros. |
| **R7** | Follow-up | Janela circular de 20 trocas por `sessionId`; `/btw` vazio reabre a última; as trocas anteriores entram somente no sufixo, então o follow-up mantém o cache hit. |
| **R8** | Promoção | `f` cria um subagente fork ancorado na sessão-pai, com a troca lateral como contexto inicial, herdando `cwd`, sandbox e `PermissionPolicy` — nunca alargando permissões. |

## Documentação

- [`ROADMAP.md`](ROADMAP.md) — fonte da verdade do projeto.
- [`AGENTS.md`](AGENTS.md) — contrato operacional dos agentes (idêntico a `CLAUDE.md`).
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — fluxo de desenvolvimento e Commits Convencionais.
- [`CHANGELOG.md`](CHANGELOG.md) — histórico de versões.

## Versionamento

Segue [Semantic Versioning](https://semver.org/) e [Keep a Changelog](https://keepachangelog.com/);
a versão é calculada a partir dos Commits Convencionais (ver ADR-13 em `docs/adr/`).

## Licença

Distribuído sob a licença MIT. Ver [`LICENSE`](LICENSE) e [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## Contribuindo e segurança

Leia [`CONTRIBUTING.md`](CONTRIBUTING.md) antes de abrir um PR. Vulnerabilidades **não** devem ser
reportadas em issues públicas — siga [`SECURITY.md`](SECURITY.md).
