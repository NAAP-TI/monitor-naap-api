# Infraestrutura local

O [Compose](compose.yaml) define PostgreSQL e Redis para desenvolvimento com dados sintéticos. Os serviços compartilham uma rede interna, não publicam portas no host e usam volumes nomeados. A conta PostgreSQL é a conta administrativa de inicialização do ambiente local. Os papéis da aplicação serão definidos na Sprint 3.

## Versões verificadas em 2026-12-02

| Componente | Referência |
| --- | --- |
| PostgreSQL | Imagem oficial `17.12-bookworm`. O projeto PostgreSQL publica suporte à série 17 até novembro de 2029. [Imagem](https://hub.docker.com/_/postgres) · [Política de versões](https://www.postgresql.org/support/versioning/) |
| Redis | Imagem oficial `8.2.11-bookworm`. [Tags oficiais](https://hub.docker.com/_/redis/tags?name=8.2.11-bookworm) · [Notas da série 8.2](https://redis.io/docs/latest/operate/oss_and_stack/stack-with-enterprise/release-notes/redisce/redisos-8.2-release-notes/) |
| Docker Compose | A configuração foi validada com o Compose `5.8.1`. O pipeline usa o Compose disponível na imagem do runner `ubuntu-24.04`. [Release](https://github.com/docker/compose/releases/tag/v5.8.1) · [Inventário do runner](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md) |

O Compose fixa o digest de cada imagem, verificado na API do Docker Hub em 2026-12-02. A seleção se aplica à base local. O [ADR da stack](../docs/adr/ADR-0002-technology-stack.md) permanece proposto, e o armazenamento de objetos tem decisão pendente.

## Preparação

Use um Docker Engine autorizado, com suporte a contêineres Linux e integração com Docker Compose. Confira o contexto ativo com `docker context show` e a disponibilidade do daemon com `docker info`. Prepare os segredos em um checkout acessível apenas ao operador. O diretório `infrastructure/secrets/` está ignorado pelo Git. Gere arquivos novos uma única vez por ambiente.

No Linux, execute na raiz do repositório.

```bash
(
  set -eu
  umask 077
  mkdir infrastructure/secrets
  openssl rand -hex 32 > infrastructure/secrets/postgres_password
  redis_password="$(openssl rand -hex 32)"
  printf 'requirepass %s\n' "$redis_password" > infrastructure/secrets/redis.conf
  chmod 0444 infrastructure/secrets/postgres_password infrastructure/secrets/redis.conf
)
```

No Windows, execute na raiz com PowerShell. O Docker precisa ter acesso à pasta do checkout.

```powershell
function New-LocalSecret {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

$directory = New-Item -ItemType Directory -Path infrastructure/secrets -ErrorAction Stop
[IO.File]::WriteAllText((Join-Path $directory.FullName 'postgres_password'), (New-LocalSecret))
[IO.File]::WriteAllText((Join-Path $directory.FullName 'redis.conf'), ('requirepass ' + (New-LocalSecret) + [char]10))
```

A permissão `0444` permite que a conta de serviço leia o arquivo montado no contêiner. No Linux, o diretório pai com modo `0700` restringe o acesso no host. No Windows, a restrição depende das permissões NTFS do checkout. O Compose monta cada segredo apenas no serviço que usa esse arquivo. [Segredos no Compose](https://docs.docker.com/compose/how-tos/use-secrets/)

## Inicialização e parada

O nome padrão `naap-monitor-local` é compartilhado por checkouts que usam o mesmo Docker Engine. Se houver mais de um ambiente nesse daemon, escolha um nome distinto por checkout com `COMPOSE_PROJECT_NAME` ou `docker compose -p <nome>`. Use o mesmo nome em todos os comandos de um ambiente para manter seus contêineres, rede e volumes associados.

```text
docker compose -f infrastructure/compose.yaml config --quiet
docker compose -f infrastructure/compose.yaml up -d --wait --wait-timeout 120
docker compose -f infrastructure/compose.yaml ps
docker compose -f infrastructure/compose.yaml down
```

`down` preserva os volumes nomeados. Na inicialização de um volume novo, o PostgreSQL aplica o segredo e configura as regras TCP de loopback com SCRAM-SHA-256. Alterar o segredo ou a regra de autenticação de um volume já inicializado exige uma alteração explícita no banco. O Redis mantém os dados em `/data` com AOF e lê a configuração de senha ao iniciar. [Opções de autenticação do initdb](https://www.postgresql.org/docs/17/app-initdb.html#APP-INITDB-OPTIONS)

O [pipeline](../.github/workflows/infrastructure.yml) e a validação no Ubuntu executam o mesmo [teste sintético](smoke-test.sh). Ele verifica saúde, isolamento, autenticação e persistência após recriar os contêineres.

## Validação no Ubuntu por SSH

Use o [script de envio](deploy-test.ps1) com PowerShell 7 e um servidor de testes autorizado.

```powershell
pwsh -File infrastructure/deploy-test.ps1 -Server usuario@host
```

Para digitar a senha quando o SSH a solicitar, execute com `-Interactive` no terminal. O modo padrão usa autenticação não interativa.

O destino também pode vir de `NAAP_DEPLOY_SERVER` ou de `.deploy.local`, arquivo ignorado pelo Git que contém apenas `usuario@host`. A chave do servidor deve estar verificada no `known_hosts` do cliente. O usuário SSH precisa já ter acesso ao socket Unix local do Docker, ao Compose e às ferramentas Bash, tar, OpenSSL e GNU coreutils.

O pacote contém apenas `compose.yaml` e `smoke-test.sh`. Ele é transmitido por SSH e conferido por SHA-256 no Ubuntu antes da extração. Os segredos sintéticos são gerados no servidor em um diretório temporário privado. O teste usa um nome de projeto exclusivo, recusa colisões e remove apenas os recursos e arquivos descartáveis dessa execução. As imagens baixadas podem permanecer no cache do Docker. Em caso de encerramento forçado do processo remoto, o identificador exibido permite localizar os recursos temporários.

A validação executa a base da Sprint 2 como ambiente temporário de teste. A publicação persistente e os procedimentos de produção serão tratados na fase de implantação. Consulte o [roteiro da Sprint 2](../harness/build/phase-02-infrastructure.md) para o estado dos testes.
