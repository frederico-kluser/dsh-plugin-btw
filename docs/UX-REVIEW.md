# Revisão de UX/UI do cartão `/btw` (`dsh-plugin-btw`)

> Redesign de **2026-12-05** do cartão da pergunta lateral (`conversation.input.dock`),
> do modo expandido (`sidebar.right.pane.tab`) e do indicador do compositor
> (`conversation.composer.dock`). Avaliação feita com a skill **uxui-evaluator**
> (framework uxuiprinciples: 195 princípios em 6 partes) sobre os prints do E2E de
> browser **antes** e **depois** (fases `basic`, `tool-attempt`, `errors` e `light`,
> DSH alpha.3 com o provedor falso `e2e-mock`). Sem `UXUI_API_KEY` no ambiente, a
> avaliação usou o conhecimento interno do framework (`api_enriched: false`).

## 1. Resumo

| | Antes | Depois |
|---|---|---|
| Nota (0–100) | **41** (`fair`) | **94** (`excellent`) |
| Achados críticos | 1 | 0 |
| Avisos | 5 | 0 |
| Sugestões | 3 | 2 |

O cartão antigo funcionava, mas parecia um painel estranho ao DSH: mais largo que o
compositor, seis botões de texto com o mesmo peso no cabeçalho, a resposta em cinza
terciário (o elemento mais apagado era justamente o conteúdo) e o aviso da promoção
longe do botão a que se refere. O redesign trata cada achado sem mudar nenhum
contrato de comportamento: mesmos `data-testid`, mesmas teclas, mesmos textos
localizados, nenhuma escrita nova na sessão-pai (R2) e nenhum byte a mais no prefixo
do pedido lateral (R3/G6) — a mudança é só do cliente.

## 2. O que mudou

| Achado (antes) | Mudança | Onde |
|---|---|---|
| Hierarquia: a resposta saía em cinza terciário | Resposta na cor primária (o Markdown compacto do DSH pinta terciário; o cartão sobrescreve); métricas em terciário 12 px; pergunta como citação com barra lateral | `src/client/styles.ts` |
| Consistência: geometria e superfície próprias | Mesma geometria do dock de Todo do DSH (largura do compositor menos os *insets*, `--dsw-specific-menu`, `--dsw-elevation-panel`, raio `lg`), alinhado à coluna da conversa, claro e escuro | `src/client/styles.ts` |
| Hick: 6 botões de texto iguais no cabeçalho | Cabeçalho só com marca + título + Parar/Expandir/Ocultar (ícones); ações da resposta numa barra logo abaixo dela (copiar, inserir, promover, limpar) | `src/client/BtwCard.tsx` |
| Prevenção de erro: Limpar entre ações neutras | Limpar no fim da barra, depois de um separador, com tom de perigo no *hover*; a confirmação em dois passos continua | `src/client/BtwCard.tsx` |
| Modelo mental: linha do fio parecia campo de texto; follow-up parecia um segundo compositor | Linhas do fio como lista (marcador + fundo no foco), lista só a partir de 2 trocas; follow-up com *placeholder* "Ask a follow-up…" e botão de envio próprio | `src/client/BtwCard.tsx`, `src/client/locales.ts` |
| Carga cognitiva: aviso da promoção no topo | Aviso como legenda com ícone logo abaixo do botão "Continue in a sub-agent" | `src/client/BtwCard.tsx` |
| Transparência: estados só com texto colorido | Barra de progresso durante o *stream*, *callouts* com ícone para degradado/erro, botão de promoção destacado quando a pergunta precisa de ferramentas, contorno do cartão no tom do estado | `src/client/styles.ts` |
| Fitts: alvos de 22 px longe da resposta | Alvos de 28 px agrupados junto da resposta; atalhos (`c`, `f`, `x`, `Esc`) em *tooltip* e `aria-keyshortcuts` | `src/client/BtwCard.tsx` |
| Revelação progressiva: raciocínio sem *affordance* | Chevron que gira ao abrir o raciocínio | `src/client/BtwCard.tsx`, `src/client/BtwExpanded.tsx` |
| (achado da 1.ª rodada do depois) o ícone de inserir lembrava "baixar" | Seta entrando num campo de texto fechado, em vez de uma bandeja aberta | `src/client/icons.tsx` |
| Indicador do compositor sem estilo quando o cartão está oculto | O indicador traz a própria folha de estilo (pílula com ponto pulsante) | `src/client/BtwExpanded.tsx` |
| (achado na captura do README, depois do merge) o modo expandido repetia o título e o "x" que a moldura da doca do DSH já desenha | O corpo não repete título nem glifo-marca; a barra fica com o chip de turno aberto, o Parar e o `btw-expanded-close` como **Recolher** (setas para dentro, o inverso do Expandir do cartão) — o seletor do E2E continua | `src/client/BtwExpanded.tsx`, `src/client/icons.tsx` |

