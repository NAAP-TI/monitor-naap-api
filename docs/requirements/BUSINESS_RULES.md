# Regras de negócio

Regras iniciais **PROPOSED**, sujeitas à confirmação do Product Owner e, quando aplicável, do responsável jurídico.

| ID | Regra |
| --- | --- |
| RN-01 | Monitorar exclusivamente CNPJs vinculados e autorizados no cliente e município correspondentes. |
| RN-02 | Restringir o acesso a dados internos ao tenant do grupo e às atribuições e permissões do usuário. |
| RN-03 | Deduplicar pelo identificador externo validado no escopo e preservar mudanças como eventos rastreáveis. |
| RN-04 | Usar PNCP e documentos oficiais como fontes primárias. A IA produz interpretação auxiliar. |
| RN-05 | Manter informações ausentes como nulas ou não localizadas. Vincular fatos extraídos a evidências. |
| RN-06 | Versionar documentos, extrações, análises, regras e decisões necessárias à reprodução. |
| RN-07 | Aplicar regras determinísticas em camada independente. Registrar fonte, vigência, versão, entradas e justificativa. |
| RN-08 | Para análise ou recomendação, aprovar conteúdo, versão e destino exatos. Alteração posterior invalida a aprovação aplicável. |
| RN-09 | Confirmar autorização no envio, registrar entregas e reconciliar estados ambíguos antes de repetir. |
| RN-10 | Manter autoaprovação bloqueada por padrão enquanto a decisão estiver pendente. |
| RN-11 | Registrar alterações de cadastro, regras, escopo, análises, aprovações e entregas em trilhas de auditoria. |
| RN-12 | Alertas de eventos oficiais puramente factuais podem sair automaticamente por Slack, e-mail e WhatsApp. Antes do envio, confirmar canal, destinatário e vínculo com a carteira no tenant autorizado. |
| RN-13 | A consulta pontual de município fora da carteira exibe dados públicos da fonte oficial e preserva os registros internos, vínculos e configurações de outras carteiras. |
