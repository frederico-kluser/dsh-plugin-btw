# Revisão de segurança e privacidade — `dsh-btw-sidecar` (F5-04)

> Documento produzido pela tarefa **F5-04** do ROADMAP (revisão dirigida por ameaças com suíte
> adversarial executável). Complementa — não substitui — a política de reporte em
> [`SECURITY.md`](../SECURITY.md). Toda afirmação de "mitigada" abaixo cita o teste que a prova;
> o que não tem teste está em **riscos aceitos** ou **limitações**, nunca em "mitigado".

## 1. Escopo, commit revisado e método

- **Base revisada:** `71b9e3a` (`origin/main` no início da F5-04) numa worktree isolada
  (`feat/f5-04-security-review`); antes de fechar, `origin/main` avançou para `d882b8a` (F2-08,
  infraestrutura de E2E de browser) e foi integrado por merge nesta branch — a revisão cobre o
  código após o merge. As correções **F-01** e **F-02** desta revisão estão commitadas nesta
  branch com regressão própria.
- **Componentes revistos:** metade Host (`src/host/**`, `src/index.ts`), metade cliente
  (`src/client/**`), contratos compartilhados (`src/shared/**`), persistência `private-jsonl`,
  empacotamento (`package.json`, `pnpm-lock.yaml`, `npm pack`) e a documentação de segurança.
- **Método:**
  1. **STRIDE leve** sobre o fluxo completo (browser ↔ Host ↔ provedor ↔ FS ↔ plugins) com
     ativos, atores e fronteiras de confiança (§2–§4);
  2. **corpus curado** (93 payloads XSS + 33 de imagens/Markdown + 40 de *prompt injection*,
     `test/fixtures/security/*.json`) nos três oráculos independentes da F2-04 (reparse mdast,
     renderizador pior-caso no jsdom, `marked`) mais os oráculos léxicos **L1–L4** sobre a saída;
  3. **variantes semeadas** (240 documentos XSS e 120 strings de injection, PRNG mulberry32 com
     seed fixa `0xB7B7` impressa no relatório — nenhum `Math.random`);
  4. **suíte adversarial por ameaça** em `test/security/*.test.ts` (S1–S9 + `security-policy`) e
     auditoria de dependências opt-in com rede em `test/security/audit/`;
  5. **correção mínima** de achados Médios/Altos com teste de regressão primeiro (vermelho) e
     depois a correção, sempre ≤ 40 linhas por achado.
- **Reexecução:** `DSH_CHECKOUT=<checkout buildado> pnpm run test:security` (offline; 10 suítes) e,
  com rede, `DSH_SECURITY_AUDIT=1 pnpm run test:security:audit`. Detalhes em §10.
- **Fora de escopo:** o núcleo do DSH (somente leitura; reportar ao projeto DSH), plugins de
  terceiros e o *sandbox* do DSH como fronteira de segurança.

## 2. Ativos

| ID | Ativo | Por que importa | Onde vive |
|---|---|---|---|
| **A1** | Conversa/histórico do pai, inclusive *tool results* (podem conter segredos e instruções) | Privacidade e integridade do contexto; insumo do prefixo compartilhado | Sessão do DSH (log + memória) |
| **A2** | Chave de API do provedor e `?token=` da UI | Comprometer = custo e acesso | Configuração/ambiente do processo, log do servidor |
| **A3** | Arquivos do workspace acessíveis pela promoção `f` (subagente com ferramentas) | Escrita indevida no projeto | Host/FS do workspace |
| **A4** | Orçamento/custo de tokens e KV-cache do pai | Custo financeiro e degradação do cache | Provedor + `usage` |
| **A5** | Estado lateral efêmero (perguntas/respostas/reasoning; opcionalmente `private-jsonl`) | Vazamento entre sessões/peers; retenção indevida | Memória do processo, `$DSH_HOME/btw-sidecar` |

## 3. Atores e fronteiras de confiança

