# Estado atual

| Campo | Estado |
| --- | --- |
| Sprint | 2 — Infraestrutura Docker. READY_FOR_REVIEW. |
| Tarefas | S2-01 a S2-04 READY_FOR_REVIEW. |
| Branch ativa | `codex/02-infrastructure` |
| Último commit relevante | `2c9fb26` — encerramento da Sprint 1, publicado em `origin/codex/01-pncp-discovery`. |
| Última sprint aprovada | Sprint 1, APPROVED em 2026-12-02. |
| Última atividade concluída | Validação no Ubuntu da autenticação e da persistência após recriar os contêineres temporários. |
| Arquivos relevantes | [Compose](../../infrastructure/compose.yaml), [procedimentos](../../infrastructure/README.md), [envio por SSH](../../infrastructure/deploy-test.ps1), [teste sintético](../../infrastructure/smoke-test.sh), [roteiro Sprint 2](../build/phase-02-infrastructure.md) e [build log](../build-log.md). |
| Funcionalidades implementadas | Fundação, descoberta do PNCP e configuração Docker de desenvolvimento para PostgreSQL e Redis. |
| Funcionalidades pendentes | Schema e papéis de banco, backend, frontend, autenticação da aplicação, coletor, documentos, IA, regras, revisão, notificações e operação. |
| Resultados de testes | PASS do teste sintético no Ubuntu, conforme saída enviada pelo Product Owner. Persistência e limpeza dos recursos temporários confirmadas. Execução do workflow no GitHub permanece NOT_EXECUTED. |
| Decisões autorizadas | Aceite, commit e push da Sprint 1 e início da Sprint 2 em 2026-12-02. |
| Decisões propostas e pendentes | Aceites das Sprints 0 e 2, cinco ADRs, armazenamento de objetos, versões de runtime restantes, matriz de acesso, metas e decisões do PNCP. |
| Riscos | Capacidade do host para workloads da aplicação e execução no GitHub Actions ainda sem evidência. |
| Bloqueios | Aceite da Sprint 2 e autorização para iniciar a Sprint 3 pendentes. |
| Próxima atividade autorizada | Revisão da entrega da Sprint 2 pelo Product Owner. |

Consulte as [restrições](CONSTRAINTS.md), as [questões abertas](OPEN_QUESTIONS.md) e a [matriz histórica da Sprint 0](../build/sprint-00-acceptance.md).
