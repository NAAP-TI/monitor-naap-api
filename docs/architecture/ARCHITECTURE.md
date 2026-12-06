# Arquitetura do NAAP Monitor

## Visão do MVP

O serviço `mvp` reúne a aplicação FastAPI, os arquivos estáticos e o bundle React. O navegador usa a mesma origem da API. O PostgreSQL guarda acessos, carteiras, preferências, auditoria e snapshots de consultas. O serviço consulta o PNCP sob demanda e grava a página validada para releitura.

```mermaid
flowchart LR
  UI["Navegador: HTML, JS e painéis React"] --> API["FastAPI: páginas, sessão, Gestão e consulta"]
  API --> PG["PostgreSQL: acesso, carteiras, auditoria e cache"]
  API --> PNCP["PNCP: publicações oficiais"]
  JOB["Coletor sob demanda"] --> PNCP
  JOB --> PG
  MIG["portfolio-migrations"] --> PG
  CLI["accounts-admin"] --> PG
```

A compilação Node/Vite ocorre em etapa própria do Dockerfile. A imagem final roda em Python com usuário sem privilégios e entrega o bundle em `/static/panels.js`. O Compose mantém PostgreSQL e Redis na rede privada, publica o painel em loopback e permite saída da aplicação ao PNCP. Redis faz parte da base de infraestrutura e está fora do caminho funcional da consulta pontual.

## Diretórios

| Área | Conteúdo e responsabilidade |
| --- | --- |
| `backend/mvp/` | API, autenticação, autorização, provisionamento, PNCP, persistência e imagem da aplicação |
| `frontend/mvp/` | Telas operacionais, navegação, sessão, formulários, estilos e consultas |
| `frontend/mvp/react/` | Componentes da Gestão e do contador, dependências fixadas e build do bundle |
| `infrastructure/` | Compose, base de serviços, guias de desenvolvimento e scripts de smoke test |
| `infrastructure/mvp/` | Inicialização do schema de cache, stack local, administração temporária e teste real do PNCP |
| `infrastructure/auth/` | Migrações de sessão, Administração e preferências, geração da stack para Portainer e suíte HTTP |
| `infrastructure/database/` | Migração de carteiras, SQL de verificação e fixtures de teste do PostgreSQL |
| `infrastructure/homolog/` | Empacotamento GitHub, validação do artefato, atualização controlada e serviço systemd |
| `tests/fixtures/access-panel/` | Servidor de dados descartáveis para testes de interface e protótipo de equipe |
| `tests/fixtures/access-panel/design/` | Prévia React dos três perfis, arte, estado em memória e exportação HTML portátil |
| `docs/` | Arquitetura, produto, integração, segurança, qualidade e operação |
| `harness/` | Estado do trabalho, roteiros de sprints, critérios e histórico de evidências |
| `harness/context/`, `harness/build/`, `harness/code_review/` | Premissas e decisões pendentes, execução das fases e listas de revisão |
| `.github/` | Workflows de infraestrutura e homologação, modelo de PR |
| Raiz | Entrada do projeto, governança, roadmap, política de segurança e configuração local |

## Backend

| Módulo | Responsabilidade |
| --- | --- |
| `app.py` | Composition root FastAPI, páginas, headers, saúde, consulta PNCP e coordenação de requisições concorrentes |
| `auth.py` | Sessões, cookies, autenticação, validação de origem e leitura de carteiras autorizadas |
| `accounts.py` | Leitura de segredos, conexões com papéis PostgreSQL, hash de senha e token |
| `general_admin.py` | Gestão privada de grupos, carteiras, liderança e administradores nominais |
| `demo_admin.py` | Administração temporária de laboratório, condicionada à configuração local |
| `notification_preferences.py` | Leitura e gravação dos três tipos de preferência por conta |
| `portfolio_notes.py` | Leitura e gravação de anotações particulares na carteira atribuída da conta |
| `provision.py` | CLI de grupos, contas, clientes, concessões, revogações e primeiro administrador |
| `pncp.py` | Validação de filtros e respostas, limites, timeout, paginação e links oficiais |
| `storage.py` | Leitura e escrita de snapshots do PNCP por filtros e página |
| `collector.py` | Coleta PNCP por CNPJ habilitado, checkpoint por janela e gravação de publicações na carteira |
| `__init__.py`, `requirements.txt`, `Dockerfile` | Pacote Python, dependências fixadas e compilação multiestágio |

