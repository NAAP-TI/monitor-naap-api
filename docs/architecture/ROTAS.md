# Inventário de páginas e da API

As rotas abaixo são registradas em `backend/mvp`. O [relatório da auditoria](../quality/AUDITORIA_MVP.md) distingue validação automatizada e inventário estático.

## Páginas e recursos

| Método e rota | Acesso e retorno | Estado vazio ou bloqueio |
| --- | --- | --- |
| `GET /` | Login HTML 200 ou 303 para o painel do perfil autenticado | Erro de login aparece no formulário |
| `GET /minhas-carteiras` | Alias 303 para `/perfil#carteiras` | A proteção é aplicada na página de destino |
| `GET /perfil` | HTML autenticado 200, contador ou perfil do administrador | 303 sem sessão. Contador sem atribuição recebe aviso e indicadores zerados |
| `GET /perfil/licitacoes` | HTML autenticado 200, consulta oficial e cache | 303 sem sessão. Exibe espera inicial, consulta vazia ou erro da fonte |
| `GET /perfil/equipe` | HTML 200 para contador-líder | 303 sem sessão e 403 para outra função. Equipe sem outras contas ativas tem estado vazio |
| `GET /gestao` | HTML 200 do administrador geral no ambiente privado | 303 sem sessão, 403 para perfil comum, 404 em origem pública. Banco sem grupos exibe métricas zeradas |
| `GET /administracao` | HTML 200 para administrador temporário no laboratório | 404 fora do modo de laboratório, 303 sem sessão e 403 para perfil sem permissão |
| `GET /static/{arquivo}` | CSS e JavaScript conhecidos | Extensões fora da lista e recursos inexistentes retornam 404 |

Agenda e fluxo de atividade da prévia ficam em `tests/fixtures/access-panel/design`. Essas telas ainda aguardam dados e regras operacionais.

## API

| Método e rota | Sucesso | Sem dados e erros relevantes |
| --- | --- | --- |
| `GET /api/saude` | 200 e `{"status":"ok"}` | 503 se falhar a conexão ou a verificação do schema |
| `GET /api/sessao` | 200 com identificador de sessão para o navegador | 401 sem sessão válida |
| `POST /api/sessao` | 204 e cookie de sessão | 401 para credencial rejeitada, 403 por origem, 422 na entrada e 429 em excesso de tentativas |
| `DELETE /api/sessao` | 204 e remoção dos cookies | Origem incompatível é recusada |
| `GET /api/minhas-carteiras` | 200 com conta, grupo e municípios. Contas de liderança retornam `team_lead: true` | `municipalities: []` é válido. 401 sem sessão |
| `GET /api/perfil/equipe` | 200 com o nome do grupo e as contas ativas e carteiras atribuídas da equipe | Grupo derivado da sessão. Exige liderança ativa e identificador do navegador. 403 sem liderança |
| `GET /api/perfil/notificacoes` | 200 com `publications`, `changes` e `deadlines` | Três valores falsos quando ainda sem registro |
| `PUT /api/perfil/notificacoes` | 200 com a configuração persistida | Exige sessão, origem e o identificador ativo do navegador |
| `GET /api/perfil/carteiras/{municipality}/anotacao` | 200 com `content` e `revision` da própria conta | `content: ""` e `revision: 0` antes da primeira gravação. Exige sessão e identificador do navegador. Use `cnpj` para entidade ou omita para concessão municipal. 404 fora da carteira ativa |
| `PUT /api/perfil/carteiras/{municipality}/anotacao` | 200 com texto e revisão persistidos | Envie texto de até 2.000 caracteres e a revisão lida. Exige sessão, origem e identificador do navegador. Texto vazio limpa a anotação. Uma revisão desatualizada retorna 409 |
| `GET /api/licitacoes` | 200 com snapshot para os mesmos filtros | `{"result":null}` é válido quando sem cache |
| `GET /api/licitacoes/documentos?control=...` | 200 com metadados dos documentos públicos da contratação | Exige sessão válida, identificador do navegador e controle PNCP. 422 por identificador inválido, 409 ou 429 em concorrência ou espera mínima, 502 ou 504 por falha da fonte |
| `POST /api/licitacoes/atualizar` | 200 com página oficial validada e persistida | `items: []` representa consulta vazia. 409 em concorrência, 429 em espera mínima, 502 em falha de origem ou resposta e 504 em timeout |
| `GET /api/gestao` | 200 com lista de grupos ou diretório para `group_id` | Lista vazia antes do primeiro grupo. Sessão de administrador geral no ambiente privado |
| `POST /api/gestao` | 204 para alterações de grupo, usuário, função operacional, município, entidade ou concessão | Conceder ou remover liderança exige o identificador do navegador. 403 por escopo ou origem, 409 em conflito ou 422 se inválido |
| `GET /api/gestao/administradores` | 200 com contas administrativas e indicador da conta atual | Sessão privada de administrador geral e identificador do navegador |
| `POST /api/gestao/administradores` | 204 para cadastro nominal ou revogação administrativa | Exige origem privada e identificador do navegador. Revogar a própria conta retorna 409 |
| `GET /api/administracao` | 200 com grupos da administração temporária | Lista vazia antes do primeiro grupo. Rotas montadas no laboratório |
| `POST /api/administracao/grupos` | 201 com grupo criado | Controlado pelo escopo da conta temporária |
| `POST /api/administracao/usuarios` | 201 com usuário criado | Controlado pelo escopo da conta temporária |

O cliente trata 204 como sucesso sem corpo. Rotas protegidas podem responder 409 quando a chave de sessão apresentada pelo navegador diverge da sessão ativa. Dados de entrada inválidos retornam 422. Falhas do PostgreSQL mapeadas pela aplicação retornam 503.
