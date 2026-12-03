# Matriz preliminar de acesso

Matriz **PROPOSED**. Negação por padrão. A concessão depende de identidade ativa, papel, permissão de ação e escopo. Acesso a município exige atribuição explícita inclusive para papéis administrativos quando a ação alcança recursos municipais.

**E** indica permissão condicionada ao escopo explícito de cliente e, quando aplicável, de município. **—** indica negação. A administração pode criar cadastros no cliente atribuído. A concessão de acesso aos recursos do novo município segue ação separada e auditada.

| Ação | Administrador | Supervisor | Analista | Revisor | Consulta |
| --- | --- | --- | --- | --- | --- |
| Gestão de usuários e atribuições | E | — | — | — | — |
| Cadastro de municípios | E | E | — | — | — |
| Cadastro de CNPJs | E | E | — | — | — |
| Consulta de licitações | E | E | E | E | E |
| Consulta de documentos | E | E | E | E | E |
| Edição de análises | — | — | E | E | — |
| Aprovação de notificações | — | E | — | E | — |
| Envio de notificações | — | E | — | — | — |
| Gestão de regras | E | E | — | — | — |
| Consulta de auditoria | E | E | — | — | — |
| Configurações operacionais | E | E | — | — | — |

O worker usa identidade de serviço dedicada e revalida o vínculo do destinatário com a carteira no mesmo tenant. Alertas factuais oficiais podem ser enviados automaticamente. Mensagens com análise ou recomendação exigem aprovação humana da versão e do destino. Alterações de papel, atribuição, decisão, versionamento e envio geram trilha auditável. A autorização também abrange downloads, exportações, pesquisas e processos de fundo.

**PENDING** — decidir se um analista pode aprovar a própria análise. A política inicial nega autoaprovação, inclusive por acúmulo de papéis, até decisão do Product Owner.

No MVP, a consulta pontual ao PNCP está disponível dentro do perfil para contas com sessão válida. A consulta utiliza dados oficiais de acesso público. As carteiras continuam limitadas às atribuições de cada conta. Cada pessoa mantém suas próprias preferências de avisos, com registro de alteração associado à conta e ao tenant.
