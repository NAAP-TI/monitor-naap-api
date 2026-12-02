# Estado atual

| Campo | Estado |
| --- | --- |
| Sprint | 1 — Descoberta e validação do PNCP |
| Tarefas | S1-01, S1-02 e S1-04 prontas para revisão. S1-03 BLOCKED nos testes positivos. |
| Branch ativa | `codex/01-pncp-discovery` |
| Último commit relevante | `efb7f25` — fundação da Sprint 0, presente em `main` no início da auditoria. |
| Última atividade concluída | Mapeamento dos contratos no OpenAPI e rodada de leituras públicas pontuais. |
| Arquivos relevantes | [Descoberta](../../docs/integrations/PNCP_DISCOVERY.md), [validação](../../docs/integrations/PNCP_VALIDATION.md), [roteiro Sprint 1](../build/phase-01-pncp-discovery.md) e [build log](../build-log.md). |
| Funcionalidades implementadas | Fundação documental e configurações estáticas. |
| Funcionalidades pendentes | Backend, frontend, banco, autenticação, coletor, documentos, IA, regras, revisão, notificações e operação. |
| Resultados de testes | OpenAPI HTTP 200. Em 12 GETs de dados houve dois HTTP 400, um 403, um 502 e oito timeouts. Paginação e resposta de sucesso sem evidência. |
| Decisões autorizadas | Incorporação da governança, início da Sprint 1 e leituras públicas S1-03 autorizados em 2026-12-01. |
| Decisões propostas e pendentes | Nenhuma sprint com aprovação registrada. Aceite da Sprint 0, cinco ADRs, matriz de acesso, metas e decisões do PNCP seguem pendentes. |
| Riscos | Diferenças entre manual e OpenAPI, cobertura de alterações parciais e latência da API sem confirmação operacional positiva. |
| Bloqueios | O ambiente disponível não obteve resposta útil para validar casos positivos de listagem e paginação. |
| Próxima atividade autorizada | Revisão das evidências e confirmação positiva de S1-03 quando houver uma janela de consulta funcional. A Sprint 2 depende de aceite e autorização próprios. |

Consulte as [restrições](CONSTRAINTS.md), as [questões abertas](OPEN_QUESTIONS.md) e a [matriz histórica da Sprint 0](../build/sprint-00-acceptance.md).
