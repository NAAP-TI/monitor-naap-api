# Modelo conceitual de dados

Modelo **PROPOSED** para orientar as decisões de persistência. Identificadores, campos e cardinalidades de origem externa permanecem **PENDING** até a descoberta do PNCP.

| Entidade | Relações e responsabilidade |
| --- | --- |
| Cliente | Delimita carteira e escopo administrativo. Tem vínculos com municípios monitorados. |
| Grupo de contadores | Fronteira de acesso dos usuários à carteira, ao histórico e às entregas. O modelo físico do tenant permanece pendente. |
| Município | Delimita recursos e atribuições dentro do cliente. Contém órgãos e vínculos monitoráveis. |
| Órgão | Pertence ao município no escopo e associa CNPJs autorizáveis. |
| CNPJ | Identificador textual ligado a um órgão e ao escopo monitorado. Mantém histórico de autorização. |
| Usuário | Identidade interna associada a papéis e atribuições explícitas. |
| Papel | Agrupa permissões de ação por categoria de recurso. |
| Permissão | Autoriza ação condicionada ao escopo efetivo e ao contexto. |
| Atribuição de município | Vínculo revogável entre usuário e município no cliente correspondente. |
| Contratação | Identidade de domínio vinculada à fonte, ao escopo e ao CNPJ observado. |
| Evento | Observação versionada de publicação, mudança, retificação, suspensão ou resultado coberto. |
| Documento | Versão de artefato oficial associada a contratação ou evento, com origem, integridade e estado. |
| Extração | Texto e localização associados à versão do documento e ao método usado. |
| Análise | Versão da interpretação com origem, entradas e estado de revisão. |
| Evidência | Referência de uma afirmação a documento, versão e localização verificável. |
| Regra | Versão de expressão determinística, fonte, vigência e aprovação jurídica. |
| Resultado de regra | Aplicação a entradas identificadas, com versão, resultado e justificativa. |
| Aprovação | Decisão humana ligada à versão exata, conteúdo, destino, revisor e vigência. |
| Notificação | Intenção de entrega vinculada ao tenant e ao destino. Referencia um evento factual oficial ou uma versão com aprovação humana. |
| Entrega | Registro de tentativa, estado, chave de idempotência e referência do canal quando disponível. |
| Contrato | Entidade vinculada à contratação quando a fonte sustentar a relação. |
| Aditivo | Versão ou evento vinculado ao contrato, com origem e efeito temporal a validar. |
| Execução de monitoramento | Janela, CNPJ, estado, checkpoint e falhas para retomada. |
| Auditoria | Registro protegido de ator, ação, recurso, escopo, horário, correlação e resultado. |

## Integridade

- Vínculos internos preservam o tenant do grupo e os escopos aplicáveis de cliente e município. Revogação de acesso afeta usos futuros, mantendo a trilha autorizada.
- CNPJs serão tratados como texto para aceitar representação numérica e alfanumérica e preservar zeros ou caracteres significativos. Normalização, formato, dígitos verificadores e aceitação pelo PNCP serão confirmados pela especificação oficial aplicável.
- A chave lógica da contratação depende de identidade externa confirmada e é única dentro do escopo estabelecido. Uma observação nova cria um evento quando representa mudança efetiva.
- Documentos, evidências, análises e regras referenciam versões identificáveis. Alterações invalidam a aprovação anterior para envio de conteúdo atualizado.
- Entregas têm identidade lógica por notificação e destino. Tentativas são preservadas com estados distinguíveis. A política de retenção definirá expurgo e preservação de auditoria.
