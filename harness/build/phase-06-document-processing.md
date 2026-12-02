# Sprint 6 — Processamento de documentos

**Status** — PROPOSED. Roteiro preliminar sujeito à autorização da fase.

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
