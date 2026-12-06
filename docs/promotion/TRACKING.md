# Registo de submissões — dsh-btw-sidecar

Ronda 1 executada em **2026-12-06** (America/Sao_Paulo), depois do merge do PR #71 (`6ab6b59`).
Uma linha por ação, com a data em que aconteceu. O URL/ID guarda a prova (PR, issue, discussão,
formulário, e-mail enviado) e nunca o texto do rascunho: os textos vivem em `docs/promotion/POSTS.md`.
A ordem e o modo de cada canal estão em `docs/promotion/SUBMISSION-CHANNELS.md`.

**Estados possíveis:** `pendente` · `submetido` · `em revisão` · `publicado` · `listado/aceite` ·
`rejeitado` · `bloqueado (HITL)` · `adiado` · `cancelado`.

## Submissões e publicações

| Canal | Ação | Data | URL/ID | Estado | Notas |
|---|---|---|---|---|---|
| **awesome-dsh-plugin/awesome-dsh-plugin** | PR com um único YAML (`data/plugins/frederico-kluser__dsh-plugin-btw.yml`, categoria `session`, `description.en`+`zh`, `icon` raster do próprio repo) | 2026-12-06 | https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/21438 | submetido — PR aberto, CI pendente | Fork `frederico-kluser/awesome-dsh-plugin`, branch `add-dsh-plugin-btw` (commit `62602f7`), 1 ficheiro, `MERGEABLE`. Sem duplicado: o único PR anterior do autor (#6960, merged) era de outro plugin. |
| **dsh-plugin.org** (`dshplugin/dsh-plugin-hub`) | Issue `[Plugin submission]` com o template oficial | 2026-12-06 | https://github.com/dshplugin/dsh-plugin-hub/issues/1038 | submetido — em revisão | Antes: página `/plugins/frederico-kluser/dsh-plugin-btw` → 404 (não auto-listado). A *listing statement* já está em `main` (PR #71), pelo que o scan automático pode listar antes da revisão. Sem duplicados no repo. |
| **dshmarketplace.dev** | Formulário `/submit` inspecionado (sem submissão) | 2026-12-06 | https://dshmarketplace.dev/submit | bloqueado (HITL) | App Next.js: `<form>` sem `action`/`method`, submissão via JS; `/api-docs` só documenta leitura (`GET /api/v1/plugins`, `/api/v1/index`, MCP read-only), sem API de submissão. Não se contornou. API consultada: `q=dsh-btw-sidecar` → `total=0`. O sync automático por tópico pode listar (repo cumpre o gate: `dsh` manifest, 72 commits, descrição). |
| **dshopen.org** (`polang233/dsh-plugin-index`) | Issue `[plugin-add] dsh-btw-sidecar` com os campos do template `plugin-add.yml` | 2026-12-06 | https://github.com/polang233/dsh-plugin-index/issues/1012 | submetido — em revisão | Template: 插件地址 (npm + repo), 简短说明, 3 screenshots do repo, 补充信息 (compatibilidade/limitações). Sem duplicados. Revisão de segurança é humana; issues sem resposta em 7 dias fecham — reavaliar depois. |
| **dshplugin.app** | Formulário `/submit` inspecionado (sem submissão) | 2026-12-06 | https://dshplugin.app/submit | bloqueado (HITL) | Form com `action`/`method` ausentes (submissão por JS) e «security verification» client-side; sem API de submissão documentada. Não se tentou contornar. Busca SSR: `items:[], total:0` (não listado). |
| **dshplugin.world** | Issue no nosso repo com o título exato `[dshplugin.world] list this` | 2026-12-06 | https://github.com/frederico-kluser/dsh-plugin-btw/issues/72 | submetido | Corpo mínimo do §6 do `POSTS.md`; «discussion ping» omitido de propósito, para não fazer ruído na #14992 (já cumpre o papel de discussão oficial). |
| **AdamPlatin123/dsh-plugin-radar** | PR com uma linha em `PLUGINS.md`, secção `🔌 单插件`, run-level `待测` | 2026-12-06 | https://github.com/AdamPlatin123/dsh-plugin-radar/pull/2136 | submetido — PR aberto | Fork `frederico-kluser/dsh-plugin-radar`, branch `docs/register-dsh-btw-sidecar` (commit `665759e`), `+1` linha / `-0`. O auto-scan diário (02:00, por tópico) é independente deste PR. |
| **HelloGitHub** (`521xueweihan/HelloGitHub`) | Issue `[开源推荐]` pelo template `submit-cn.yaml` | 2026-12-06 | https://github.com/521xueweihan/HelloGitHub/issues/4750 | submetido — seleção editorial | Antes: página do repo em hellogithub.com → 404 e zero issues duplicadas (nunca recomendado). Campos: 项目地址, 类别=人工智能, 项目标题 25 字, 项目描述 177 字符 (limite 32–256), 亮点, 示例代码, 截图. Publicação mensal (dia 28). |
| **ruanyf/weekly** | Issue `【开源自荐】dsh-btw-sidecar…` | 2026-12-06 | https://github.com/ruanyf/weekly/issues/14387 | submetido — seleção editorial | Sem `.github/ISSUE_TEMPLATE` (404); convenção observável `【开源自荐】` respeitada. Publicação semanal à sexta; sem duplicados. |
| **moyuqing-man/dsh-plugin-community** | Discussão de plugin showcase | 2026-12-06 | https://github.com/moyuqing-man/dsh-plugin-community/discussions/7 | publicado | A categoria indicada no `CONTRIBUTING.md` (`🧩 插件展示` / `plugin-showcase`) **não existe** no repo; as categorias reais são as 6 padrão e os showcases existentes estão em **`Show and tell`** — adaptado para aí. Formato mínimo do CONTRIBUTING cumprido: repo público, uma frase, instalação, ambiente, e declaração de que não há dependências nativas (Android não verificado). Sem duplicados. |
| **Show Your Plugins!** (`deepseek-ai/deepseek-harness`) | Verificação de não duplicação; nada criado | 2026-12-06 | https://github.com/deepseek-ai/deepseek-harness/discussions/14992 | mantido — sem alterações | Regra «um projeto por discussão» respeitada; não se criou outra discussão nem se pediu votos. Nenhum PR no repo oficial. |

## Canais automáticos — verificação periódica

Observado em **2026-12-06**, após as submissões acima. Sem submissão própria: estes canais leem o
tópico `dsh-plugin` ou um artefacto gerado por outro canal. Repetir no fim de cada ronda de
publicação.

| Canal | Ação | Data | URL/ID | Estado | Notas |
|---|---|---|---|---|---|
| **dsh-plugin.org** | Verificação da página do plugin | 2026-12-06 | https://dsh-plugin.org/plugins/frederico-kluser/dsh-plugin-btw | não listado (404) | Scan automático pendente; issue #1038 aberta. |
| **dshmarketplace.dev** | Consulta à API pública | 2026-12-06 | https://dshmarketplace.dev/api/v1/plugins?q=dsh-btw-sidecar | não listado (`total=0`) | Sync por tópico pode listar; submissão manual bloqueada-HITL. |
| **awesome-dsh-plugin.com** | Catálogo derivado da lista curada | 2026-12-06 | https://awesome-dsh-plugin.com/plugins.json | ausente | O site é gerado a partir de `data/plugins/*.yml`; a entrada só existe depois do merge do PR #21438. |
| **dsh-plugin.net** | Verificação da página do plugin | 2026-12-06 | https://dsh-plugin.net/plugins/frederico-kluser/dsh-plugin-btw | não listado (404) | Catálogo automático; aparecerá no próximo snapshot. |
| **dshopen.org** | Estado da issue de revisão | 2026-12-06 | https://github.com/polang233/dsh-plugin-index/issues/1012 | não listado (revisão humana) | Acompanhar a issue; responder com novo pacote/commit se for pedido. |
| **dshplugin.app** | Busca no registry | 2026-12-06 | https://dshplugin.app/plugins?q=dsh-btw-sidecar | não listado (`items:[] total:0`) | Submissão bloqueada-HITL. |
| **dshplugin.world** | Estado da issue de listagem | 2026-12-06 | https://github.com/frederico-kluser/dsh-plugin-btw/issues/72 | não listado (snapshot) | O canal faz scrape em cadência de snapshot. |
| **ywsldxk/dsh-plugin-stars** | Leaderboard com corte de 25★ | 2026-12-06 | https://github.com/ywsldxk/dsh-plugin-stars | fora do corte | Não comprar estrelas; sem ação. |
| **npm + npmmirror** | Publicação existente | 2026-12-06 | https://www.npmjs.com/package/dsh-btw-sidecar | publicado (`0.2.0`) | Sem alteração nesta ronda. |

## Pendente do titular (2FA/contas/e-mail)

Só o titular pode executar isto. Nada aqui foi tentado pelo agente.

### Bloqueado por formulário que exige browser/interação

- [ ] **dshmarketplace.dev** — `/submit` é JS-only, sem API de submissão documentada; o titular pode
      submetê-lo no browser (o repo cumpre o gate; o sync automático por tópico pode listá-lo antes).
- [ ] **dshplugin.app** — `/submit` tem «security verification» client-side; mesma situação.

### Contas que o agente não cria

- [ ] **Hacker News** — conta própria; publicar o `Show HN` (§8 do `POSTS.md`) depois de reescrever o
      primeiro comentário por palavras próprias (HN proíbe texto gerado).
- [ ] **Reddit** — conta com histórico/karma orgânico; ler as regras do r/DeepSeek antes; disclosure de
      autor no post (§9).
- [ ] **X (Twitter)** — conta com e-mail; publicar a thread (§10) com o GIF; sem pedir votos.
- [ ] **LINUX DO** — conta (GitHub antigo ou convite de nível 3). **Pré-requisito ainda em falta:** o
      README do repo não tem link ao LINUX DO (友链); acrescentar antes de publicar. Tópico com tag
      `开源推广`, declaração de 5 pontos e screenshot do texto gerado/polido por IA (§14).
- [ ] **V2EX** — conta com ≥30 dias para o nó `分享创造` (§15).
- [ ] **Juejin (掘金)** — conta; artigo técnico do §16, sem CTA promocional.
- [ ] **Bilibili** — conta com `实名认证`; gravar o vídeo a partir do guião do §17.
- [ ] **Xiaohongshu (小红书)** — conta com `实名认证`/telefone chinês; nota do §18 (menor prioridade).
- [ ] **DEV Community (Dev.to)** — conta; artigo técnico, sem conteúdo desenhado para promoção.
- [ ] **Changelog News** — conta/formulário de submissão.
- [ ] **Product Hunt** — fora do plano no curto prazo (retorno fraco para o esforço).

### 2FA, e-mail e dados pessoais

- [ ] **E-mail para a Console.dev** (`hello@console.dev`, §11) — enviar do endereço do titular; não
      enviar do endereço descartável nem repetir em duas semanas seguidas.
- [ ] **E-mail de correção/remoção do dshmarketplace.dev** (`hello@dshmarketplace.dev`) — só se a
      listagem ficar errada.
- [ ] **Programa de apoio a autores / mercado oficial da DeepSeek** — formulário de intenção via conta
      oficial (WeChat), com dados pessoais; regras e calendário não publicados. Decisão exclusiva do
      titular; não mencionar no repo nem prometer prazos.
- [ ] **Verificação de identidade** de qualquer conta chinesa (Bilibili/Xiaohongshu/Juejin) — nunca
      pedida pelo agente e nunca feita em nome do titular.

### Decisões editoriais e de repositório

- [x] Revisão factual dos rascunhos de `POSTS.md` (feita pelo agente; factos rastreáveis ao README e ao
      repositório).
- [x] Merge do `README.zh.md` no GitHub (feito no PR #71).
- [x] Acrescentar a *listing statement* do dsh-plugin.org ao `README.md` (feito no PR #71).
- [x] Publicar `assets/icon-180.png` e `screenshots.json` (feito no PR #71).
- [x] Tópicos do repo atualizados (`dsh-plugin`, `deepseek-harness`, `dsh`, `cordis`, `cordis-plugin`,
      `btw`, `side-question`, `kv-cache`, `nodejs`, `typescript`).
- [ ] Aprovação humana dos textos EN/ZH antes de cada publicação.
- [ ] Reescrever o primeiro comentário do `Show HN` e o texto do LINUX DO na voz do titular.
- [ ] Screenshot do corpo do tópico do LINUX DO (parte gerada/polida por IA), conforme a declaração.
- [ ] Acrescentar o link/reconhecimento ao LINUX DO no README (requisito do 开源推广).
- [ ] Confirmar com o titular a janela de publicação: `Show HN` em dia útil 9h–12h ET e canais ZH na
      mesma semana, sem dispersar por duas semanas.

## Canais adiados (não submetidos nesta ronda)

Registados como **opção futura**, por decisão do titular. Não submeta sem nova autorização: diluir a
divulgação em listas genéricas não paga o esforço e aumenta o risco de parecer spam.

- [ ] **eryajf/Learning-Weekly** — weekly genérica de projetos; adiada.
- [ ] **Guizimo/weekly** — weekly genérica; adiada.
- [ ] **howie6879/weekly** — weekly genérica; adiada.

## Notas de operação

- **Uma ação de cada vez.** Não abrir dois PRs na mesma lista, não publicar em dois canais no mesmo
  minuto, e não repetir o mesmo texto.
- **Prova sempre registada.** PR/issue: guardar o URL imediatamente (não confiar na memória). Formulário
  sem URL: guardar captura de ecrã em `docs/promotion/evidence/` (criar só se necessário) ou o ID de
  confirmação no campo `URL/ID`.
- **Falhou?** Registar `rejeitado` com o motivo literal do revisor e abrir uma linha nova para a
  correção. Nunca contornar uma rejeição com outra submissão idêntica.
- **HITL sem resposta:** fica `bloqueado (HITL)` com a data em `Notas`; não é falha da fase 2.
- **Sem segredos.** Nunca colar tokens, e-mails de recuperação, códigos 2FA ou capturas com chaves
  neste ficheiro ou em qualquer artefacto.
