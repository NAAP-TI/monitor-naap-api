# Estado atual

| Campo | Estado |
| --- | --- |
| Fase | Sprint 6 — Processamento de documentos. IN_PROGRESS. A coleta manual da Sprint 5 está validada localmente e o piloto de agendamento segue pendente. |
| Tarefas | S6-01 e S6-02 da [Sprint 6](../build/phase-06-document-processing.md), com listagem de metadados e links oficiais, e [validação dos perfis](../../docs/quality/FUNCIONALIDADES_POR_PERFIL.md). |
| Branch de integração | `main` |
| Base desta rodada | `be94787` — refatoração visual, anotações, coleta sob demanda e laboratório local. |
| Última sprint aprovada | Sprint 3, APPROVED em 2026-12-02. |
| Última atividade concluída | Listagem de documentos oficiais, conta de liderança no laboratório e revalidação dos fluxos por perfil na branch `codex/painel-operacional-identidade`. |
| Arquivos relevantes | [Banco de carteiras](../../infrastructure/database/README.md), [Sprint 4](../build/phase-04-authentication.md), [deploy Ubuntu](../../docs/operacao/DEPLOY.md), [migração](../../docs/operacao/MIGRACAO_NUVEM.md), [primeiro administrador](../../docs/security/PRIMEIRO_ADMIN.md) e [build log](../build-log.md). |
| Funcionalidades implementadas | Login obrigatório para perfil, consulta de licitações e carteiras. Preferências e anotações particulares. Gestão privada com bootstrap de administrador, administradores adicionais e revogação auditada. Contador-líder com visão de equipe no mesmo grupo. Coleta manual do PNCP para CNPJ habilitado pelo operador. |
| Funcionalidades pendentes | Teste no Ubuntu, recuperação de administrador, administração exposta publicamente, SSO, MFA privilegiado, coleta agendada, armazenamento e extração documental, IA, revisão, entrega de avisos e implantação no VPS. |
| Resultados de testes | Consulte as evidências da [auditoria](../../docs/quality/AUDITORIA_MVP.md) e o [build log](../build-log.md). A migração para nuvem e a nova revisão no Ubuntu ainda aguardam execução. |
| Laboratório local | Portal autenticado com dados fictícios, PNCP simulado e prévia em Docker Desktop. A conta `teste.lider` e os cenários de documentos foram validados na estação de desenvolvimento. O projeto tem banco e rede próprios. Consulte o [guia do laboratório](../../tests/local-lab/README.md). |
| Decisões autorizadas | Aceite da Sprint 3, recorte Sprint 4 com autenticação e gestão de carteiras, início da Sprint 5 em 05/12/2026 e início da Sprint 6 com revisão dos perfis. |
| Direção de produto confirmada | Plataforma interna da assessoria do Grupo NAAP, organizada por carteiras. Cada cliente pertence a um grupo por vez e a gestão decide transferências. Licitações são um módulo, com consulta pontual, monitoramento e alertas. |
| Decisões propostas e pendentes | Aceite da Sprint 0, do MVP e do recorte Sprint 4. Regra de vínculo, responsável, cardinalidade e permissões de edição do contador-líder aguardam decisão do Product Owner. SSO, MFA e recuperação do administrador geral permanecem pendentes. |
| Riscos | A instalação no VPS depende dos arquivos de segredo, do volume correto e da configuração de acesso privado por SSH ou proxy HTTPS. |
| Bloqueios | O piloto da coleta no Ubuntu depende de acesso à stack privada e de um CNPJ aprovado para o grupo. A identificação do portal de disputa está pendente. |
| Próxima atividade | Homologar os perfis no Ubuntu e aprovar o armazenamento e o processamento controlado da S6-03. A S5-04 ainda depende do piloto privado da coleta e da definição do agendamento. |
| CI/CD da homologação | A execução do GitHub Actions para a revisão `d46ace9` passou e gerou o artefato. O serviço de atualização do Ubuntu ainda precisa ser conferido. Consulte o [guia de CI/CD](../../infrastructure/homolog/README.md). |

Consulte as [restrições](CONSTRAINTS.md), as [questões abertas](OPEN_QUESTIONS.md) e a [matriz histórica da Sprint 0](../build/sprint-00-acceptance.md).

Para retomar em outro chat, leia os [requisitos do produto](../../docs/requirements/PRODUCT_REQUIREMENTS.md). O mesmo documento registra a visão futura de checklist do contador, acompanhamento pela liderança, dashboard de evolução e possíveis premiações.