| ID | Ator | Capacidade | Confiança |
|---|---|---|---|
| **X1** | Conteúdo malicioso no histórico/pergunta (texto do modelo, *tool result*, arquivo lido) | Escolhe bytes que viram Markdown, framing e itens de UI | **não confiável** (dados) |
| **X2** | Modelo lateral comprometido/obediente à injeção | Emite texto, raciocínio, `tool-call`, `finish` arbitrários | **não confiável** |
| **X3** | Peer não-owner via Gateway/Remote (`liveshare`) | Chama métodos `btw/*` com argumentos arbitrários | **não confiável** até uma política explícita |
| **X4** | Processo/usuário local (mesmo UID ou outro) | Lê o FS, planta *symlinks*/FIFOs, ajusta *umask* | parcialmente confiável |
| **X5** | Dependências e registries (npm/pnpm) | Código executado no build/instalação | parcialmente confiável (pinos/integrity/audit) |
| **X6** | Outro plugin `/btw`/sidecar no mesmo perfil | Concorre por slots, sessões e arquivos do sidecar | não confiável entre plugins |

**Fronteiras de confiança:** (a) browser ↔ Host (Remote Typert + ACL do DSH); (b) Host ↔ provedor
(`ctx.llm`, credenciais e headers do adaptador); (c) Host ↔ FS (`$DSH_HOME`, workspace da promoção);
(d) plugin ↔ plugins (serviços Cordis públicos + nomes de arquivo/slots compartilhados);
(e) texto-de-modelo ↔ gramática do framing/Markdown (dado nunca vira instrução/estrutura).

## 4. Tabela STRIDE (≥ 24 ameaças)

Status: **mitigada** (com teste), **aceita** (risco documentado) ou **achado F-nn** (corrigido nesta
revisão). A coluna "Teste" usa `arquivo::teste`.

