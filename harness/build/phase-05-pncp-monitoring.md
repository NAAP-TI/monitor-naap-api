# Sprint 5 — Motor de monitoramento

**Status** — IN_PROGRESS. O Product Owner autorizou o início em 05/12/2026 com a instrução “Pode seguir para a próxima fase”. O aceite formal das Sprints 4 e 5 segue pendente.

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

## Primeiro incremento

O coletor reaproveita o cliente de consulta do MVP e as tabelas de carteira da Sprint 3. O operador executa a coleta para um grupo e um CNPJ cadastrado com monitoramento habilitado. O banco permite habilitar o mesmo CNPJ em apenas um grupo por vez. A consulta pontual do painel tem seu próprio fluxo e cache.

| Tarefa | Trabalho | Evidência esperada |
| --- | --- | --- |
| S5-01 | Registrar execução, janela, modalidade, CNPJ e próxima página, com acesso isolado pelo tenant do grupo. | A migração 0007 e o teste PostgreSQL verificam o escopo do checkpoint e a habilitação única por CNPJ. |
| S5-02 | Coletar páginas de publicação com os filtros verificados do PNCP e validar o CNPJ devolvido. Persistir contratação e checkpoint na mesma transação. | A verificação exercita deduplicação, recusa de CNPJ fora do escopo e rollback da página. A execução com PNCP real confirma publicações gravadas. |
| S5-03 | Retomar a execução de uma página malsucedida e permitir nova consulta de uma janela concluída. | Os cenários controlados verificam retomada na página 2, bloqueio de execução simultânea na mesma janela e reconsulta sem duplicação. |
| S5-04 | Revisar a execução manual na homologação e decidir frequência, limites e mecanismo de agendamento. | A ativação contínua depende do resultado da homologação e da decisão de processamento assíncrono. |

A fonte de identidade para o recorte inicial é o `numeroControlePNCP` observado na [validação do PNCP](../../docs/integrations/PNCP_VALIDATION.md). A chave do banco é `(tenant_id, pncp_control)`. O [guia de deploy](../../docs/operacao/DEPLOY.md#coleta-sob-demanda) documenta o piloto manual e o [registro de execução](../build-log.md) guarda as evidências.

A S5-04 depende do piloto no Ubuntu, de uma credencial dedicada para execução contínua e da validação da frequência e do limite operacional de tráfego. A reconciliação de alterações e a estabilidade da paginação em janelas móveis também seguem pendentes.

## Condições de bloqueio

Contrato externo incompleto ou chave de deduplicação sem evidência.
