# Funcionalidades validadas por perfil

O inventário cobre a aplicação operacional testada em Docker local. A verificação no Ubuntu do escritório permanece pendente. O [roteiro do laboratório](../../tests/local-lab/README.md) lista as contas fictícias para reproduzir a navegação.

| Perfil | Disponível para uso na revisão local | Validação |
| --- | --- | --- |
| Administrador geral | Acesso privado à Gestão. Indicadores de grupos, contas ativas, cadastros, concessões e pessoas sem carteira. Filtros do diretório por grupo, pessoa e estado. Cadastro de grupos, contadores, líderes, municípios e entidades. Concessão e revogação municipal ou por entidade, desativação de usuários e remoção de liderança. Cadastro e revogação de administradores nominais, com encerramento de sessões, trilha de auditoria e proteção da última conta. Perfil administrativo e consulta ao PNCP. | Suíte HTTP descartável para alterações, permissões, auditoria, bloqueios e concorrência. Laboratório para diretório, consulta, cache e estados dos documentos. |
| Contador-líder | Meu perfil, carteira individual atribuída, anotações particulares da própria carteira, preferências de avisos e consulta ao PNCP. **Minha equipe** mostra contas ativas e as carteiras atribuídas no próprio grupo. | Resposta de equipe, escopo derivado da sessão mesmo com outro grupo na URL, negação da Gestão e de anotações alheias, retirada da liderança e consulta de documentos. |
| Contador | Meu perfil; carteira de municípios e entidades com acesso concedido; estado sem carteira; leitura e gravação de anotações particulares com proteção contra edição simultânea; preferências de novas licitações, mudanças e prazos; consulta ao PNCP. | Testes com duas contas do mesmo grupo e uma de outro grupo, escopo municipal e por entidade, revogação, anotação, conflito e preferências persistidas. |
| Administrador temporário do laboratório | Cadastro de grupos e usuários dos grupos criados pela conta, durante a validade da credencial. | Cenários de criação, isolamento entre administradores temporários, expiração e recusa da Gestão geral. |
| Operador de infraestrutura | Preparação do primeiro deploy, bootstrap do primeiro administrador, migrações, saúde e coleta manual por CNPJ habilitado, com pausa, checkpoint, retomada, replay e deduplicação. Procedimentos de deploy, backup e restauração descritos nos guias. | Docker descartável, testes do gerador em Linux, teste do coletor com dados controlados e execução real no PNCP. |

## Consulta ao PNCP e sessões

- Perfis autenticados podem consultar publicações por período, modalidade, UF e CNPJ. O portal oferece cache, paginação, busca na página, indicadores, detalhes da contratação e link para a fonte oficial. Consultar órgãos fora da carteira dá acesso aos dados públicos da fonte e preserva os dados internos do grupo.
- O detalhe da contratação exibe a lista de documentos públicos sob demanda. Cada documento aponta para o próprio PNCP. O laboratório reproduz lista com registros, vazia e indisponível. A amostra oficial retornou três documentos.
- Login, logout, bloqueio por tentativas, expiração de sessão, revogação e acesso recusado para conta desativada são exercitados pela suíte HTTP. O acesso de administrador geral depende do ambiente privado.

## Pendências de produto e operação

- **Liderança** — delegação de cadastros e edição de carteiras, vínculos individuais de supervisão e relatórios de desempenho.
- **Carteiras** — transferência entre grupos, contatos e valores estruturados, checklist, agenda operacional e indicadores de desempenho.
- **Monitoramento** — execução agendada, reconciliação de alterações e envio de notificações por Slack, e-mail e WhatsApp. As preferências já podem ser salvas.
- **Documentos** — armazenamento, quarentena, extração, OCR e análise. O portal já pode listar a fonte oficial.
- **Operação** — homologação da revisão no Ubuntu, política de recuperação administrativa, SSO, MFA e acesso externo protegido.

[Rotas e permissões](../architecture/ROTAS.md) · [Evidências de execução](../../harness/build-log.md) · [Validação da fonte PNCP](../integrations/PNCP_VALIDATION.md)
