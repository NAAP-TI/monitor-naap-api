# Estado atual

| Campo | Estado |
| --- | --- |
| Fase | Sprint 4 — Login local e Minhas Carteiras. READY_FOR_REVIEW. |
| Tarefas | Sessões, escopo por conta e tenant, provisionamento e guia de deploy da [Sprint 4](../build/phase-04-authentication.md). |
| Branch de trabalho | `codex/docs-deploy-security` |
| Último commit relevante | `0a3d927` — atualizações do MVP, banco, login e frontend integradas à `main`. |
| Última sprint aprovada | Sprint 3, APPROVED em 2026-12-02. |
| Última atividade concluída | Refatoração visual do front-end local da Sprint 4, com validação de interface usando dados sintéticos. O Product Owner também confirmou o acesso inicial de administrador geral na homologação Ubuntu. |
| Arquivos relevantes | [Banco de carteiras](../../infrastructure/database/README.md), [Sprint 4](../build/phase-04-authentication.md), [deploy Ubuntu](../../infrastructure/DEPLOY_UBUNTU_PORTAINER.md), [migração](../../infrastructure/MIGRACAO_SERVIDOR.md), [primeiro administrador](../../docs/security/PRIMEIRO_ADMIN.md) e [build log](../build-log.md). |
| Funcionalidades implementadas | Login obrigatório para perfil, consulta de licitações e carteiras. Preferências individuais de avisos salvas e auditadas. Administração temporária de laboratório e administrador geral na homologação privada. |
| Funcionalidades pendentes | Teste do perfil refatorado no Ubuntu, recuperação de administrador, administração exposta publicamente, SSO, MFA privilegiado, coleta agendada, documentos, IA, revisão, entrega de avisos e implantação no VPS. |
| Resultados de testes | PASS visual e funcional com fixture para o incremento de interface. PASS anterior de migração 0005, fluxo HTTP de login, proteção do perfil e da consulta, persistência e isolamento de preferências e regressão das permissões. Consulte o [build log](../build-log.md) para os limites das evidências. |
| Decisões autorizadas | Aceite da Sprint 3 e recorte Sprint 4 com autenticação, Minhas Carteiras, documentação para Ubuntu e Portainer e primeiro administrador geral sem CNPJ, com cadastro e concessão de acesso pelo navegador. |
| Prioridade de produto confirmada | Monitoramento contínuo das carteiras, grupos isolados por tenant e alertas factuais automáticos por Slack, e-mail e WhatsApp. Análises e recomendações exigem revisão humana. |
| Decisões propostas e pendentes | Aceite da Sprint 0, do MVP e do recorte Sprint 4. SSO, MFA e recuperação do administrador geral permanecem pendentes. |
| Riscos | A instalação no VPS depende dos arquivos de segredo, do volume correto e da configuração de acesso privado por SSH ou proxy HTTPS. |
| Bloqueios | A atualização desta rodada no Ubuntu depende do SSH interativo do operador. A Sprint 5 depende de autorização. A identificação do portal de disputa está pendente. |
| Próxima atividade autorizada | Atualizar a stack privada existente e validar **Meu perfil**, carteiras, consulta, Gestão e preferências com as contas já provisionadas. |
| CI/CD da homologação | Implementação local de CI por pull request e push na `main`, com pacote liberado após testes e atualização pelo Ubuntu. Testes locais e simulação passaram. A publicação do workflow e a configuração inicial no Ubuntu seguem pendentes. Consulte o [guia de CI/CD](../../infrastructure/homolog/README.md). |

Consulte as [restrições](CONSTRAINTS.md), as [questões abertas](OPEN_QUESTIONS.md) e a [matriz histórica da Sprint 0](../build/sprint-00-acceptance.md).

Para retomar em outro chat, leia os [requisitos do produto](../../docs/requirements/PRODUCT_REQUIREMENTS.md). O mesmo documento registra a visão futura de checklist do contador, acompanhamento pela liderança, dashboard de evolução e possíveis premiações.
