# ADR-0001 — Monólito modular

## Status

**PROPOSED**

## Contexto

Equipe e escopo iniciais requerem coordenação entre coleta, revisão e entrega.

## Problema

Manter fronteiras claras sem coordenar serviços independentes prematuramente.

## Alternativas consideradas

Microsserviços desde o início, monólito sem divisão de domínios e monólito modular.

## Decisão proposta

Organizar domínio em módulos e executar API, workers e agendador em processos separados.

## Justificativa

Centralizar consistência transacional e manter o domínio desacoplado de adaptadores.

## Benefícios

Operação simplificada e capacidade de testar domínios isolados.

## Consequências

Documentar dependências internas e definir contratos entre módulos.

## Riscos

Acoplamento por consultas diretas ou disputa de recursos.

## Condições de revisão

Rever quando isolamento operacional, carga ou equipes exigirem autonomia adicional.
