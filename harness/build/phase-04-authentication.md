# Sprint 4 — Autenticação e autorização

**Status** — READY_FOR_REVIEW no recorte autorizado de conta local e Minhas Carteiras.

## Objetivo

Controlar acesso por identidade, papel e recurso.

## Escopo

Sessões locais de contador, provisionamento pelo operador, revogação e leitura de carteiras atribuídas. O grupo e a conta são derivados da sessão. A homologação privada inclui um administrador geral inicial, sem CNPJ e carteira, com gestão de grupos, usuários, municípios, entidades e concessões. A migração 0008 acrescenta contas administrativas nominais adicionais, revogação auditada e visão de leitura da equipe para contador-líder. O laboratório possui uma conta administrativa de 24 horas restrita aos grupos que ela criar. SSO, MFA privilegiado e administração em origem pública permanecem pendentes.

## Fora do escopo

Coleta automatizada, envio de notificações e implantação no VPS de destino. A refatoração autorizada inclui o acesso autenticado à consulta pontual e o registro de preferências pessoais de avisos no perfil.

## Pré-requisitos

PostgreSQL com migração da Sprint 3, operador com acesso ao Docker e conta provisionada. O recorte atual usa identidade local.

## Entregáveis

Login, logout, comandos administrativos, tela Minhas Carteiras, [guia Ubuntu com Portainer](../../docs/operacao/DEPLOY.md) e [roteiro de primeiro administrador e acessos](../../docs/security/PRIMEIRO_ADMIN.md).

## Critérios de aceite

| ID | Estado | Evidência |
| --- | --- | --- |
| S4-CA-01 | PASS | Sessão válida, senha rejeitada, bloqueio por tentativas, expiração, logout e desativação verificados via HTTP em stack descartável. |
| S4-CA-02 | PASS | Três contadores em dois grupos. A API respeita tenant, conta e entidade, e a revogação remove a atribuição da resposta. |
| S4-CA-03 | PASS | Tela de login aberta no navegador local. A API retorna 401 sem sessão e a consulta pública permanece disponível. |
| S4-CA-04 | PASS local | Definição Portainer gerada e validada por Compose. Execução no VPS e proxy HTTPS real ficaram NOT_EXECUTED. |
| S4-CA-05 | PASS | Em Docker descartável, criação de grupos e de contas, login de contador, auditoria e isolamento entre administradores. Um contador, um grupo externo e uma sessão expirada foram recusados. |
| S4-CA-06 | PARTIAL | PostgreSQL 17.12 local e API HTTP confirmaram bootstrap único sem CNPJ, login, gestão, auditoria, isolamento da sessão privilegiada e revogação. Atualização, criação nominal e teste de navegador no Ubuntu aguardam execução interativa. |
| S4-CA-07 | PARTIAL | A API local confirmou login obrigatório na consulta e no perfil, preferências persistentes e isoladas, rejeição de sessão antiga e proteção da navegação. Atualização e navegação no Ubuntu aguardam homologação. |

## Riscos

Elevação de privilégio e sessão comprometida.

## Dependências

Sprint 3, ADR-0003.

## Testes previstos

Sessão, operações sem permissão, acesso entre grupos, acesso entre contadores do mesmo grupo e acesso por entidade. MFA será testado na etapa que o implementar.

## Condições de bloqueio

O uso local requer uma conta provisionada e um destino autorizado para o acesso. A próxima sprint depende de revisão e autorização.