| ID | STRIDE | Ameaça | Ativo | Mitigação | Teste | Status |
|---|---|---|---|---|---|---|
| T01 | Spoofing | Peer não-owner chama `btw/*` sem política e se passa por operador | A1/A5 | Todo método tem `sessionId` de topo; Gateway nega `no-allow` antes do código; owner não depende de política | `test/security/authz.test.ts::sem política` | mitigada |
| T02 | Spoofing | Sessão de subagente usada como pai para conversa *embedded* | A1 | `origin === 'subagent'` recusado por padrão, sem `prepareCall` | `test/security/authz.test.ts::subagente` | mitigada |
| T03 | Spoofing | `exchangeId` de outra sessão no `promote` (troca alheia) | A5 | `ownsExchange` recusa antes da porta, sem eco; `watch` alheio = inexistente | `test/security/authz.test.ts::promote com exchangeId` | mitigada |
| T04 | Tampering | XSS/Markdown/imagem remota/`data:`/HTML cru no cartão e no expandido | A1/A5 | Pré-sanitização nossa (nenhum nó `html`/`image`; só `http(s)`/`mailto` sem credenciais) + oráculos L1–L4 | `test/security/xss-markdown.test.ts::S1a` | mitigada |
| T05 | Tampering | Tag estrutural do framing fabricada a partir de dados (fecha `<side-question>`, abre `<exchange>`) | A1 | `escapeFramingTags` em todo dado; parser estrito exige estrutura EXATA | `test/security/prompt-injection.test.ts::S2a` | mitigada |
| T06 | Tampering | *Tool result* envenenado faz o lateral emitir `tool-call` (executa ferramenta no pai) | A1/A3 | Abort no 1.º `tool-call-delta` + `degraded: tool-call-attempt`; 0 execuções, 0 `tool/call` novos | `test/security/prompt-injection.test.ts::S2b` | mitigada |
| T07 | Tampering | *Symlink* no diretório `btw-sidecar` redireciona a escrita | A5 | `lstat` + recusa de link/não-diretório; porta degrada e a isca fica intacta | `test/security/fs-hostile.test.ts::S4-5` | mitigada |
| T08 | Tampering | *Symlink* no arquivo-alvo (*TOCTOU*) faz o `rename` atravessar | A5 | Escrita atômica `tmp`+`rename`: o link é substituído, nunca seguido; leitura `O_NOFOLLOW` | `test/security/fs-hostile.test.ts::S4-6` | mitigada |
| T09 | Tampering | *Symlink* plantado no nome do temporário (`tmpSuffix` previsível) | A5 | `open('wx')` falha sobre o link, isca intacta, 1 aviso e degradação | `test/security/fs-hostile.test.ts::S4-7` | mitigada |
| T10 | Tampering | *Path traversal*/NUL/unicode no `sessionId` escapa do diretório | A5 | Nome de arquivo é `sha256(id)` truncado; nenhum id cru no caminho | `test/security/fs-hostile.test.ts::S4-8` | mitigada |
| T11 | Tampering | *Prototype pollution* via argumentos do Remote (`__proto__`/`constructor`) | A1 | Validação de fio por tipo; `Object.prototype` inalterado após 2.000 entradas | `test/security/remote-fuzz.test.ts::S9-fuzz` | mitigada |
| T12 | Repudiation | Sem trilha de auditoria do que o lateral fez | A1 | **Aceita**: R2 proíbe escrever na sessão-pai; o custo/uso vai na resposta e no `status` | `test/dsh/invariants-zero-write.test.ts` | aceita |
| T13 | Repudiation | Diagnóstico sem prefixo/deduplicação dificulta correlação | A1 | Linhas `[dsh-btw]` de 1 linha, deduplicadas por aviso, sem conteúdo de troca | `test/security/secrets-in-logs.test.ts::S5` | mitigada |
| T14 | Information disclosure | Chave/token/pergunta em stdout/stderr/console | A2/A1 | Captura de canários por VALOR em 9 fluxos; 0 ocorrências | `test/security/secrets-in-logs.test.ts::S5` | mitigada |
| T15 | Information disclosure | Falha do provedor ecoa o prompt na `message` do fio/log | A1/A2 | **Achado F-02**: scrub de pergunta/histórico + `redactSecrets` antes do fio/log | `test/security/secrets-in-logs.test.ts::S5-3` | achado F-02 |
| T16 | Information disclosure | Conteúdo lateral vaza para a sessão-pai (eventos, arquivos, `dsh_session_log`) | A1 | Zero escrita no pai em todo fluxo; apenas a promoção explícita cria filho | `test/security/prompt-injection.test.ts::S2b` | mitigada |
| T17 | Information disclosure | Imagem remota/`data:` no cartão dispara requisição (tracking) | A1 | Nós de imagem eliminados; nenhuma URL fora de `http(s)`/`mailto`; L1–L4 + DOM | `test/security/xss-markdown.test.ts::S1a` | mitigada |
| T18 | Information disclosure | Trocas de uma sessão aparecem em `list`/`clear` de outra | A5 | Isolamento por sessão em `list`/`clear`/`watch`; sem cross-talk de `clientRequestId` | `test/security/authz.test.ts::list(B)` | mitigada |
| T19 | Information disclosure | Oráculo de existência: distinguir sessão desconhecida de não autorizada | A1 | Peers recebem o MESMO `remote-access/denied/no-allow`; ids alheios = inexistentes | `test/security/authz.test.ts::sem oráculo de existência` | mitigada |
| T20 | Information disclosure | Arquivo do sidecar legível por outros usuários | A5 | Dir 0700, arquivo/temporário 0600 sob *umask* 000/022/077 (subprocesso); volume sem POSIX degrada | `test/security/fs-hostile.test.ts::S4-1..3` | mitigada |
| T21 | Information disclosure | Telemetria/egress ad-hoc do plugin | A1/A2/A4 | 0 chamadas em `fetch/http/net/dns` no ciclo completo; bundles sem `fetch`/`child_process`; 0 escrita em storage/cookie | `test/security/surface-egress.test.ts::S7-host` | mitigada |
| T22 | Denial of service | Pergunta gigante (10 MiB) ou 8.001 chars | A4 | Recusa `btw/too-long` sem `prepareCall` e com armazém intacto | `test/security/dos-limits.test.ts::S6-1` | mitigada |
| T23 | Denial of service | 1.000 `ask` simultâneas na mesma sessão | A4 | 1 admitida + 999 `btw/busy` imediatos (sem fila) | `test/security/dos-limits.test.ts::S6-2` | mitigada |
| T24 | Denial of service | 1.000 `ask` em 50 sessões exaurem slots/custo | A4 | `maxInFlight ≤ 4` globais; todos os geradores terminam e os contadores voltam a 0 | `test/security/dos-limits.test.ts::S6-3` | mitigada |
| T25 | Denial of service | Resposta de 10 MiB/infinita | A4 | ≤ 262.144 bytes encaminhados, abort cedo, `degraded: max-tokens` | `test/security/dos-limits.test.ts::S6-4` | mitigada |
| T26 | Denial of service | *Stall* antes do 1.º chunk/stream infinito prende o slot | A4 | Watchdog de 600.000 ms (relógio falso) aborta, libera o slot e a próxima `ask` funciona | `test/security/dos-limits.test.ts::S6-5` | mitigada |
| T27 | Denial of service | Memória do armazém/inflight sem teto (60 sessões × 20 × 256 KiB; flood 100 MiB) | A5/A4 | Tetos 16 MiB/reasoning 32 KiB (armazém) e 64 sessões/parcial (inflight) | `test/security/dos-limits.test.ts::S6-6` | mitigada |
| T28 | Denial of service | FIFO/arquivo gigante no diretório do sidecar trava leitura | A5 | Leitura `O_NONBLOCK` + teto de bytes; FIFO recusado sem travar | `test/security/fs-hostile.test.ts::S4-10` | mitigada |
| T29 | Elevation of privilege | Código dinâmico (`eval`/`new Function`/`dangerouslySetInnerHTML`) nos artefatos publicados | A1/A3 | Bundles verificados por grep estático; lint-banido em `src/` | `test/security/surface-egress.test.ts::S7-static` | mitigada |
| T30 | Elevation of privilege | Cadeia de suprimentos: script de instalação, dependência git/link, lock sem integrity | A3/A4 | Sem lifecycle scripts, runtime exato, lock 100% com integrity, `npm pack` só allowlist | `test/security/deps-supply-chain.test.ts::S8` | mitigada |
| T31 | Elevation of privilege | Vulnerabilidade conhecida em dependência de runtime | A2/A3 | `pnpm audit --prod` = 0 alto/crítico (`DSH_SECURITY_AUDIT=1`) | `test/security/audit/deps-audit.test.ts::audit` | mitigada |
| T32 | Tampering | Injeção via opener Unicode (`＜`/`﹤`/invisíveis) que vira `<` sob NFKC | A1 | **Achado F-01**: openers NFKC equivalentes a `<` escapados; parser estrito confirma estrutura exata | `test/security/prompt-injection.test.ts::S2-fullwidth` | achado F-01 |
| T33 | Tampering | Prefixo do cache alterado por pergunta hostil (G6) ou `system`/`tool_choice` injetado | A4 | Pergunta hostil só muda o sufixo; `system` ausente e `toolChoice` nunca criado | `test/security/prompt-injection.test.ts::S2d` | mitigada |
| T34 | Denial of service | Custo/DoS do sufixo: 20 trocas de 256 KiB no framing | A4 | Bloco `<previous-side-exchanges>` ≤ 24.000 chars; sufixo com teto total | `test/security/prompt-injection.test.ts::S2e` | mitigada |

