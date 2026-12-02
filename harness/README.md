# Harness de desenvolvimento

O [estado atual](context/CURRENT_STATE.md) registra a fase autorizada e a próxima ação. Consulte o [contexto do projeto](context/PROJECT_CONTEXT.md), o [domínio](context/DOMAIN_CONTEXT.md), as [restrições](context/CONSTRAINTS.md) e as [questões abertas](context/OPEN_QUESTIONS.md).

Os roteiros em [PLANS.md](../PLANS.md) definem limites e aceites por fase. Registre comandos, evidências, pendências e resultados no [build log](build-log.md). Use as listas de [revisão](code_review/REVIEW_CHECKLIST.md) e [segurança](code_review/SECURITY_CHECKLIST.md) antes de entregar.

## Recuperação de contexto

Confirme raiz, branch, alterações locais, commits e estado real de código e testes. Leia os cinco documentos de contexto, o build log, a fase atual, os ADRs e os requisitos pertinentes. Identifique a última sprint com aceite registrado, decisões abertas e próxima atividade autorizada. Registre divergências e investigue antes de editar.

## Registro de tarefas e entregas

Cada tarefa tem ID, objetivo, dependências, escopo, arquivos, aceite, testes, riscos e status. As fases e tarefas usam NOT_STARTED, PLANNING, IN_PROGRESS, TESTING, REVIEWING, READY_FOR_REVIEW, CHANGES_REQUESTED, APPROVED ou BLOCKED. Guarde a evidência de autorização e a decisão do Product Owner separadamente.

Ao concluir uma tarefa, atualize estado, build log e documentos afetados. Registre resultados e limitações, achados de revisão, escopo de segurança, critérios com evidência e sugestão de commit. Se houver troca de sessão, deixe o último commit relevante, arquivos afetados e próxima ação autorizada no estado atual.