## Frontend

| Arquivos | Responsabilidade |
| --- | --- |
| `login.html`, `login.js` | Entrada de conta e feedback de autenticação |
| `management.html`, `management.js` | Visão geral, filtros de pessoas, cadastros, carteiras individuais e concessões |
| `portfolio.html`, `portfolio.js` | Perfil, montagem do painel de carteiras e formulário de preferências |
| `index.html`, `dashboard.js` | Consulta pontual com classificação de resultados, paginação, filtros e detalhe da contratação |
| `admin.html`, `admin.js` | Ferramenta de laboratório para contas administrativas temporárias |
| `session.js`, `navigation.js` | Estado de sessão do navegador, logout, validação ao retornar à aba e menu por perfil |
| `styles.css` | Tipografia, cores, componentes, largura, teclado e estados de interface |
| `react/panels.jsx` | Visão geral da Gestão e carteira do contador com os dados retornados pelo backend |
| `react/package.json`, `package-lock.json`, `vite.config.js` | Dependências, compilação e nome estável do bundle |

## Infraestrutura, testes e entrega

| Arquivos | Responsabilidade |
| --- | --- |
| `compose.yaml`, `compose.mvp.yaml` | Infraestrutura base e composição do MVP, redes, volumes, segredos, migrações e perfis operacionais |
| `smoke-test.sh`, `deploy-test.ps1` | Verificação de saúde e isolamento da base Docker local ou em servidor de teste por SSH |
| `mvp/init.sh`, `start.ps1`, `temporary-admin.ps1`, `verify-live.ps1` | Bootstrap do cache, execução Windows, conta temporária de laboratório e consulta real com releitura do cache |
| `database/migrate.sql`, `migrations/0001_portfolio.sql` | Orquestração e definição inicial do modelo relacional de carteiras |
| `database/fixtures.sql`, `verify.sql`, `verify.sh`, `verify.ps1` | Cenários sintéticos e verificação isolada do PostgreSQL |
| `auth/migrate.sh`, `migrate.sql`, `general_admin.sql`, `notification_preferences.sql` | Migrações versionadas de autenticação, administração geral e preferências |
| `auth/staff_roles.sql` | Liderança por grupo, diretório da equipe e cadastro e revogação auditados de administradores gerais |
| `auth/render-portainer.py`, `verify-homolog-login.ps1` | Definição para a stack Portainer e verificação de contas autorizadas no host de homologação |
| `auth/verify.ps1`, `compose.verify.yaml`, `verify_http.py` | Stack descartável e casos positivos e negativos das operações HTTP |
| `homolog/package.sh`, `reconcile.py`, `test_reconcile.py` | Produção do artefato, validação e reconciliação da revisão e testes correspondentes |
| `homolog/install-cd.sh`, `naap-monitor-homolog-cd.*`, `update-admin.*` | Instalação do serviço e timer systemd, atualização manual e controle do rollout |
| `.github/workflows/infrastructure.yml`, `homolog.yml` | Teste de infraestrutura e regressão HTTP com publicação do artefato da `main` |
| `tests/session.test.cjs`, `fixtures/access-panel/server.cjs` | Regressão da recuperação de sessão e API sintética para ensaio visual |

## Dados e fronteiras

- `naap_portfolio` contém grupos, entidades, concessões, auditoria e versões de migração.
- O coletor roda em contêiner avulso com entrada de rede restrita e saída para o PNCP. O operador inicia o processo e o PostgreSQL aplica um papel sem login com escopo do grupo para as operações de coleta.
- `naap_auth` contém credenciais verificáveis, sessões, preferências e anotações particulares. As funções do banco validam a sessão, o escopo da concessão e a conta proprietária da anotação.
- `naap_mvp` contém snapshots de respostas públicas do PNCP. O cache é compartilhado entre sessões autenticadas por combinação de filtros e página.
- A administração geral opera em ambiente privado. Conta comum e conta temporária seguem os escopos conferidos pelo servidor e pelas funções PostgreSQL.
- O operador conserva o volume PostgreSQL e provisiona segredos fora do código. O serviço de migrações aplica as versões antes da inicialização do portal.

A arquitetura de evolução está no [roadmap](../../PLANS.md) e nos [ADRs](../adr/README.md), incluindo ingestão assíncrona, análise e entregas. O [inventário de rotas](ROTAS.md) cobre o contrato atual.
