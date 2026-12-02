# Sprint 3 — Banco de dados

**Status** — PROPOSED. Roteiro preliminar sujeito à autorização da fase.

## Objetivo

Persistir o domínio com integridade e escopo.

## Escopo

Esquema, migrações, constraints, versionamento e transações.

## Fora do escopo

Coleta e UI.

## Pré-requisitos

Modelos e identificadores revisados, ambiente disponível.

## Entregáveis

Esquema inicial, trilha de migrações, base de auditoria do RF-022 e documentação. Os fluxos posteriores acrescentam os eventos das operações que introduzirem.

## Critérios de aceite

Migrações reproduzíveis e inconsistências de escopo ou duplicidade rejeitadas. A base de auditoria preserva ator, recurso, horário, ação e resultado em um evento de teste com acesso restrito.

## Riscos

Chaves externas instáveis e perda na migração.

## Dependências

Sprints 1 e 2, ADR-0003.

## Testes previstos

Migração, concorrência, constraints, backup e restauração de amostras.

## Condições de bloqueio

Identidade externa ou estratégia de escopo insuficientemente definida.