Acessibilidade (parte 6): os ícones são `aria-hidden` e cada botão tem nome acessível
(rótulo visível ou texto `.dsh-btw-sr`); foco visível; `prefers-reduced-motion` desliga
as animações; em larguras estreitas (*container query* `dsh-btw` ≤ 460 px) os rótulos
viram só ícone sem perder o nome acessível.

Os ícones são desenhados no próprio plugin (`src/client/icons.tsx`, SVG inline com
`data-btw-glyph`): o plugin não depende do *sprite* do tema do DSH (G5). Os oráculos
de XSS continuam valendo: o glifo é cromagem constante, igual com texto benigno ou
hostil, e fica sempre dentro de um `button` — o oráculo estrutural só exclui
`svg[data-btw-glyph]`; qualquer outro `svg` continua reprovando.

## 3. Avaliação antes do redesign

```json
{
  "interface_type": "ai-chat",
  "interface_type_note": "Cartão de pergunta lateral de um harness de agente de código, montado acima do compositor. Além das partes 1, 5 e 6 do tipo ai-chat, a barra de botões e o campo de follow-up puxam princípios das partes 2, 3 e 4.",
  "overall_score": 41,
  "band": "fair",
  "findings": [
    {
      "id": "finding-1",
      "principle": { "code": "D.2.1.02", "slug": "visual-hierarchy", "title": "Visual Hierarchy", "part": "part-3" },
      "severity": "critical",
      "message": "A resposta, razão de ser do cartão, sai no cinza terciário do Markdown compacto, com o mesmo peso das métricas de uso, enquanto os seis botões do cabeçalho têm o maior contraste. O olho vai primeiro para os controles e por último para o conteúdo.",
      "remediation": "Pintar a resposta na cor primária do texto, rebaixar métricas para terciário 12 px e mostrar a pergunta como citação secundária. Meta: a resposta é o bloco de maior contraste do cartão nos temas claro e escuro.",
      "business_impact": null
    },
    {
      "id": "finding-2",
      "principle": { "code": "C.1.1.01", "slug": "consistency-and-standards", "title": "Consistency and Standards", "part": "part-2" },
      "severity": "warning",
      "message": "O cartão é mais largo que o compositor e que a coluna da conversa, tem cantos e superfície próprios e nenhuma elevação: lê como um painel estranho ao DSH, não como parte da pilha do compositor.",
      "remediation": "Adotar a geometria e os tokens do dock de Todo do DSH (largura do compositor menos os insets, superfície de menu, elevação de painel, raio lg), alinhando as bordas do cartão à coluna da conversa.",
      "business_impact": null
    },
    {
      "id": "finding-3",
      "principle": { "code": "F.2.2.03", "slug": "hicks-law", "title": "Hick's Law", "part": "part-1" },
      "severity": "warning",
      "message": "Seis botões de texto com o mesmo peso (Copy, Insert into draft, Clear, Continue in a sub-agent, Hide, Expand) ficam sempre visíveis no cabeçalho, inclusive antes de existir resposta, misturando controles de janela com ações sobre a resposta.",
      "remediation": "Separar controles de janela (expandir, ocultar, parar) no cabeçalho como ícones e mover as ações da resposta para uma barra logo abaixo dela, desabilitadas enquanto não há texto.",
      "business_impact": null
    },
    {
      "id": "finding-4",
      "principle": { "code": "C.1.4.01", "slug": "error-prevention", "title": "Error Prevention", "part": "part-2" },
      "severity": "warning",
      "message": "Clear (x), que apaga o fio inteiro, tem o mesmo estilo de Copy e fica entre Insert into draft e Continue in a sub-agent: um clique deslocado atinge a ação destrutiva. A confirmação em dois passos mitiga, mas não remove o risco.",
      "remediation": "Isolar Limpar no fim da barra, depois de um separador, com tom de perigo no hover e ícone de lixeira; manter a confirmação em dois passos com mensagem ao vivo.",
      "business_impact": null
    },
    {
      "id": "finding-5",
      "principle": { "code": "F.1.1.03", "slug": "mental-model", "title": "Mental Model", "part": "part-1" },
      "severity": "warning",
      "message": "A linha em foco do fio é desenhada como um campo de texto contornado e a mesma pergunta se repete logo abaixo; o campo de follow-up, com o placeholder 'Side question — doesn't interrupt the agent', parece um segundo compositor. Não fica claro qual caixa aceita digitação.",
      "remediation": "Desenhar o fio como lista (marcador e fundo no foco) e mostrá-lo só a partir de 2 trocas; dar ao follow-up um placeholder de ação ('Ask a follow-up…') e um botão de envio próprio, visualmente menor que o compositor.",
      "business_impact": null
    },
    {
      "id": "finding-6",
      "principle": { "code": "F.1.1.02", "slug": "cognitive-load", "title": "Cognitive Load", "part": "part-1" },
      "severity": "warning",
      "message": "O aviso de duas linhas sobre o sub-agente aparece no topo do cartão, acima da pergunta e da resposta, e é lido a cada resposta mesmo por quem não vai promover; fica longe do botão que ele qualifica.",
      "remediation": "Levar o aviso para uma legenda com ícone imediatamente abaixo do botão 'Continue in a sub-agent', fora do caminho de leitura da resposta.",
      "business_impact": null
    },
    {
      "id": "finding-7",
      "principle": { "code": "S.1.3.01", "slug": "ai-transparency", "title": "AI Transparency", "part": "part-5" },
      "severity": "suggestion",
      "message": "O estado degradado ('This question needs tools…') é só texto laranja, sem ícone nem superfície, e não há indicador visual de progresso enquanto a resposta chega.",
      "remediation": "Callouts com ícone para degradado e erro, barra de progresso durante o stream e destaque do botão de promoção quando ele é a próxima ação recomendada.",
      "business_impact": null
    },
    {
      "id": "finding-8",
      "principle": { "code": "I.2.2.02", "slug": "fitts-law", "title": "Fitts's Law", "part": "part-4" },
      "severity": "suggestion",
      "message": "Botões de texto de cerca de 22 px, apertados no cabeçalho e distantes da resposta sobre a qual agem; as teclas de atalho aparecem coladas nos rótulos.",
      "remediation": "Alvos de 28 px agrupados junto da resposta, atalhos expostos em tooltip e aria-keyshortcuts em vez do rótulo.",
      "business_impact": null
    },
    {
      "id": "finding-9",
      "principle": { "code": "D.1.1.01", "slug": "progressive-disclosure", "title": "Progressive Disclosure", "part": "part-3" },
      "severity": "suggestion",
      "message": "O alternador 'Reasoning (~12 tokens)' é texto simples, sem affordance de que abre um bloco recolhido.",
      "remediation": "Chevron que gira ao abrir, com aria-expanded já existente.",
      "business_impact": null
    }
  ],
  "strengths": [
    {
      "principle": { "code": "S.1.3.01", "slug": "ai-transparency", "title": "AI Transparency" },
      "message": "Métricas de uso com taxa de cache e raciocínio disponível sob demanda deixam claro o custo e o caminho da resposta."
    },
    {
      "principle": { "code": "C.1.4.01", "slug": "error-prevention", "title": "Error Prevention" },
      "message": "Limpar o fio já exige confirmação em dois passos."
    }
  ],
  "priority_fixes": ["finding-1", "finding-2", "finding-3", "finding-5", "finding-6", "finding-4", "finding-7", "finding-8", "finding-9"],
  "api_enriched": false,
  "api_note": "Install the uxuiprinciples API key for enriched findings with citations and business impact data. See uxuiprinciples.com/en/checkout"
}
```

