# Registo de submissões — dsh-btw-sidecar

Estado inicial em **2026-12-06**: nenhuma submissão feita nesta fase (só documentação). Uma linha por
ação, preenchida no dia em que a ação acontece. O URL/ID guarda a prova (PR, issue, discussão,
formulário, e-mail enviado) e nunca o texto do rascunho: os textos vivem em `docs/promotion/POSTS.md`.
A ordem e o modo de cada canal estão em `docs/promotion/SUBMISSION-CHANNELS.md`.

**Estados possíveis:** `pendente` · `submetido` · `em revisão` · `listado/aceite` · `rejeitado` ·
`bloqueado (HITL)` · `cancelado`.

## Submissões e publicações

| Canal | Ação | Data | URL/ID | Estado | Notas |
|---|---|---|---|---|---|
|  |  |  |  |  |  |

## Canais automáticos — verificação periódica

Sem submissão; só confirmar se o plugin já apareceu (Tabela C do playbook). Repetir a verificação no
fim de cada ronda de publicação.

| Canal | Ação | Data | URL/ID | Estado | Notas |
|---|---|---|---|---|---|
|  |  |  |  |  |  |

## Pendente do titular (2FA/contas/e-mail)

Só o titular pode executar isto. Nada aqui foi tentado pelo agente.

### Contas que o agente não cria

- [ ] **Hacker News** — conta própria; publicar o `Show HN` (§8 do `POSTS.md`) depois de reescrever o
      primeiro comentário por palavras próprias (HN proíbe texto gerado).
- [ ] **Reddit** — conta com histórico/karma orgânico; ler as regras do r/DeepSeek antes; disclosure de
      autor no post (§9).
- [ ] **X (Twitter)** — conta com e-mail; publicar a thread (§10) com o GIF; sem pedir votos.
- [ ] **LINUX DO** — conta (GitHub antigo ou convite de nível 3); README do repo tem de **ligar ao
      LINUX DO** antes de publicar; tópico com tag `开源推广` e declaração de 5 pontos; screenshot do
      texto gerado/polido por IA (§14).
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
- [ ] Aprovação humana dos textos EN/ZH antes de cada publicação.
- [ ] Reescrever o primeiro comentário do `Show HN` e o texto do LINUX DO na voz do titular.
- [ ] Screenshot do corpo do tópico do LINUX DO (parte gerada/polida por IA), conforme a declaração.
- [ ] Merge do `README.zh.md` no GitHub (sem ele os canais ZH ficam sem a página zh).
- [ ] Acrescentar a *listing statement* do dsh-plugin.org ao `README.md` e `README.zh.md`.
- [ ] Acrescentar o link/reconhecimento ao LINUX DO no README (requisito do 开源推广).
- [ ] Publicar `assets/icon-180.png` e `screenshots.json`; depois avaliar o campo `icon` no YAML do
      awesome (opcional, raster GitHub-hosted).
- [ ] Garantir o tópico `deepseek-harness` no repo (recomendação do dshmarketplace.dev).
- [ ] Confirmar com o titular a janela de publicação: `Show HN` em dia útil 9h–12h ET e canais ZH na
      mesma semana, sem dispersar por duas semanas.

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
