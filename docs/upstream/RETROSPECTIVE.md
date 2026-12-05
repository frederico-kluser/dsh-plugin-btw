# Retrospectiva — v0.1.0 (2026-12-05)

## Pontos fortes

1. Contrato de invariantes (K1–K9) definido cedo; o RC mediu em vez de prometer (K2 0,998787, K3 pass).
2. Teto de gasto e replay/mocks por padrão; o modelo real só onde era decisivo (US$ 0,0176 no K2).
3. Suíte de browser contra o DSH real pegou o que teste de unidade não pega (oráculo de XSS por chrome).
4. Gates de release automatizados (`oss-gate`, rulesets, environment, dry-run) deram segurança à publicação.

## Pontos fracos

1. O caminho de publicação por staged/npm 2FA não foi ensaiado antes; quase bloqueou o release (EOTP).
2. O bug de `dist/*.tgz` no workflow só apareceu no ensaio tardio; faltava um teste do comando com caminho relativo.
3. Dois testes de tempo (S6-5/S5-4) eram determinísticos só na máquina ociosa; corrigidos na causa, mas o custo apareceu no RC.
4. O token npm passou pelo chat por necessidade do 2FA; a higiene correta é rotacionar após o deploy.

## Backlog v0.2 (curto)

1. Configurar **trusted publishing (OIDC)** agora que o pacote existe e remover o `NPM_TOKEN` do environment.
2. Repropor os 4 rascunhos de `docs/upstream/` (decisão do titular) e atualizar a #10753 com o achado do `tool-schedule`.
3. Matriz de compatibilidade contra `dsh-v0.2.3-alpha.4` (tag já publicada) antes de alargar `engines.dsh`.
4. Nightly real: decidir instalar/religar (HITL) e fechar o monitoramento com dados semanais.
5. Telemetria opt-in de cache-hit por plugin (sem dados por padrão) para medir o ganho além do K2.
6. Snapshot tests das superfícies de cliente que usamos (`inputTriggers`, `remote`, `sidebarRight`, `shortcuts`).
7. Revisão de segurança de novo no ciclo `alpha.4` (superfícies de cliente podem mudar).
8. Uso real do `/btw` no perfil de produção pelo titular (passo HITL pendente do F5-09).
