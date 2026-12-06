# Estado atual

| Campo | Estado |
| --- | --- |
| Fase | Sprint 5 — Motor de monitoramento. IN_PROGRESS. Sprint 4 — Login local e Minhas Carteiras. READY_FOR_REVIEW. |
| Tarefas | S5-01 a S5-03 da [Sprint 5](../build/phase-05-pncp-monitoring.md), com coleta manual, checkpoint por janela, retomada e deduplicação. |
| Branch de integração | `main` |
| Último commit de funcionalidade | `3999794` — painel de acessos, navegação por perfil e protótipo Minha equipe. |
| Última sprint aprovada | Sprint 3, APPROVED em 2026-12-02. |
| Última atividade concluída | Incremento de coleta manual na branch `codex/painel-operacional-identidade`, com migração 0007 e teste de publicações oficiais em banco descartável. |
| Arquivos relevantes | [Banco de carteiras](../../infrastructure/database/README.md), [Sprint 4](../build/phase-04-authentication.md), [deploy Ubuntu](../../docs/operacao/DEPLOY.md), [migração](../../docs/operacao/MIGRACAO_NUVEM.md), [primeiro administrador](../../docs/security/PRIMEIRO_ADMIN.md) e [build log](../build-log.md). |
| Funcionalidades implementadas | Login obrigatório para perfil, consulta de licitações e carteiras. Preferências individuais e anotações particulares salvas e auditadas. Administração temporária de laboratório e administrador geral na homologação privada. Coleta manual de publicações do PNCP para CNPJ habilitado pelo operador. |
| Funcionalidades pendentes | Teste do perfil refatorado no Ubuntu, recuperação de administrador, administração exposta publicamente, SSO, MFA privilegiado, coleta agendada, documentos, IA, revisão, entrega de avisos e implantação no VPS. |
| Resultados de testes | Consulte as evidências da [auditoria](../../docs/quality/AUDITORIA_MVP.md) e o [build log](../build-log.md). A migração para nuvem e a nova revisão no Ubuntu ainda aguardam execução. |
| Laboratório local | Portal autenticado com dados fictícios, PNCP simulado e prévia da liderança em Docker Desktop. O projeto tem banco e rede próprios. Consulte o [guia do laboratório](../../tests/local-lab/README.md). |
| Decisões autorizadas | Aceite da Sprint 3, recorte Sprint 4 com autenticação e gestão de carteiras, e início da Sprint 5 em 05/12/2026. |
| Direção de produto confirmada | Plataforma interna da assessoria do Grupo NAAP, organizada por carteiras. Cada cliente pertence a um grupo por vez e a gestão decide transferências. Licitações são um módulo, com consulta pontual, monitoramento e alertas. |
| Decisões propostas e pendentes | Aceite da Sprint 0, do MVP e do recorte Sprint 4. Regra de vínculo, responsável, cardinalidade e permissões de edição do contador-líder aguardam decisão do Product Owner. SSO, MFA e recuperação do administrador geral permanecem pendentes. |
| Riscos | A instalação no VPS depende dos arquivos de segredo, do volume correto e da configuração de acesso privado por SSH ou proxy HTTPS. |
| Bloqueios | O piloto da coleta no Ubuntu depende de acesso à stack privada e de um CNPJ aprovado para o grupo. A identificação do portal de disputa está pendente. |
| Próxima atividade | Validar o piloto de coleta na homologação privada e registrar o resultado para decidir frequência, limites e mecanismo de agendamento na S5-04. |
| CI/CD da homologação | Implementação local de CI por pull request e push na `main`, com pacote liberado após testes e atualização pelo Ubuntu. Testes locais e simulação passaram. A primeira execução no GitHub e a configuração inicial no Ubuntu precisam de validação. Consulte o [guia de CI/CD](../../infrastructure/homolog/README.md). |

Consulte as [restrições](CONSTRAINTS.md), as [questões abertas](OPEN_QUESTIONS.md) e a [matriz histórica da Sprint 0](../build/sprint-00-acceptance.md).

Para retomar em outro chat, leia os [requisitos do produto](../../docs/requirements/PRODUCT_REQUIREMENTS.md). O mesmo documento registra a visão futura de checklist do contador, acompanhamento pela liderança, dashboard de evolução e possíveis premiações.
