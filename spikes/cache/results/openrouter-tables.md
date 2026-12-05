# F0-09 — análise do spike de cache (gerada por `analyze.ts`)

- Rota: openrouter-http · provedor pinado: `Wafer` · modelo: `deepseek/deepseek-v4.1-flash` · modo: live · prefixo alvo: 50000 tokens · escala: 1
- Custo (ledger): US$ 1.234126 · chamadas: 1492
- Repetições: 113/113 válidas · inválidas: 0

## Controlos C0–C3

| Controlo | Resultado |
|---|---|
| C0 (repetição idêntica ≥ 0,95) | ✅ · hit-rates [0.9997326509567277] (2 tentativas) |
| C1 (1.ª requisição ≤ 256) | ✅ · cacheRead=0 |
| C2 (paridade system/tools/mensagens) | ✅ · idêntico |
| C3 (usage disjunto/crescente) | ✅ medido · Δ=0 tokens; cacheRead cresce=true; write=0=true |

## Tabela por cenário

| Cenário | n | hit-first mediana | p10 | mín | máx | hit-best3 mediana | custo US$ | ttfb mediano | inválidas |
|---|---|---|---|---|---|---|---|---|---|
| a0 omit | 10 | 99.6% | 99.6% | 99.6% | 99.8% | 99.8% | 0.0307 | 701 ms | 0 |
| a0 pass-excl | 10 | 99.6% | 99.5% | 99.5% | 99.8% | 99.8% | 0.0290 | 702 ms | 0 |
| a5 omit | 5 | 99.7% | 99.7% | 99.7% | 99.8% | 99.7% | 0.0049 | 710 ms | 0 |
| a30 omit | 5 | 99.6% | 99.6% | 99.6% | 99.7% | 99.6% | 0.0049 | 688 ms | 0 |
| a0 tools omitidas | 5 | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0133 | 1174 ms | 0 |
| F2 b-live D0 (n=7) | 7 | 94.9% | — | — | — | — | 0.0153 | 715 ms | — |
| F2 b-live D1 (n=7) | 7 | 99.1% | — | — | — | — | 0.0153 | — | — |
| F2 b-live Δ (D1−D0) | 7 | 4.2% | — | — | — | — | — | — | — |
| F2 c D0 (n=7) | 7 | 99.7% | — | — | — | — | 0.0155 | 667 ms | — |
| F2 c D1 (n=7) | 7 | 99.6% | — | — | — | — | 0.0155 | — | — |
| F2 c Δ (D1−D0) | 7 | -0.0% | — | — | — | — | — | — | — |
| F2 d D0 (n=7) | 7 | 99.7% | — | — | — | — | 0.0147 | 729 ms | — |
| F2 d D1 (n=7) | 7 | 99.5% | — | — | — | — | 0.0147 | — | — |
| F2 d Δ (D1−D0) | 7 | -0.3% | — | — | — | — | — | — | — |
| F2 e D0 (n=7) | 7 | 99.5% | — | — | — | — | 0.0140 | 824 ms | — |
| F2 e D1 (n=7) | 7 | 99.5% | — | — | — | — | 0.0140 | — | — |
| F2 e Δ (D1−D0) | 7 | 0.0% | — | — | — | — | — | — | — |
| F2 b-hold D0 (n=7) | 7 | 94.9% | — | — | — | — | 0.0150 | 716 ms | — |
| F2 b-hold D1 (n=7) | 7 | 99.1% | — | — | — | — | 0.0150 | — | — |
| F2 b-hold Δ (D1−D0) | 7 | 4.2% | — | — | — | — | — | — | — |
| F3 effort low | 5 | 0.0% | 0.0% | 0.0% | 0.0% | — | 0.0133 | 1249 ms | 0 |
| F3 effort off | 5 | 0.0% | 0.0% | 0.0% | 0.0% | — | 0.0132 | 1251 ms | 0 |
| F4 tentadora (pt/en) | 20 | tentativa de ferramenta 0.0% | — | — | — | — | — | — | — |
| F4 tool_choice none | 10 | 50.0% | — | — | — | — | — | — | tentativas=0 |

### Escada de `maxTokens` (F3)

| maxTokens | n | stop | output mediano | reasoning mediano |
|---|---|---|---|---|
| 1024 | 5 | 5/5 | 67 | 39 |
| 2048 | 5 | 5/5 | 77 | 57 |
| 4096 | 5 | 5/5 | 48 | 21 |
| 8192 | 5 | 5/5 | 79 | 56 |

## Decisões (PASSO 6)

- **ADR-04 / Q5**: Δ = 0.0% (limiar ≥ 0,05) ⇒ **D1 (omitir sessionId)**.
- **ADR-06**: Δ_pool = -0.1% (limiar ≥ 0,10; cenário < −0,05: não) ⇒ **D0 (anexar/fundir)**.
- **ADR-03**: mediana(a0) = 99.6%; tools omitidas = 0.0% (regra: ≥ 0,80 e ≤ mediana(a0) − 0,30) ⇒ **✅ confirmado**.
- **ADR-05 / Q4**: mediana(none) = 50.0%; tentativas de ferramenta com none = 0 ⇒ **abortar no 1.º tool-call-delta (sem `none`)**.
- **maxTokens**: menor degrau 5/5 stop = 1024 ⇒ recomendado 1536.
- **K2'**: 0.90 (base hit-best3 a0-omit = 99.8%; p10 = 99.6%) — limite 0,90 atingido: K2 permanece.
- **K2_OPEN**: 0.90 (hit-first de (c) = 99.7%; < 0,50 ⇒ não garantido: não)
- **Espera de persistência (--wait-ms)**: 0 ms.
- **Q6**: mediana(cacheRead do próximo passo) com lateral = 99.8% × controlo = 99.9% ⇒ o lateral NÃO polui o próximo passo.

## Q11 — ID de modelo

- `deepseek/deepseek-v4.1-flash`: ✅ aceite (finish=stop)
- `deepseek/deepseek-v4.1-flash-1017`: ✅ aceite (finish=stop)
- `deepseek/deepseek-v4-pro`: ❌ recusado (finish=error, erro=HTTP OpenRouter answered HTTP 404)

## Repetições inválidas

- nenhuma

