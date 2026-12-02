# ADR-0003 — Isolamento por cliente e município

## Status

**PROPOSED**

## Contexto

Usuários atuam numa carteira fechada e possuem atribuições explícitas.

## Problema

Preservar fronteiras em consultas, arquivos, exports e tarefas de fundo.

## Alternativas consideradas

Banco por cliente, esquema por cliente ou banco compartilhado com escopo explícito e defesa em profundidade.

## Decisão proposta

Propor banco compartilhado com escopo por cliente e município, autorização por recurso e avaliação de políticas adicionais no banco.

## Justificativa

Unificar regras de escopo, transações e operação na implantação inicial.

## Benefícios

Permissões auditáveis e operação compartilhada com limites explícitos.

## Consequências

Propagar contexto verificado para consultas e jobs. Rever proteção de storage e índices.

## Riscos

Omissões de filtro ou uso de papel administrativo fora do escopo.

## Condições de revisão

Rever diante de exigência contratual, regulatória ou quando testes de isolamento falharem.
