# Changelog

## Em revisão — Sprint 4

- Minhas Carteiras com sessão local, isolamento por grupo e atribuições por contador.
- Provisionamento de contas por terminal e guia de instalação em VPS Ubuntu com Portainer.

## Em revisão — Sprint 3

- Migração PostgreSQL de carteiras, atribuições, licitações e eventos de auditoria com isolamento por tenant.
- Verificação descartável de integridade, concorrência e restauração em outro banco do mesmo cluster.

## Em revisão — MVP local de licitações

- Consulta real ao PNCP com filtros, paginação, painel e detalhes.
- Armazenamento da última resposta oficial por filtro e página em PostgreSQL.
- Inicialização local e teste de duas páginas oficiais com verificação de persistência.

## Em revisão — Sprint 2

- Base Docker local de PostgreSQL e Redis com imagens fixadas por digest, rede interna, volumes e segredos por arquivo.
- Teste de saúde, autenticação, isolamento e persistência executado com sucesso no Ubuntu via SSH. O pipeline do GitHub Actions usa o mesmo teste.

## Aprovada em 2026-12-02 — Sprint 1

- Incorporação do ciclo de desenvolvimento, evidências e aprovação à governança.
- Descoberta do PNCP com matriz de fontes, contrato OpenAPI, leituras pontuais e lacunas operacionais.
- Nova rodada de validação pública com controles de paginação, CNPJ, atualização, resposta vazia e detalhe, além de diagnóstico do acesso HTTP.

## Em revisão — Sprint 0

- Fundação documental com requisitos, arquitetura, diagramas, ADRs e governança de desenvolvimento.
- Planejamento de proteção de dados, controles de segurança, testes e aprovação humana.
- Roadmap de 16 fases, roteiro de descoberta do PNCP e configurações estáticas do repositório.