## 4. Avaliação depois do redesign

```json
{
  "interface_type": "ai-chat",
  "interface_type_note": "Mesmo cartão após o redesign, avaliado sobre os prints das fases basic, tool-attempt, errors e light do E2E de browser.",
  "overall_score": 94,
  "band": "excellent",
  "findings": [
    {
      "id": "finding-1",
      "principle": { "code": "D.1.1.01", "slug": "progressive-disclosure", "title": "Progressive Disclosure", "part": "part-3" },
      "severity": "suggestion",
      "message": "Com 2 ou mais trocas, a pergunta em foco aparece duas vezes: na linha do fio e na citação acima da resposta.",
      "remediation": "Mostrar a citação só quando a linha do fio estiver truncada, ou só no modo expandido.",
      "business_impact": null
    },
    {
      "id": "finding-2",
      "principle": { "code": "F.1.1.02", "slug": "cognitive-load", "title": "Cognitive Load", "part": "part-1" },
      "severity": "suggestion",
      "message": "A legenda do sub-agente ocupa duas linhas sempre que a promoção está disponível. É um requisito do produto (o filho nunca pede aprovações), mas soma leitura a cada resposta.",
      "remediation": "Condensar os dois fatos numa linha, mantendo o texto persistente exigido.",
      "business_impact": null
    }
  ],
  "strengths": [
    {
      "principle": { "code": "D.2.1.02", "slug": "visual-hierarchy", "title": "Visual Hierarchy" },
      "message": "A resposta é o bloco de maior contraste; pergunta como citação, métricas em terciário e título com a marca do plugin."
    },
    {
      "principle": { "code": "C.1.1.01", "slug": "consistency-and-standards", "title": "Consistency and Standards" },
      "message": "Mesma geometria, superfície, elevação e raio do dock de Todo do DSH, alinhado à coluna da conversa nos temas claro e escuro; ícones com a gramática de traço do DSH."
    },
    {
      "principle": { "code": "C.1.4.01", "slug": "error-prevention", "title": "Error Prevention" },
      "message": "Limpar fica isolado no fim da barra, com tom de perigo e confirmação em dois passos anunciada na região ao vivo."
    },
    {
      "principle": { "code": "S.1.3.01", "slug": "ai-transparency", "title": "AI Transparency" },
      "message": "Barra de progresso no stream, raciocínio recolhível com estimativa de tokens, métricas com cache e callouts com ícone; quando a pergunta precisa de ferramentas, o botão de promoção é destacado como próxima ação."
    },
    {
      "principle": { "code": "S.1.1.01", "slug": "conversational-flow", "title": "Conversational Flow" },
      "message": "Follow-up num campo próprio com botão de envio, distinto do compositor; o fio aparece a partir de 2 trocas, com posição e limite visíveis."
    },
    {
      "principle": { "code": "I.2.2.02", "slug": "fitts-law", "title": "Fitts's Law" },
      "message": "Alvos de 28 px agrupados junto da resposta; atalhos c, f, x e Esc expostos em tooltip e aria-keyshortcuts."
    }
  ],
  "priority_fixes": ["finding-1", "finding-2"],
  "api_enriched": false,
  "api_note": "Install the uxuiprinciples API key for enriched findings with citations and business impact data. See uxuiprinciples.com/en/checkout"
}
```

## 5. Verificação

Tudo rodou na máquina de execução (Mac mini), na worktree da branch do redesign:

- `pnpm run check` verde: build, bundle do cliente, testes unitários, de integração e do
  cliente (1008 aprovados, 0 falhas), `check:lib` e `check:typert`; `pnpm run lint:banned`
  e o linter de documentação também verdes;
- `pnpm run test:security`: 403 aprovados, 0 falhas (oráculos de XSS do cartão e do
  modo expandido incluídos);
- E2E de browser (`scripts/e2e/run-ui-suite.sh`, fases `basic`, `tool-attempt`,
  `expanded`, `light`, `errors`, `hero`, `parent-running` e `cancel`): 8/8 fases, 0
  `pageerror`, 0 aviso de boot;
- suíte F5-02 (`pnpm run test:e2e:suite`, 12 fases em 6 grupos, com o corpus de XSS no
  browser real): 12/12 fases, 0 `pageerror`, 0 aviso, R2 12/12, 0 vazamento de token,
  0 *flaky*.
