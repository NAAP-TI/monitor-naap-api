# ADR-0003 — Isolamento por cliente e município

## Status

**APPROVED** para a Sprint 3 em 2026-12-02. O Product Owner autorizou PostgreSQL compartilhado com isolamento por grupo e validação em banco separado.

## Contexto

Usuários atuam numa carteira fechada e possuem atribuições explícitas.

## Problema

Preservar fronteiras em consultas, arquivos, exports e tarefas de fundo.

## Alternativas consideradas

Banco por cliente, esquema por cliente ou banco compartilhado com escopo explícito e defesa em profundidade.

## Decisão proposta

Propor banco compartilhado com escopo por cliente e município, autorização por recurso e avaliação de políticas adicionais no banco.

## Decisão aplicada na Sprint 3

O grupo de contadores é o tenant. Município e entidade identificam recursos da carteira dentro dele. Use chaves compostas por tenant para preservar a integridade dos vínculos e regras de segurança por linha (RLS) para limitar leitura e escrita ao tenant autorizado da transação. Mantenha a consulta pública do PNCP separada dos dados internos de carteira. As permissões por contador dentro do grupo pertencem à fase de autenticação e autorização. Consulte o [schema de carteiras](../../infrastructure/database/README.md).

## Justificativa

Unificar regras de escopo, transações e operação na implantação inicial.

## Benefícios

Permissões auditáveis e operação compartilhada com limites explícitos.

## Consequências

Propagar contexto verificado para consultas e jobs. Rever proteção de storage e índices.

## Riscos

Omissões de filtro ou uso de papel administrativo fora do escopo.

## Condições de revisão

Rever diante de exigência contratual, regulatória ou quando testes de isolamento falharem.