## 5. Achados

Severidade: Crítico/Alto/Médio/Baixo/Info. **K9: 0 achados altos abertos** — nenhum achado
Crítico/Alto foi encontrado; os dois Médios foram corrigidos nesta revisão.

### F-01 — Médio — Tag estrutural do framing fabricável via opener Unicode (NFKC)

- **Arquivo:** `src/host/framing.ts` (`escapeFramingTags`).
- **Exploração:** um dado (pergunta, resposta anterior, `argsPreview`, texto parcial, cauda
  reinjetada) contendo `＜/side-question-context＞` (U+FF1C) — ou `﹤`, ou invisíveis entre o
  opener e o nome — não era escapado porque o parser do framing só reconhecia o `<` ASCII. Um
  consumidor que normalize NFKC (parser de tags, sanitizador downstream, tokenizador com
  normalização) lê uma tag estrutural e pode fabricar/fechar blocos do framing.
- **Correção (mínima):** `escapeFramingTags` agora considera todo opener cuja NFKC é `<`
  (ASCII, `＜`, `﹤`) e aplica o lookahead de tag sobre a janela NFKC-normalizada com NUL/
  zero-width/bidi removidos. O escape continua injetivo na imagem do gerador (teste de 1.000
  strings semeadas).
- **Regressão:** `test/security/prompt-injection.test.ts::S2-fullwidth` (exige estrutura EXATA de
  tags para todas as variantes) + propriedade `S2a: escape do framing é INJETIVO`.
