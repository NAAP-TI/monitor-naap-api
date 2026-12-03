# Ubuntu VPS com Portainer

O procedimento usa Docker Standalone. O Portainer gerencia a stack, o painel é publicado apenas em 127.0.0.1 no host e o PostgreSQL fica em uma rede interna. Para acesso remoto, escolha um túnel SSH privado ou um proxy HTTPS no próprio host.

## 1. Preparar os arquivos no VPS

Acesse o Ubuntu por SSH e abra o checkout com a versão que inclui a Sprint 4. Confirme que o ambiente Docker Standalone escolhido no Portainer é o mesmo Docker Engine em que você opera no terminal. São necessários Docker Engine, o plugin Docker Compose, Python 3 e OpenSSL no VPS. Os caminhos do Compose serão resolvidos a partir desse checkout e precisam permanecer acessíveis ao Docker após o deploy. [Docker no Ubuntu](https://docs.docker.com/engine/install/ubuntu/) · [Plugin Compose](https://docs.docker.com/compose/install/linux/)

Se for atualizar uma stack existente, identifique antes seu nome, volume PostgreSQL e diretório de segredos. Reuse os três para preservar os dados. Faça um backup com o procedimento do ambiente antes de atualizar. Em uma instalação nova, use o nome abaixo.

```bash
export NAAP_STACK=naap-monitor-vps
export NAAP_APP_IMAGE=naap-monitor:sprint4
export NAAP_HTTP_PORT=8010
export NAAP_SECRET_DIR="$(pwd -P)/infrastructure/secrets/mvp"
```

Para usar um túnel SSH, deixe a origem vazia.

```bash
export NAAP_PUBLIC_ORIGIN=''
```

Para usar o proxy HTTPS, informe a URL externa exata, sem caminho e sem barra final. Substitua o domínio de exemplo.

```bash
export NAAP_PUBLIC_ORIGIN=https://naap.seu-dominio.com.br
```

Gere segredos apenas para arquivos ausentes em um ambiente novo. Se já existir um volume com banco inicializado, confirme onde estão os segredos correspondentes antes de continuar. O diretório protegido restringe o acesso pelo host. A leitura do arquivo dentro do contêiner funciona com o usuário da aplicação.

```bash
(
  set -eu
  umask 077
  install -d -m 0700 "$NAAP_SECRET_DIR"
  for name in postgres_password mvp_db_password auth_db_password; do
    path="$NAAP_SECRET_DIR/$name"
    if [ ! -e "$path" ]; then
      openssl rand -hex 32 > "$path"
      chmod 0444 "$path"
    fi
    test -s "$path"
  done
)
```

## 2. Construir e cadastrar a stack

Na mesma sessão SSH e na raiz do checkout, defina este atalho. Use sempre o mesmo nome para resolver a rede da stack e o volume.

```bash
naap_compose() {
  docker compose -p "$NAAP_STACK" \
    -f infrastructure/compose.yaml \
    -f infrastructure/compose.mvp.yaml "$`"
}
```

Construa a imagem no Docker Engine do VPS e gere a definição da stack. O arquivo gerado contém caminhos, nomes de serviços e origens. Os valores dos segredos permanecem nos arquivos do VPS.

```bash
naap_compose config --quiet
naap_compose build mvp
naap_compose config --format json \
  | python3 infrastructure/auth/render-portainer.py > /tmp/naap-monitor-portainer.json
