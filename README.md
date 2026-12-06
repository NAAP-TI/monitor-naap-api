# NAAP Monitor

Plataforma interna da assessoria contábil do Grupo NAAP, organizada pelas carteiras de prefeituras e entidades de cada grupo. A consulta ao PNCP é o primeiro módulo operacional disponível. O administrador cadastra equipes e concessões, e cada contador acompanha apenas as carteiras atribuídas à sua conta. Saiba mais nos [requisitos do produto](docs/requirements/PRODUCT_REQUIREMENTS.md).

## Estado do MVP

**Sprint 6 em andamento • monitoramento contínuo pendente.** O Docker local compila e serve os painéis React de administrador e contador. O backend FastAPI mantém autenticação, isolamento entre grupos, preferências e cache de consultas no PostgreSQL. Consulte o [inventário validado por perfil](docs/quality/FUNCIONALIDADES_POR_PERFIL.md).

| Área | Estado |
| --- | --- |
| Login, Gestão, carteiras e preferências | Implementados no MVP local, com administradores nominais e visão de equipe para o contador-líder |
| Consulta pontual ao PNCP | Integrada à fonte oficial, com paginação, filtros e releitura do cache |
| Documentos da contratação | Lista pública sob demanda com link oficial para cada documento |
| Coleta por carteira | Primeiro incremento da Sprint 5 com execução por operador, progresso por página e deduplicação |
| Agenda e atividade recente | Prévia visual com dados identificados como simulados |
| Coleta contínua, alertas, análise de editais e contratos | Planejados no roadmap |
| Homologação Ubuntu e migração para nuvem | Procedimentos documentados. Esta revisão aguarda validação no destino |

## Executar localmente

Na raiz do projeto, com PowerShell 7 e Docker em modo Linux:

```powershell
pwsh -File infrastructure/mvp/start.ps1
```

Abra o [portal local](http://127.0.0.1:8010/) e entre com uma conta provisionada. Para inicializar um volume novo com o primeiro administrador, execute o comando e defina a senha no prompt protegido:

```powershell
docker compose -p naap-monitor-mvp -f infrastructure/compose.yaml -f infrastructure/compose.mvp.yaml run --rm --no-deps accounts-admin bootstrap-admin admin.local "Administrador local"
```

[Primeiros acessos e atribuições](docs/security/PRIMEIRO_ADMIN.md) · [Roteiro de testes e apresentação](tests/README.md)

Para testar com contas, carteiras e respostas do PNCP fictícias, use o [laboratório separado no Docker Desktop](tests/local-lab/README.md).

## Arquitetura e operação

| Documento | Conteúdo |
| --- | --- |
| [Mapa da arquitetura](docs/architecture/ARCHITECTURE.md) | Diretórios, módulos, dados, dependências e fronteiras do MVP |
| [Páginas e API](docs/architecture/ROTAS.md) | Rotas, permissões, respostas e estados vazios |
| [Identidade e desempenho](docs/quality/INTERFACE.md) | Padrões das telas e critérios de medição |
| [Auditoria da revisão](docs/quality/AUDITORIA_MVP.md) | Achados, cobertura e pendências |
| [Deploy Ubuntu e Portainer](docs/operacao/DEPLOY.md) | Preparação da VM, build, migrações e publicação privada |
| [Backup e restauração](docs/operacao/BACKUP_RESTAURACAO.md) | Dump, integridade e ensaio de recuperação |
| [Migração para nuvem](docs/operacao/MIGRACAO_NUVEM.md) | Preparação, transporte, restauração, corte e reversão |
| [CI/CD da homologação](infrastructure/homolog/README.md) | Artefato, reconciliador e validação da revisão publicada |

[Índice da documentação](docs/README.md) · [Roadmap](PLANS.md) · [Segurança](SECURITY.md) · [Contribuição](CONTRIBUTING.md)