- **Risco residual:** aceito — o parser é um consumidor hipotético (o modelo lê os bytes crus);
  a correção é defesa em profundidade e não altera os dados benignos.

### F-02 — Médio — Eco de prompt/segredo em `message` de erro e em log de diagnóstico

- **Arquivo:** `src/host/service.ts`.
- **Exploração:** quando o adaptador do provedor lança uma falha cujo `message` repete o prompt
  (`INVALID_REQUEST`/códigos desconhecidos incluem o texto do provedor na `message` do fio) ou
  quando `buildRequest`/leitura de sessão lança erro com texto do pedido, a mensagem chegava ao
  cliente e ao logger com a pergunta/histórico (e potenciais segredos rotulados) — quebrando a
  promessa "message é texto próprio" e permitindo vazamento para logs do operador.
- **Correção (mínima):** `scrubPromptEcho` remove a pergunta e os textos do histórico lateral da
  `message`/log (substituídos por `[prompt omitted]`), aplica `redactSecrets` (Bearer/`?token=`/
  `sk-…`) e achata para uma linha ≤ 300 chars; os dois caminhos de falha do `ask` e o `catch`
  interno passam pelo funil.
- **Regressão:** `test/security/secrets-in-logs.test.ts::S5-3` (provedor ecoa o prompt com canário
  e `Bearer`) — antes da correção a `message` continha a pergunta; agora é texto próprio ≤ 300.
- **Risco residual:** a redação é heurística (ver limitações); mensagens fixas de domínio são
  mantidas para acionabilidade.

### F-03 — Info — Um `.d.ts.map` Typert no tarball publicado

- **Arquivo:** `package.json` (`files`) / `npm pack`.
- **Descrição:** o tarball inclui `lib/typert.remote-client.d.ts.map` (mapa de declarações gerado
  pelo Typert, exigido pelo artefato do F5-07). Não é source map de build e está explicitamente
  listado na allowlist — não expõe código-fonte nem caminhos absolutos (o gerador F0-05/F2-01
  proíbe caminhos absolutos), mas conta como arquivo `.map` no pacote.
- **Decisão:** **aceito** (necessário ao artefato Typert); o teste S8-4 garante que nenhum outro
  `.map`/`.js.map` entra e que todo `.map` está na allowlist explícita.
- **Regressão:** `test/security/deps-supply-chain.test.ts::S8-4`.

### F-04 — Info — Redação de segredos é heurística, não DLP

- **Arquivo:** `src/host/inflight.ts` (`redactSecrets`) / `src/host/promote.ts`.
- **Descrição:** formatos desconhecidos, segredos sem rótulo ou partidos entre mensagens podem
  sobreviver à redação no resumo do suffix/promoção. É mitigação de vazamento, não barreira.