docker compose -f /tmp/naap-monitor-portainer.json config --quiet
```

No Portainer, abra **Stacks → Add stack → Web editor**. Use o mesmo nome de NAAP_STACK. Cole o conteúdo de `/tmp/naap-monitor-portainer.json` e selecione **Deploy the stack**. Para uma stack já criada pelo editor, abra a stack, atualize a definição no **Editor** e aplique a alteração. Em cada nova versão, escolha outra tag de NAAP_APP_IMAGE, construa novamente e gere a definição. [Adicionar stack](https://docs.portainer.io/user/docker/stacks/add) · [Editar stack](https://docs.portainer.io/user/docker/stacks/edit)

O serviço `portfolio-migrations` aplica as versões 0001 e 0002 e deve terminar com código 0. `postgres` e `mvp` devem ficar saudáveis. A stack publica apenas a porta do painel no loopback. A aplicação usa uma imagem presente no Docker Engine, enquanto o PostgreSQL é referenciado por digest. [Dependências do Compose](https://docs.docker.com/compose/how-tos/startup-order)

```bash
naap_compose ps -a
naap_compose logs --tail=40 portfolio-migrations
curl --fail --silent "http://127.0.0.1:$NAAP_HTTP_PORT/api/saude"
```

## 3. Criar o primeiro acesso e atribuir a carteira

Execute pela sessão SSH. O comando `account` pede e confirma a senha interativamente, sem incluí-la na linha de comando. Use valores reais autorizados em seu ambiente. O código IBGE e o CNPJ abaixo são exemplos de teste de formato.

```bash
GRUPO="$(naap_compose run --rm --no-deps -T accounts-admin group 'Grupo A')"
naap_compose run --rm --no-deps accounts-admin account "$GRUPO" contador.a 'Contador A'
naap_compose run --rm --no-deps -T accounts-admin municipality "$GRUPO" 0000001 'Prefeitura de teste'
naap_compose run --rm --no-deps -T accounts-admin entity "$GRUPO" 0000001 00000000000101 'Entidade de teste'
naap_compose run --rm --no-deps -T accounts-admin assign contador.a 0000001
```

Para restringir uma atribuição a uma só entidade, acrescente `--cnpj <CNPJ>` ao comando `assign` e mantenha apenas as atribuições desejadas. Uma atribuição no nível da prefeitura dá acesso às entidades cadastradas nessa prefeitura.

```bash
naap_compose run --rm --no-deps -T accounts-admin revoke contador.a 0000001
naap_compose run --rm --no-deps -T accounts-admin disable contador.a
```

Os dois últimos comandos são exemplos de revogação. Use-os quando precisar retirar a atribuição ou desativar a conta. O serviço de administração tem privilégio de banco elevado e roda sob demanda no terminal do operador.

## 4. Acessar e conferir

- **Túnel SSH.** No seu computador, abra `ssh -N -L 8010:127.0.0.1:8010 usuario@vps`. Se alterou NAAP_HTTP_PORT no VPS, ajuste o último número. Abra [Minhas Carteiras](http://127.0.0.1:8010/minhas-carteiras).
- **Proxy HTTPS.** Configure o domínio e o certificado no proxy do host. Encaminhe a origem HTTPS para `http://127.0.0.1:8010`, preservando o cabeçalho Host externo. Se outro contêiner faz o proxy, ele precisa alcançar o painel por um caminho privado no Docker. O loopback do contêiner do proxy é diferente do loopback do host. Um proxy Nginx no host pode usar `proxy_set_header Host $http_host;` e `proxy_read_timeout 65s;`. A configuração HTTPS habilita cookie Secure com escopo do host. [Atributos de cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Set-Cookie)

Abra `/minhas-carteiras`, entre com o usuário provisionado e confira a prefeitura atribuída. A consulta pública está na rota `/`. Teste com um segundo grupo antes de usar dados internos. Esta entrega oferece conta local e acesso de contador. Administração via navegador, SSO e MFA privilegiado aguardam outra autorização.

## Operação

Se o deploy parar, comece pelos logs de `portfolio-migrations` e pela saúde do PostgreSQL. Confirme que os mounts apontam para caminhos do VPS e que os segredos correspondem ao volume existente. Verifique que `mvp` usa a imagem construída no mesmo Docker Engine do Portainer. Se o login retornar HTTP 403 atrás de proxy, compare o domínio HTTPS do navegador, NAAP_PUBLIC_ORIGIN e o cabeçalho Host encaminhado.

Mantenha o volume ao parar ou atualizar a stack. Para recuperar uma versão anterior do painel, selecione a tag anterior já disponível no VPS. Reverter a aplicação não reverte migrações do banco. O roteiro foi verificado com Compose em um Docker Engine local. A execução no Portainer e no VPS deve ser confirmada no ambiente de destino.
