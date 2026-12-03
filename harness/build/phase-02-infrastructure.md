# Sprint 2 — Infraestrutura Docker

**Status** — APPROVED pelo Product Owner em 2026-12-02. Validação no Ubuntu concluída.

## Objetivo

Estabelecer ambientes reproduzíveis.

## Escopo

Docker, redes, armazenamento, versões e pipeline inicial.

## Fora do escopo

Implantação de produção e funcionalidades de domínio.

## Pré-requisitos

Descoberta aprovada e infraestrutura de desenvolvimento autorizada em 2026-12-02. A execução requer Docker Engine autorizado e capaz de iniciar contêineres Linux.

## Entregáveis

[Compose local](../../infrastructure/compose.yaml), [inventário e procedimentos](../../infrastructure/README.md), [pipeline inicial](../../.github/workflows/infrastructure.yml) e [validação por SSH no Ubuntu](../../infrastructure/deploy-test.ps1).

## Critérios de aceite

| ID | Critério | Resultado |
| --- | --- | --- |
| S2-CA-01 | Versões da base local têm origem verificável, com imagens fixadas por digest. | PASS para PostgreSQL, Redis e ferramenta de validação. |
| S2-CA-02 | Configuração separa rede interna, volumes e segredos por serviço, sem portas publicadas. | PASS na validação estática do Compose. |
| S2-CA-03 | Ambiente novo inicializa saudável e comprova autenticação, isolamento e persistência após recriação. | PASS na nova execução interativa no Ubuntu após a correção com SCRAM. A saída final confirma persistência e limpeza. [Evidência no build log](../build-log.md). |
| S2-CA-04 | Pipeline e procedimento local documentam a execução e as limitações. | PASS na revisão estática. Execução do pipeline NOT_EXECUTED. |

## Tarefas

| ID | Objetivo e dependências | Arquivos | Aceite e teste | Risco | Status |
| --- | --- | --- | --- | --- | --- |
| S2-01 | Verificar ferramentas, host e imagens oficiais após a Sprint 1 | `infrastructure/README.md` | S2-CA-01, verificar versões e digests | Capacidade do host indisponível | READY_FOR_REVIEW |
| S2-02 | Definir serviços, rede, volumes e segredos após S2-01 | `infrastructure/compose.yaml` | S2-CA-02 e S2-CA-03, validação estática e execução no Ubuntu | Diferenças de montagem entre Windows e Linux | READY_FOR_REVIEW |
| S2-03 | Definir verificação de inicialização e persistência após S2-02 | `infrastructure/smoke-test.sh`, `infrastructure/deploy-test.ps1` e workflow | S2-CA-03 e S2-CA-04, empacotamento e execução no Ubuntu | Conectividade SSH ou Engine indisponíveis | READY_FOR_REVIEW |
| S2-04 | Revisar e registrar evidências estáticas de S2-01 a S2-03 | README, roteiro, estado e build log | S2-CA-04, revisar diff e limites | Confundir configuração válida com runtime verificado | READY_FOR_REVIEW |

## Riscos

Incompatibilidades e exposição de serviços internos.

## Dependências

Fundação da Sprint 0 e descoberta da Sprint 1. O aceite formal da Sprint 0 continua pendente. O ADR da stack, armazenamento de objetos e demais versões de runtime continuam em avaliação.

## Testes previstos

Executar o pipeline ou suas verificações em Docker Engine autorizado com projeto e segredos sintéticos. Verificar inicialização saudável, recusa de credenciais inválidas, ausência de portas no host, rede interna e persistência após recriação dos contêineres.

## Condições de bloqueio

A Sprint 2 foi aprovada. O Product Owner autorizou o [MVP local](mvp-pncp.md) como recorte para apresentação. A implementação completa da Sprint 3 segue o roteiro próprio.