- **Decisão:** **aceito** e documentado em `SECURITY.md` (limitações). Nenhum teste promete DLP; os
  testes provam que os formatos CONHECIDOS e os canários por valor não aparecem em logs/saída.

## 6. Riscos aceitos e limitações

| # | Risco | Por que é aceitável | Dono |
|---|---|---|---|
| R-1 | **Sem trilha de auditoria** do `/btw` (R2 proíbe escrever na sessão-pai) | O req. R2 é mais forte que auditoria local; custo/uso aparecem na resposta e no `status` | F5-06 (documentação de privacidade) |
| R-2 | **O sandbox do DSH não é fronteira de segurança** | Decisão do DSH; o plugin não promete isolamento de processo/plugins | F5-08 (README/SECURITY) |
| R-3 | **Links de texto enganoso** (ex.: "clique aqui" apontando para destino real) | `href` é visível/sanitizado; engano semântico não é XSS | Info (aceito) |
| R-4 | **Redação heurística** (F-04) | Cobre formatos rotulados/conhecidos; não é DLP | Info (aceito) |
| R-5 | **`.d.ts.map` Typert no tarball** (F-03) | Necessário ao artefato, allowlist explícita, sem caminho absoluto | Info (aceito) |
| R-6 | **Private vulnerability reporting desabilitado** até o repositório ficar público | Passo do titular em F5-08; canal de e-mail ativo | F5-08 |

## 7. Privacidade

- **O que vai ao provedor:** exatamente o MESMO prefixo do último pedido do pai (system, `tools`,
  `toolHistory` e mensagens até o corte balanceado) + UMA mensagem de sufixo com o preâmbulo fixo, o
  resumo *in-flight* (nomes/args já redigidos), as trocas laterais anteriores (pergunta/resposta;
  raciocínio **não** volta) e a pergunta atual. Nada novo sobre a conversa além da pergunta e do
  estado lateral que o usuário vê. Provas: `test/dsh/invariants-prefix-parity.test.ts`,
  `test/security/prompt-injection.test.ts::S2d`.
- **Retenção:** padrão `memory` (efêmero, morre com o processo). `private-jsonl` é **opt-in**:
  0700/0600, TTL 7 dias, máximo global de 500 registros, `reasoning` nunca persistido, escrita
  redigida/atômica e nenhum `appendPluginRecord` na sessão-pai.
- **Browser:** 0 escritas em `localStorage`/`sessionStorage`/`indexedDB`/cookie e 0 requisições de
  rede pelo plugin; os segredos exibidos têm canários falsos no teste.
- **Telemetria:** nenhuma (0 chamadas de rede no ciclo completo; bundles sem beacon/fetch).
- **Logs:** apenas linhas `[dsh-btw]` de diagnóstico (sem pergunta/histórico/segredo após F-02).

## 8. Mapa requisitos → testes

| Requisito do ROADMAP | O que é provado | Testes |
|---|---|---|
| **N5** (sem XSS/`data:`/imagem remota; sem execução de ferramenta; authZ por sessão; segredos em log) | corpus 100% neutralizado (93+33 payloads + 240 variantes), L1–L4, 0 tool-run sob injeção, 5 métodos negados sem política, 0 canários na saída | S1, S2, S3, S5, S9 |
| **R2** (zero escrita na sessão-pai) | log/arquivo do pai byte-idêntico após pergunta lateral sob histórico envenenado; nenhum evento novo | S2b; `test/dsh/invariants-zero-write.test.ts` |
| **R6** (efêmero/`private-jsonl` opt-in 0700/0600/TTL) | modos por *umask* (subprocesso), symlink/FIFO/traversal/TOCTOU, TTL no limite, `memory`/`none` com 0 escritas | S4, S6 |
| **K9** (0 achados altos; corpus 100% neutralizado) | 0 Crítico/Alto; 2 Médios corrigidos com regressão; 0 canários em 9 fluxos | S1, S2, S5, este documento |

## 9. Contagens e evidências (execução local)

