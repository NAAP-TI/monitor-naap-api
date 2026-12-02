# Sprint 4 — Autenticação e autorização

**Status** — PROPOSED. Roteiro preliminar sujeito à autorização da fase.

## Objetivo

Controlar acesso por identidade, papel e recurso.

## Escopo

Identidade, sessões, MFA privilegiado, usuários, permissões e atribuições.

## Fora do escopo

Coleta e notificações.

## Pré-requisitos

Provedor decidido, matriz revisada e banco disponível.

## Entregáveis

Autenticação, gestão de usuários e verificações de escopo.

## Critérios de aceite

Sessão expirada é recusada e usuário sem atribuição é impedido de acessar o recurso.

## Riscos

Elevação de privilégio e sessão comprometida.

## Dependências

Sprint 3, ADR-0003.

## Testes previstos

Sessão, MFA, operações sem permissão e acesso entre municípios.

## Condições de bloqueio

Provedor ou regras de autorização indisponíveis.
