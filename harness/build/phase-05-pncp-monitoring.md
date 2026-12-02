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

## Condições de bloqueio

Contrato externo incompleto ou chave de deduplicação sem evidência.
