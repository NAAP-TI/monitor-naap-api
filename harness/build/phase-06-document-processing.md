# Sprint 6 — Processamento de documentos

**Status** — IN_PROGRESS. O Product Owner autorizou a próxima sprint junto com a validação dos perfis do portal. O primeiro incremento consulta metadados públicos de documentos e apresenta links para a fonte oficial no detalhe da licitação.

## Objetivo

Preservar documentos oficiais e extrair texto com segurança.

## Escopo

Download controlado, quarentena, validação, extração e OCR se aprovado.

## Fora do escopo

Análise executiva e notificações.

## Pré-requisitos

Origem e tipo de documentos conhecidos, armazenamento autorizado.

## Entregáveis

Documentos versionados, extrações e registro de falhas.

## Critérios de aceite

Arquivo permitido gera extração rastreável e documento inválido permanece isolado.

## Riscos

PDF malformado, SSRF e exaustão de recursos.

## Dependências

Sprint 5, ADR-0005.

## Testes previstos

Documentos válidos e malformados, destino bloqueado e limites do worker.

## Condições de bloqueio

Política de download ou ambiente de processamento não aprovados.

## Primeiro incremento

| Tarefa | Entrega | Evidência |
| --- | --- | --- |
| S6-01 | Verificar o endpoint público de listagem de documentos e o formato real do PNCP. | [Amostra e contrato](../../docs/integrations/PNCP_VALIDATION.md#sprint-6--metadados-de-documentos-da-contratação). |
| S6-02 | Mostrar documentos sob demanda no detalhe da contratação, com estados vazio e indisponível. | [Rotas do portal](../../docs/architecture/ROTAS.md) e verificação por perfil no laboratório. |
| S6-03 | Definir armazenamento, quarentena, limites e política de extração. | PENDING. Depende da decisão sobre processamento assíncrono e da autorização do armazenamento. |

A etapa atual consulta apenas a lista. O servidor usa a origem fixa do PNCP, limita o tamanho e o tempo da resposta e constrói os links oficiais a partir do identificador da contratação. O portal não baixa, armazena ou extrai os anexos nesta etapa.
