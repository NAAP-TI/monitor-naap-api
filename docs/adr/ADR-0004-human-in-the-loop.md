# ADR-0004 — Aprovação humana antes de notificações

## Status

**PROPOSED**

## Contexto

Análises e regras podem demandar correções antes de comunicação externa.

## Problema

Vincular o que foi revisado ao conteúdo realmente enviado e evitar reutilização indevida.

## Alternativas consideradas

Envio automático, aprovação da análise sem vincular versão e aprovação explícita de versão e destino.

## Decisão proposta

Exigir aprovação de versão e destino por pessoa autorizada. Invalidar a aprovação aplicável quando houver alteração.

## Justificativa

Identidade imutável facilita conferência e impede envio de conteúdo atualizado com decisão anterior.

## Benefícios

Rastreabilidade, revisão de evidências e controle de destinatários.

## Consequências

Fila de revisão e revalidação na transição de envio. Política de autoaprovação permanece pendente.

## Riscos

Corridas entre edição e envio e retenção inadequada da decisão.

## Condições de revisão

Rever com política de segregação aprovada, mudanças de canal ou falhas nos testes de concorrência.
