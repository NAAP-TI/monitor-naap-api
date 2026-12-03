# Sprint 3 — Banco de dados

**Status** — APPROVED. O Product Owner aceitou a Sprint 3 e autorizou o recorte da Sprint 4 em 2026-12-02.

## Objetivo

Persistir o domínio com integridade e escopo.

## Escopo

Esquema de carteiras, migração versionada, constraints de escopo e duplicidade, transações, RLS e base de auditoria.

## Fora do escopo

Coleta e UI.

## Pré-requisitos

Modelos e identificadores revisados, ambiente disponível.

## Entregáveis

Esquema inicial, trilha de migrações, base de auditoria do RF-022 e documentação. Os fluxos posteriores acrescentam os eventos das operações que introduzirem. Consulte o [guia da migração](../../infrastructure/database/README.md).

## Critérios de aceite

| ID | Resultado | Evidência |
| --- | --- | --- |
| S3-CA-01 | PASS | Migração aplicada e reaplicada no PostgreSQL 17.12, com uma entrada no histórico. Colisão de papel reverte a transação de migração. |
| S3-CA-02 | PASS | Vínculos cruzados e atribuição ativa duplicada recusados. Cada tenant lê seus registros. Escrita de outro tenant e escrita sem contexto são recusadas. |
| S3-CA-03 | PASS | Escritas concorrentes da mesma chave registram um evento. Auditoria registra ator, recurso, horário, ação e resultado, com acesso de execução restrito. |
| S3-CA-04 | PASS | Backup e restauração em um segundo banco descartável do mesmo cluster preservam registros, auditoria e isolamento. |

## Riscos

Chaves externas instáveis e perda na migração.

## Dependências

Sprints 1 e 2, ADR-0003.

## Testes previstos

Migração, concorrência, constraints, backup e restauração de amostras.

## Condições de bloqueio

Identidade externa ou estratégia de escopo insuficientemente definida.
