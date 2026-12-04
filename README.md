# NAAP Monitor

Projeto independente para monitorar contratações públicas de uma carteira fechada de prefeituras clientes. O monitoramento planejado parte de CNPJs autorizados, reúne eventos e documentos do PNCP e encaminha evidências para análise, revisão humana e comunicação aprovada.

O repositório reúne a fundação documental, a descoberta do PNCP e a base Docker para desenvolvimento. Consulte o [estado atual](harness/context/CURRENT_STATE.md) para verificar a fase e a aprovação.

## MVP local de licitações

A homologação Ubuntu pode receber automaticamente as revisões da `main` após o CI. Veja a configuração inicial e como verificar o resultado no [guia de CI/CD](infrastructure/homolog/README.md).

Com Docker Desktop em modo Linux e PowerShell, execute na raiz do repositório.

```powershell
pwsh -File infrastructure/mvp/start.ps1
```

Abra [NAAP Monitor](http://127.0.0.1:8010/) e entre com uma conta provisionada. Em **Meu perfil**, abra **Consulta de licitações**. Clique em **Consultar PNCP** para consultar a fonte oficial. O painel reaproveita a resposta oficial salva para os mesmos filtros. A demonstração começa com pregões eletrônicos do Maranhão de 01/12/2026. Você pode trocar datas, modalidade, UF ou CNPJ.

Para executar duas consultas reais e verificar a persistência de ambas, use o comando abaixo e informe uma conta local no prompt de credenciais.

```powershell
pwsh -File infrastructure/mvp/verify-live.ps1
```

O projeto Docker `naap-monitor-mvp` tem seu próprio volume e arquivos de segredo ignorados pelo Git. O painel escuta apenas em `127.0.0.1:8010`. Para parar a demonstração e preservar os resultados:

```powershell
docker compose -p naap-monitor-mvp -f infrastructure/compose.yaml -f infrastructure/compose.mvp.yaml down
```

Se o PostgreSQL estiver saudável e a API reportar banco indisponível após uma falha na primeira inicialização, inspecione o log do serviço PostgreSQL. O script de bootstrap roda automaticamente em volumes novos. Se o erro confirmar que o bootstrap inteiro foi revertido antes de criar o schema, corrija a causa e reaplique o script no contêiner PostgreSQL do projeto `naap-monitor-mvp` com `docker compose exec -T postgres sh /docker-entrypoint-initdb.d/01-naap-mvp.sh`, usando os mesmos argumentos `-p` e `-f` acima. Preserve o volume e as senhas de um ambiente já criado.

O [roteiro de apresentação](harness/build/mvp-pncp.md) descreve o fluxo e o escopo local.

## Perfil e carteiras

Depois de entrar, **Minhas Carteiras** exibe as prefeituras e entidades atribuídas à conta. Em **Preferências de avisos**, a pessoa escolhe novas licitações, retificações e suspensões ou prazos. As preferências são individuais e persistem entre sessões. A ativação do monitoramento e o envio de avisos seguem no roteiro das fases de monitoramento e notificações. No Docker local, o operador pode usar o mesmo serviço de administração descrito no guia Ubuntu.

```powershell
docker compose -p naap-monitor-mvp -f infrastructure/compose.yaml -f infrastructure/compose.mvp.yaml run --rm --no-deps accounts-admin --help
```

Para instalar, mover o ambiente ou provisionar acessos, consulte os guias de [deploy no Ubuntu com Compose ou Portainer](infrastructure/DEPLOY_UBUNTU_PORTAINER.md), [migração para outro servidor](infrastructure/MIGRACAO_SERVIDOR.md) e [primeiro administrador e acessos](docs/security/PRIMEIRO_ADMIN.md).

Na homologação privada, o operador cria o primeiro administrador geral com `accounts-admin bootstrap-admin`. A conta dispensa CNPJ e carteira. Após entrar em **Minhas Carteiras**, o administrador abre **Gestão** e cadastra grupos, usuários, municípios, entidades e concessões pelo navegador.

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
