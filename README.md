# NAAP Monitor

Projeto independente para monitorar contratações públicas de uma carteira fechada de prefeituras clientes. O monitoramento planejado parte de CNPJs autorizados, reúne eventos e documentos do PNCP e encaminha evidências para análise, revisão humana e comunicação aprovada.

O repositório reúne a fundação documental, a descoberta do PNCP e a base Docker para desenvolvimento. Consulte o [estado atual](harness/context/CURRENT_STATE.md) para verificar a fase e a aprovação.

## MVP local de licitações

Com Docker Desktop em modo Linux e PowerShell, execute na raiz do repositório.

```powershell
pwsh -File infrastructure/mvp/start.ps1
```

Abra [NAAP Monitor](http://127.0.0.1:8010/). Clique em **Consultar PNCP** para consultar a fonte oficial. O painel usa a última resposta oficial salva quando ela estiver disponível. A consulta inicial da demonstração usa pregões eletrônicos do Maranhão de 01/12/2026. Escolha outras datas, modalidade, UF ou CNPJ conforme a necessidade.

Para executar duas consultas reais e verificar a persistência de ambas, use o comando abaixo.

```powershell
pwsh -File infrastructure/mvp/verify-live.ps1
```

O projeto Docker `naap-monitor-mvp` tem seu próprio volume e arquivos de segredo ignorados pelo Git. O painel escuta apenas em `127.0.0.1:8010`. Para parar a demonstração e preservar os resultados:

```powershell
docker compose -p naap-monitor-mvp -f infrastructure/compose.yaml -f infrastructure/compose.mvp.yaml down
```

Se o PostgreSQL estiver saudável e a API reportar banco indisponível após uma falha na primeira inicialização, inspecione o log do serviço PostgreSQL. O script de bootstrap roda automaticamente em volumes novos. Se o erro confirmar que o bootstrap inteiro foi revertido antes de criar o schema, corrija a causa e reaplique o script no contêiner PostgreSQL do projeto `naap-monitor-mvp` com `docker compose exec -T postgres sh /docker-entrypoint-initdb.d/01-naap-mvp.sh`, usando os mesmos argumentos `-p` e `-f` acima. Preserve o volume e as senhas de um ambiente já criado.

O [roteiro de apresentação](harness/build/mvp-pncp.md) descreve o fluxo e o escopo local.

## Minhas Carteiras

Depois de iniciar a stack, abra [Minhas Carteiras](http://127.0.0.1:8010/minhas-carteiras). O acesso exige uma conta provisionada e exibe as prefeituras e entidades atribuídas ao contador. No Docker local, o operador pode usar o mesmo serviço de administração descrito no guia Ubuntu, com os arquivos Compose abaixo.

```powershell
docker compose -p naap-monitor-mvp -f infrastructure/compose.yaml -f infrastructure/compose.mvp.yaml run --rm --no-deps accounts-admin --help
```

Para instalar no VPS, gerar a stack do Portainer e criar o primeiro usuário, siga o [guia Ubuntu com Portainer](infrastructure/DEPLOY_UBUNTU_PORTAINER.md).

### Administração temporária de teste no Windows

Na raiz do repositório, execute `pwsh -File infrastructure/mvp/temporary-admin.ps1` para habilitar a administração na stack local e criar uma conta que expira em 24 horas. O script informa o nome de usuário. Para copiar a senha protegida pelo Windows com a mesma conta que a gerou:

```powershell
pwsh -File infrastructure/mvp/temporary-admin.ps1 -CopyPasswordFor <usuario-temporario>
```

Entre em [Minhas Carteiras](http://127.0.0.1:8010/minhas-carteiras), abra **Administração**, crie um grupo e cadastre contadores nele. Cada grupo é um tenant isolado. A conta temporária só administra grupos que ela criou e só cria contas de contador. Os contadores podem entrar imediatamente. A leitura de carteiras exige atribuição separada pelo operador.

Para revogar antecipadamente, use `accounts-admin disable <usuario-temporario>` com a configuração Compose local. Grupos, contadores e a auditoria persistem após a expiração e podem ser administrados pelo operador via CLI. O modo de teste é desabilitado por padrão, inclusive no Portainer.

| Documento | Conteúdo |
| --- | --- |
| [GOALS.md](GOALS.md) | Objetivos e limites |
| [PLANS.md](PLANS.md) | Roadmap e roteiros |
| [Requisitos do produto](docs/requirements/PRODUCT_REQUIREMENTS.md) | Usuários, escopo e critérios de produto |
| [Arquitetura](docs/architecture/ARCHITECTURE.md) | Módulos, stack e processos |
| [Banco de carteiras](infrastructure/database/README.md) | Migração PostgreSQL e teste isolado da Sprint 3 |
| [Infraestrutura](infrastructure/README.md) | Versões, configuração local e verificações |
| [SECURITY.md](SECURITY.md) | Política de segurança |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Fluxo de contribuição |
| [Harness](harness/README.md) | Memória operacional |
