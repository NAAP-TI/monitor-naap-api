# Questões abertas

Todos os itens estão **PENDING**.

| Questão | Impacto no planejamento |
| --- | --- |
| Quantos municípios e CNPJs compõem a carteira inicial? | Capacidade de coleta e escopo de acesso |
| Qual volume de contratações e documentos é esperado, inclusive picos? | Dimensionamento e testes de carga |
| Qual infraestrutura está disponível? | Ambientes, capacidade e recuperação |
| Qual provedor de IA poderá ser usado e em quais condições de tratamento? | Integração, privacidade e qualidade |
| Qual orçamento de processamento por mês e por carteira? | Limites, priorização e alarmes |
| Quais prazos e regras de retenção se aplicam a cada classe? | Expurgo, backups e evidências |
| Qual provedor de identidade e quais políticas de autenticação? | Sessões, MFA e provisionamento |
| Em que ordem Slack, e-mail e WhatsApp serão integrados e quem autoriza destinatários por tenant? | Provedores e fluxo de envio |
| Quem pode revisar uma análise ou recomendação? Um analista pode aprovar a própria análise? | Segregação da revisão humana |
| Que permissões diferenciam contador, líder e administração dentro de cada grupo? | Visibilidade de carteiras e atribuições |
| Quem pode criar ou remover um vínculo contador–líder e um contador pode ter mais de um líder por grupo? | Política de vínculos, auditoria e visão Minha equipe |
| Na transferência de um cliente decidida pela gestão do NAAP, quais contatos, anotações, tarefas e evidências seguem para o destino e quem pode consultar os registros anteriores? | Continuidade da assessoria, visibilidade do histórico e isolamento entre grupos |
| Quem valida normas, vigência, aplicabilidade e exceções? | Governança de regras jurídicas |
| Quais metas de serviço e recuperação são esperadas? | Critérios de carga, infraestrutura e disponibilidade |
| Qual identidade visual deve orientar o painel e os relatórios? | Projeto de interface |
| Quais fontes complementares podem ser usadas e com qual cobertura? | Estratégia de integração |
| Quem recebe relatos de segurança e solicitações relacionadas a dados pessoais? | Resposta a incidentes e atendimento |

## PNCP

| Questão | Impacto |
| --- | --- |
| Qual é a quota de requisições, o atraso observado e a janela máxima permitida por operação? | Frequência de monitoramento e dimensionamento. |
| Como a API ordena páginas em janelas móveis e como representa ajustes tardios e exclusões? | Checkpoint, replay e reconciliação. |
| Os filtros de CNPJ aceitam registros alfanuméricos em produção e como tratam órgãos sub-rogados? | Cobertura da carteira. |
| Quais GETs por recurso da API de Integração atendem consumidores públicos e quais exigem credencial? | Disponibilidade de arquivos, resultados, histórico e termos. |
| Qual é a fase responsável por resultados e homologações e qual evidência por item integra o aceite? | Rastreabilidade entre objetivo do produto, requisito e entrega. |

Evidências e lacunas específicas estão na [descoberta do PNCP](../../docs/integrations/PNCP_DISCOVERY.md).

## Lances em pregões eletrônicos

**PENDING** — Identificar o portal de disputa observado pelo Product Owner. Ele relatou lances cobertos quase imediatamente. A causa da velocidade não foi confirmada. Verificar nas fontes oficiais do portal se existe opção nativa de lance automático, integração oficial e quais controles o portal aplica. Essa descoberta é separada da consulta e do monitoramento do PNCP.
