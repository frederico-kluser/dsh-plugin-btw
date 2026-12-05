# ADRs — dsh-plugin-btw

Registro das decisões de arquitetura do projeto, materializadas a partir do **ROADMAP §5.1**
(a fonte da verdade). Cada arquivo segue o formato **MADR curto**:
Status · Contexto · Decisão · Alternativas · Consequências · Regra de troca · Tarefas.

> As tarefas do ROADMAP §9 já assumem o **padrão provisório** (🟡). Se um *spike* mudar a
> decisão, o ADR é atualizado e a tarefa afetada é reaberta (ROADMAP §5, preâmbulo).
> **O ADR vigente vence o padrão provisório do ROADMAP §5.1.**

## Índice

| ADR | Decisão | Status | Tarefas afetadas |
|---|---|---|---|
| [0001](0001-nomes.md) | Nomes (repositório, pacote, comando, serviço, licença) | ✅ Aceito | F0-04 |
| [0002](0002-entrega-typert.md) | Entrega: plugin dual Host + Client; Typert Remote — **Plano A** + transporte **(b)** (`start` unário + `watch` em stream + `cancel`) | ✅ Aceito (F0-07) | F2-01, F2-02, F2-06, F3-01, F5-07 |
| [0003](0003-pedido-cache-safe.md) | Pedido lateral = espelho do pedido do loop (cache-safe); `maxTokens` 1536, effort herdado | ✅ Aceito (confirmado na F0-09) | F1-03, F1-07, F1-09, F1-10 |
| [0004](0004-session-id.md) | Política de `sessionId` — **D1 (omitir)**; V1 proibida; D0 só com `registerExclusion` e Δ ≥ 5 p.p. | ✅ Aceito (F0-08 + F0-09/F0-GATE) | F1-01, F1-07, F1-09, F5-01 |
| [0005](0005-sem-ferramentas.md) | Sem ferramentas = bloqueio no Host; abortar no 1.º `tool-call-delta` (sem `tool_choice:none`) | ✅ Aceito (Q4 fechada na F0-09) | F1-07, F1-09, F4-02 |
| [0006](0006-enquadramento-sufixo.md) | Enquadramento do sufixo — **D0 (`append`)**; D1 disponível na config | ✅ Aceito (F0-09) | F1-03, F1-06, F1-07, F1-09 |
| [0007](0007-superficies-ui.md) | Superfícies de UI — cartão no `conversation.input.dock` + expandido **sidebar float** | ✅ Aceito (F0-10) | F2-02, F2-04, F2-05 |
| [0008](0008-turno-aberto.md) | Turno aberto | ✅ Aceito | F1-02, F1-04 |
| [0009](0009-estado-e-superficies.md) | Estado e superfícies não-web | ✅ Aceito | F3-01/02, F4-01 |
| [0010](0010-promocao.md) | Promoção `f` | ✅ Aceito (+Q13/Q15) | F3-04/05 |
| [0011](0011-compat-dependencias.md) | Compatibilidade e dependências | ✅ Aceito | F0-04/05, F1-01, F4-04 |
| [0012](0012-testes.md) | Estratégia de testes | ✅ Aceito | F0-04, F1-06, F5-01/02/03 |
| [0013](0013-distribuicao.md) | Distribuição | ✅ Aceito | F5-06/07/08 |
| [0014](0014-seguranca.md) | Segurança e privacidade | ✅ Aceito | F2-04/07, F3-02, F5-04 |
| [0015](0015-ambiente.md) | Ambiente de validação | ✅ Aceito | F0-03/06 |

## Como adicionar um ADR

1. Copie [`0000-template.md`](0000-template.md) para `NNNN-<slug>.md` com o próximo número livre.
2. Preencha as seções; o **Contexto** e a **Decisão** devem citar os requisitos/restrições do ROADMAP.
3. Registre a **Regra de troca** quando a decisão for provisória ou depender de medição.
4. Atualize a tabela acima e, se a decisão substituir outra, marque a antiga como
   `Substituído por ADR-NNNN` e reabra as tarefas afetadas.
5. Nomes de arquivo dos ADRs 0001–0015 são **fixos** — tarefas F0-07/08/09/10 os atualizam
   (0002 / 0004 / 0003+0005+0006 / 0007); não renomeie.
