# Fixtures do spike F0-09 — **MOCK** (bloqueio da API real)

Estes ficheiros foram gerados por `spikes/cache/fixtures.ts` a partir da execução
**offline** (`--mock --reps 1`, `llm-mock-server` local, sem rede externa e sem
custo). Todos carregam `"mode": "mock"`.

- **Não são evidência de cache real**: o mock não emula o *KV-cache*/cache-on-disk
  da DeepSeek; qualquer `hitRate: 0` aqui é o comportamento do mock.
- A matriz real está **bloqueada** (HTTP 401 na chave disponível no ambiente do
  Mac) — ver [`docs/spikes/cache-viability.md`](../../docs/spikes/cache-viability.md)
  (Resultado, Bloqueio e Reprodução).
- Conteúdo permitido (PASSO 7): `usage`, hashes de `system`/`tools`/mensagens,
  tempos, contagens e custo estimado; **nunca** prompt, texto de resposta, chave
  ou cabeçalhos de autenticação do provedor. Os `grep`/`wc` de verificação dão
  0/0/0 no doc do spike.
- Quando houver uma chave DeepSeek válida, o comando de reexecução do doc regenera
  estes ficheiros a partir da medição real (o campo `mode` passa a `live`) e o
  Mac os commitá na mesma branch (G4).
