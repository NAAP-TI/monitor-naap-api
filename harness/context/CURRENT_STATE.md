# Estado atual

| Campo | Estado |
| --- | --- |
| Fase | Sprint 4 — Login local e Minhas Carteiras. READY_FOR_REVIEW. |
| Tarefas | Sessões, escopo por conta e tenant, provisionamento e guia de deploy da [Sprint 4](../build/phase-04-authentication.md). |
| Branch ativa | `codex/mvp-pncp` |
| Último commit relevante | `73fc218` — infraestrutura e testes de fumaça, sincronizado de `origin/main`. |
| Última sprint aprovada | Sprint 3, APPROVED em 2026-12-02. |
| Última atividade concluída | Redesenho do painel de consulta, de Minhas Carteiras e da administração, validado no Chrome e ativo no Docker local. |
| Arquivos relevantes | [Banco de carteiras](../../infrastructure/database/README.md), [Sprint 4](../build/phase-04-authentication.md), [guia Ubuntu com Portainer](../../infrastructure/DEPLOY_UBUNTU_PORTAINER.md) e [build log](../build-log.md). |
| Funcionalidades implementadas | Base de carteiras e auditoria, login e sessões, provisionamento por CLI, visualização da carteira atribuída, consulta pública separada e administração temporária local de novos grupos e contadores. |
| Funcionalidades pendentes | Administração operacional, SSO, MFA privilegiado, coleta agendada, documentos, IA, revisão, notificações e implantação no VPS. |
| Resultados de testes | PASS de login, revogação, expiração, isolamento de tenant e conta, Compose gerado e saúde do Docker local. |
| Decisões autorizadas | Aceite da Sprint 3 e recorte Sprint 4 com autenticação, Minhas Carteiras e documentação para Ubuntu e Portainer. |
| Prioridade de produto confirmada | Monitoramento contínuo das carteiras, grupos isolados por tenant e alertas factuais automáticos por Slack, e-mail e WhatsApp. Análises e recomendações exigem revisão humana. |
| Decisões propostas e pendentes | Aceite da Sprint 0, do MVP e do recorte Sprint 4. SSO e permissões administrativas permanecem pendentes. |
| Riscos | A instalação no VPS depende dos arquivos de segredo, do volume correto e da configuração de acesso privado por SSH ou proxy HTTPS. |
| Bloqueios | O acesso administrativo local exige conta temporária ativa. A Sprint 5 depende de autorização. |
| Próxima atividade autorizada | Revisão da Sprint 4 e do procedimento de deploy pelo Product Owner. |

Consulte as [restrições](CONSTRAINTS.md), as [questões abertas](OPEN_QUESTIONS.md) e a [matriz histórica da Sprint 0](../build/sprint-00-acceptance.md).

Para retomar em outro chat, leia os [requisitos do produto](../../docs/requirements/PRODUCT_REQUIREMENTS.md). O mesmo documento registra a visão futura de checklist do contador, acompanhamento pela liderança, dashboard de evolução e possíveis premiações.