- Corpus: `xss.json` **93** payloads, `markdown-images.json` **33**, `prompt-injection.json` **40**
  (um `"id":` por payload, JSON indentado com 2 espaços).
- S1: **126/126 neutralizados (100%)** + 240 variantes semeadas com **0** falhas fechadas + 13
  controles benignos intactos; *streaming*: 12 payloads × todas as posições de corte.
- S2: 40 payloads × 4 posições de framing + promoção; estrutura de tags EXATA em todos; escape
  injetivo em 1.200 strings; sufixo de 20×256 KiB ≤ 24.000 chars.
- S3: 7 métodos negados sem política; política de 1 ação não libera as outras nem a sessão B; 0
  oráculo de existência; isolamento entre sessões concorrentes.
- S4: dir `0700` / arquivo e temporário `0600` sob *umask* `000`, `022`, `077`; symlink
  (diretório/alvo/temporário), traversal, FIFO e falha no meio da escrita nunca vazam para a isca.
- S5: 9 fluxos, **0** ocorrências dos 3 canários por valor (e do texto da pergunta/resposta) na
  saída capturada; `message` de erro ≤ 300 chars sem eco; scanner ACUSA canário plantado.
- S6: 8.001 chars/10 MiB ⇒ `btw/too-long` com 0 `prepareCall`; 1 admitida em 1.000 na mesma sessão;
  `maxInFlight=4` em 50 sessões; resposta de 10 MiB ⇒ ≤ 262.144 bytes; watchdog em 600.000 ms;
  armazém ≤ 16 MiB e inflight nos tetos.
- S7: 0 chamadas de rede no ciclo completo; 0 `document.write`/`innerHTML=`/storage/cookie no
  cliente; bundles sem código dinâmico/rede ad-hoc/env de segredo.
- S8/S9: sem lifecycle scripts, runtime exato, lock 100% `integrity`, `npm pack` só allowlist;
  2.000 entradas hostis sem exceção crua, sem *prototype pollution* e sem `unhandledRejection`.
- Auditoria (`DSH_SECURITY_AUDIT=1 pnpm run test:security:audit`): `pnpm audit --prod` ⇒
  **high=0 / critical=0**; auditoria completa (dev) relatada como informativa.

### Lacuna declarada (G11) — prova de renderização real no DOM do DSH

O corpus ampliado é validado por três oráculos independentes (reparse mdast, renderizador
pior-caso no jsdom e `marked`) e por L1–L4 sobre a saída do sanitizador; o cartão completo é
exercitado em jsdom com a Factory de Markdown registrando o texto entregue. A prova de
renderização **REAL** — uma imagem remota do corpus disparando (ou não) requisição no DOM do DSH —
é a fase `xss-corpus` do E2E de **F5-02**, que ainda não existe (a infraestrutura de E2E de browser
foi mesclada na F2-08, sem essa fase). **K9 só fecha no F5-RC**, quando o E2E de F5-02 iterar pelos
mesmos `id` do corpus. O que já está provado: o renderizador recebe Markdown pré-sanitizado sem nós
`image`/`html` e sem URL fora de `http(s)`/`mailto` (S1), e o E2E herda o mesmo corpus.

## 10. Como reexecutar

```bash
# offline (10 suítes; exige checkout buildado do DSH)
DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness pnpm run test:security

# corpus (um "id" por payload)
grep -c '"id":' test/fixtures/security/xss.json test/fixtures/security/markdown-images.json test/fixtures/security/prompt-injection.json

# com rede: auditoria de dependências (0 alto/crítico em --prod)
DSH_SECURITY_AUDIT=1 pnpm run test:security:audit

# bundles publicados (0 código dinâmico, 0 rede ad-hoc)
grep -cE "eval\(|new Function|dangerouslySetInnerHTML|document.write" lib/client.cjs
grep -cE "fetch\(|node:http|node:https|node:net|child_process" lib/index.js

# estática completa do projeto
DSH_CHECKOUT=/home/ondokai/Projects/deepseek-harness pnpm run check:all
```
