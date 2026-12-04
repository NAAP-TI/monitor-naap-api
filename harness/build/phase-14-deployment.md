# Sprint 14 — Implantação e observabilidade

**Status** — PROPOSED. Roteiro preliminar sujeito à autorização da fase.

## Objetivo

Preparar implantação controlada, operação e recuperação.

## Escopo

HTTPS, configuração, métricas, alertas, backups e rollback.

## Fora do escopo

Deploy sem aprovação e dados de outros sistemas.

## Pré-requisitos

Infraestrutura aprovada e hardening revisado.

## Entregáveis

Procedimentos de implantação, rollback, restauração e monitoramento.

Os guias de [deploy no Ubuntu](../../infrastructure/DEPLOY_UBUNTU_PORTAINER.md) e [migração para outro servidor](../../infrastructure/MIGRACAO_SERVIDOR.md) documentam o estado do MVP. A validação de operação da Sprint 14 continua pendente.

O Product Owner solicitou CI/CD por push na `main`. O [guia de CI/CD](../../infrastructure/homolog/README.md) cobre a automação preparada para a homologação privada. Publicação em produção e aceite da Sprint 14 exigem decisão separada.

## Critérios de aceite

Equipe demonstra checagens de saúde, alertas, rollback e restauração em ambiente autorizado.

## Riscos

Falhas silenciosas e backup não restaurável.

## Dependências

Sprints 2, 12 e 13.

## Testes previstos

Smoke test, falhas simuladas, alarmes e restauração validada.

## Condições de bloqueio

Ambiente, operadores ou recuperação não validados.
