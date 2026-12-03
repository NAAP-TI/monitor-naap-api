# Sprint 5 — Motor de monitoramento

**Status** — PROPOSED. Roteiro preliminar sujeito à autorização da fase.

## Objetivo

Coletar e reconciliar contratações e alterações.

## Escopo

Cadastro de clientes e CNPJs, agenda, paginação, deduplicação e retomada.

## Fora do escopo

Extração documental e análise.

## Pré-requisitos

Operações e limites validados, escopo e persistência disponíveis.

## Entregáveis

Coletor, checkpoints, execução auditável e configuração de frequência.

## Critérios de aceite

Repetição não duplica contratações e retomada cobre página com falha.

## Riscos

Lacunas de publicação, limites de API e eventos fora de ordem.

## Dependências

Sprints 1 a 4.

## Testes previstos

Páginas repetidas, concorrência, falha parcial, PNCP indisponível e retomada.

## Primeiro incremento proposto

Reaproveitar o cliente de consulta do MVP e as tabelas de carteira da Sprint 3. A coleta manual será acionada pelo operador para um tenant e um CNPJ cadastrado com monitoramento habilitado. A consulta pública do painel tem seu próprio fluxo e cache.

| Tarefa | Trabalho | Evidência esperada |
| --- | --- | --- |
| S5-01 | Registrar execução, janela, modalidade, CNPJ e próxima página, com acesso isolado pelo tenant do grupo. | Uma execução não lê nem altera o checkpoint de outro tenant. |
| S5-02 | Coletar páginas de publicação com os filtros verificados do PNCP e validar o CNPJ devolvido. Persistir contratação e checkpoint na mesma transação. | Página repetida converge para as mesmas contratações. Um registro de outro CNPJ é rejeitado. |
| S5-03 | Retomar a execução de uma página malsucedida. Usar execução sintética para testar indisponibilidade e concorrência. | Após falha na página 2, a página 1 permanece gravada e a retomada começa na página 2. Duas tentativas não duplicam dados. |
| S5-04 | Revisar a execução manual na homologação e decidir frequência, limites e mecanismo de agendamento. | A ativação contínua depende do resultado da homologação e da decisão de processamento assíncrono. |

A fonte de identidade para o recorte inicial é o `numeroControlePNCP` observado na [validação do PNCP](../../docs/integrations/PNCP_VALIDATION.md). A chave atual do banco é `(tenant_id, pncp_control)`. O primeiro incremento usa publicação, com testes sintéticos em banco descartável. A reconciliação incremental, a estabilidade da paginação em janelas móveis e o limite operacional de tráfego permanecem pendentes.

## Condições de bloqueio

Contrato externo incompleto ou chave de deduplicação sem evidência.
