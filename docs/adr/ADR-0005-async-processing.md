# ADR-0005 — Processamento assíncrono

## Status

**PROPOSED**

## Contexto

Coleta, download, extração, IA e entrega variam em duração e podem falhar parcialmente.

## Problema

Isolar trabalho demorado e permitir recuperação com estado verificável.

## Alternativas consideradas

Execução síncrona, agendamento externo simples ou filas com workers duráveis do ponto de vista do domínio.

## Decisão proposta

Usar Celery e Celery Beat, Redis como fila proposta e checkpoints e estados persistidos no PostgreSQL.

## Justificativa

Processos separados reduzem bloqueio da API e permitem política por tipo de tarefa.

## Benefícios

Retentativas, limites independentes e medição de atraso.

## Consequências

Projetar deduplicação, reconciliação, reentrada após falha e publicação consistente de tarefas.

## Riscos

Reentrega, execução fora de ordem e fila perdida ou saturada.

## Condições de revisão

Rever após teste de carga, requisitos de entrega, validação de recuperação e limites do broker.
