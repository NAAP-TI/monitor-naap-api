# ADR-0002 — Stack tecnológica

## Status

**PROPOSED**

## Contexto

O produto combina API web, persistência, processamento assíncrono e interface acessível.

## Problema

Selecionar base coerente para validar integrações e operar com manutenção previsível.

## Alternativas consideradas

Stack integral em TypeScript, Python no backend com frontend separado ou serviços gerenciados especializados.

## Decisão proposta

Adotar a stack de referência listada em [Arquitetura](../architecture/ARCHITECTURE.md). Fixar versões na Sprint 2.

## Justificativa

Python atende processamento documental e integração. TypeScript atende o painel. PostgreSQL concentra estado transacional.

## Benefícios

Ecossistemas de validação, testes e ferramentas compatíveis com as responsabilidades.

## Consequências

Manter matriz de compatibilidade, ciclo de suporte e avaliação de dependências.

## Riscos

Integrações incompatíveis, dependências sem manutenção e custo operacional.

## Condições de revisão

Rever após validar suporte, segurança, capacidades da equipe e infraestrutura.
