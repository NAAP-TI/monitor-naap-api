# Deploy do NAAP Monitor no Ubuntu

Procedimento para VM Ubuntu no Proxmox, VPS ou VM em nuvem com Docker Engine. Escolha **Compose pelo terminal** ou **Portainer** para operar a stack. O painel escuta em loopback no host. O acesso ao MVP usa túnel SSH em rede privada ou proxy HTTPS autorizado. A validação anterior do projeto cobriu Docker local. A execução deste roteiro no destino ainda precisa ser registrada.

## 1. Tela do Proxmox ou console do VPS

### VM já disponível no Proxmox

1. Na árvore do Proxmox, selecione o nó e a VM Ubuntu. Em **Summary**, confira que a VM está em execução e revise memória e CPU. Em **Hardware**, confirme disco, interface e bridge com o administrador da rede.
2. Abra **Console**. Entre com sua conta de operação. Confira o endereço da VM com `ip -br address` e o espaço para checkout, imagens, volume e backups com `df -h`. Use IP reservado ou nome DNS interno para evitar mudança de destino.
3. Confira o acesso SSH a partir da rede administrativa. Mantenha o console disponível durante qualquer mudança de firewall.

### VM nova, VPS ou nuvem

- **Proxmox.** Se precisar criar a VM, carregue a ISO oficial do Ubuntu Server no storage habilitado para imagens ISO. Selecione **Create VM**. Em **General**, dê nome e selecione o nó. Em **OS**, escolha a ISO. Em **System**, **Disks**, **CPU**, **Memory** e **Network**, selecione recursos e bridge aprovados para o ambiente. Em **Confirm**, confira o disco e a rede antes de finalizar. Abra **Console** e instale o Ubuntu, escolhendo o disco da VM e o OpenSSH Server. Depois, valide o endereço atribuído antes de sair do console.
- **VPS ou nuvem.** No console do provedor, abra a área de instâncias e selecione uma imagem Ubuntu Server LTS suportada pelo Docker. Nas telas de rede e firewall, restrinja SSH à rede administrativa ou VPN e associe a chave pública do operador. Autorize a VM, o armazenamento e os custos antes de criar recursos. Se o VPS já existe, use seu console para conferir os mesmos itens. Os rótulos variam conforme o provedor.

[Guia do Proxmox VE](https://pve.proxmox.com/pve-docs/pve-admin-guide.pdf) · [Instalação do Ubuntu Server](https://certification.canonical.com/docs/programmes/server/Environment_Setup_Guide/install-configure-ubuntu/)

## 2. Terminal SSH e rede privada

Valide a impressão digital da chave SSH do servidor pelo console ou canal confiável antes de aceitar a primeira conexão. Use uma conta nominal. O acesso ao Docker concedido a essa conta dá controle privilegiado do host. Reserve-o aos operadores de infraestrutura.

```bash
ssh OPERADOR@HOST_UBUNTU
docker context show
docker version
docker compose version
command -v git curl openssl python3
df -h
```

Confirme o servidor, o contexto Docker local e a presença do plugin Compose. Se o Engine já estiver instalado, use o procedimento oficial apenas para os componentes ausentes. No firewall do host e do provedor, mantenha PostgreSQL, Redis, painel e portas de gestão fora da Internet. Para túnel, autorize apenas a via SSH administrativa. Para proxy, libere HTTPS conforme aprovação e mantenha o painel em `127.0.0.1`. Verifique de outra máquina da rede que a porta direta do painel está inacessível. [Docker no Ubuntu](https://docs.docker.com/engine/install/ubuntu/) · [Plugin Compose](https://docs.docker.com/compose/install/linux/) · [Publicação de portas](https://docs.docker.com/engine/network/port-publishing/)

## 3. Terminal do Ubuntu: checkout, configuração e segredos

Em instalação nova, clone o repositório usando uma credencial Git de leitura, confira a revisão aprovada e reserve um checkout fixo. Em atualização, registre a revisão, a imagem, o nome da stack e o volume existentes e siga primeiro o [procedimento de backup](BACKUP_RESTAURACAO.md). Use outro nome, volume, diretório de segredos e porta para ambientes que coexistirem no mesmo Engine.

```bash
git clone https://github.com/NAAP-TI/monitor-naap-api.git "$HOME/naap-monitor"
cd "$HOME/naap-monitor"
git switch --detach REVISAO_APROVADA
git rev-parse HEAD
```

Substitua `REVISAO_APROVADA`. Em stack existente, recupere as configurações e os segredos originais e vá à seção **Carregar a configuração**. Inclua `POSTGRES_DB` e `POSTGRES_USER` se estiverem fora do padrão.

### Instalação limpa com configuração persistente

Escolha um nome de projeto novo e uma porta disponível. Na raiz do checkout aprovado, execute o script. Ele recusa projetos com contêiner ou volume existentes e gera o `.env.production` a partir do [modelo de configuração](../../.env.example), com a tag da revisão atual. Ele também cria três arquivos de segredo independentes no diretório privado do operador e mostra apenas os caminhos.

```bash
python3 infrastructure/mvp/prepare-production.py \
  --stack naap-monitor-vps --port 8010 --generate-admin-password
```

O `--generate-admin-password` é opcional. Ele cria `first_admin_password` como arquivo temporário de modo `0600`. Se o seu cofre já tem um gerador, omita a opção e crie a senha diretamente no cofre. Guarde cada um dos três segredos de serviço como item separado no cofre. O `.env.production` guarda apenas parâmetros e o caminho dos segredos. O laboratório da estação de trabalho fica fora da stack de produção.

### Carregar a configuração

Use o caminho exibido pelo script ou o arquivo privado registrado para a stack existente. Para abrir **Gestão** pelo túnel SSH, use `NAAP_PUBLIC_ORIGIN=` e `NAAP_LOCAL_ADMIN_DEMO=0`. Para proxy HTTPS aprovado, a origem precisa corresponder ao domínio externo exato, sem caminho ou barra final.

```bash
NAAP_SETUP_DIR="$HOME/.local/share/naap-monitor/naap-monitor-vps"
NAAP_CONFIG_FILE="$NAAP_SETUP_DIR/.env.production"
NAAP_CONFIG_LOADED=0
unset NAAP_STACK NAAP_APP_IMAGE NAAP_HTTP_PORT NAAP_SECRET_DIR
unset NAAP_PUBLIC_ORIGIN NAAP_LOCAL_ADMIN_DEMO POSTGRES_DB POSTGRES_USER
if [ -r "$NAAP_CONFIG_FILE" ]; then
  set -a
  if . "$NAAP_CONFIG_FILE" && [ -n "${NAAP_STACK:-}" ] && [ -n "${NAAP_APP_IMAGE:-}" ] &&
     [ -n "${NAAP_HTTP_PORT:-}" ] && [ -d "${NAAP_SECRET_DIR:-}" ]; then
    NAAP_CONFIG_LOADED=1
  fi
  set +a
fi

naap_compose() {
  if [ "$NAAP_CONFIG_LOADED" != 1 ]; then
    printf '%s\n' 'Confira o caminho e os parâmetros do arquivo de configuração.' >&2
    return 1
  fi
  docker compose -p "$NAAP_STACK" \
    -f infrastructure/compose.yaml \
    -f infrastructure/compose.mvp.yaml "$@"
}
```

Os arquivos `postgres_password`, `mvp_db_password` e `auth_db_password` precisam ficar disponíveis para inicialização e conexão dos contêineres. O Compose os monta somente para leitura. No host, o diretório `secrets` tem modo `0700`, e os arquivos são legíveis pelos usuários dos serviços após a montagem. O PostgreSQL mantém verificadores SCRAM das senhas dos papéis. Para remover os arquivos persistentes do disco no futuro, substitua a montagem por uma integração que entregue os valores do cofre durante a execução.

## 4. Escolher um modo de implantação

A imagem compila o React com a etapa Node do Dockerfile e instala as dependências fixadas pelo lockfile. A VM que constrói a imagem precisa de acesso ao Docker Hub, PyPI e registro npm. Na homologação automática, confira se o reconciliador instalado aceita os arquivos da revisão React antes de publicar. [CI/CD da homologação](../../infrastructure/homolog/README.md)

### Opção A — Terminal com Docker Compose

Na raiz do checkout e na mesma sessão SSH:

```bash
(
  set -eu
  naap_compose config --quiet
  naap_compose build mvp
  naap_compose up -d --wait --wait-timeout 120 mvp
)
```

O alvo `mvp` inicia PostgreSQL e o serviço de migrações antes do painel. Os serviços administrativos e Redis ficam fora desse comando. [Ordem de inicialização do Compose](https://docs.docker.com/compose/how-tos/startup-order/)

### Opção B — Portainer Docker Standalone

Use esta opção se o Portainer já estiver instalado e conectado ao Docker Engine do Ubuntu. Se for necessário instalá-lo, siga o procedimento oficial e restrinja a interface de gestão à rede administrativa ou VPN. [Portainer CE no Docker Linux](https://docs.portainer.io/start/install-ce/server/docker/linux)

1. **Terminal no Ubuntu.** Construa a imagem no mesmo Engine listado no Portainer. Gere o arquivo com os caminhos absolutos resolvidos e mantenha o checkout acessível ao Docker.

   ```bash
   (
     set -euo pipefail
     umask 077
     naap_compose config --quiet
     naap_compose build mvp
     file="$(mktemp -t naap-portainer.XXXXXXXX.json)"
     naap_compose config --format json \
       | python3 infrastructure/auth/render-portainer.py > "$file"
     docker compose -f "$file" config --quiet
     printf '%s\n' "$file"
   )
   ```

2. **Environments.** Selecione o ambiente Docker Standalone que corresponde ao Engine do terminal. Confira o nome e a conexão antes de criar a stack.
3. **Stacks → Add stack → Web editor.** Em **Name**, use o valor de `NAAP_STACK`. Cole a definição JSON gerada. Confira imagem, bind de loopback e os mounts do checkout e do diretório de segredos. Selecione **Deploy the stack**. O arquivo contém caminhos e parâmetros operacionais. Os valores dos segredos ficam no Ubuntu.
4. **Stacks → stack → Editor.** Se já existir uma stack criada pelo editor, atualize a definição nela. Use uma tag nova para a imagem, preserve o projeto e o volume e verifique que a atualização usa a imagem local. O renderizador mantém a administração de teste desabilitada e retira a CLI administrativa da definição da stack.
5. **Stacks → stack → Containers.** Abra os detalhes ou os logs de `portfolio-migrations`. Ele deve terminar com código 0. Em seguida, confira `postgres` e `mvp` saudáveis. Compare a publicação de porta do painel com a configuração esperada.

[Stacks no Portainer](https://docs.portainer.io/user/docker/stacks/add) · [Editar uma stack](https://docs.portainer.io/user/docker/stacks/edit)

## 5. Terminal e navegador: conferir a entrega

No Ubuntu, confira serviços, processo de migração e rota de saúde:

```bash
naap_compose ps -a
naap_compose logs --tail=40 portfolio-migrations
curl --fail --show-error --silent "http://127.0.0.1:$NAAP_HTTP_PORT/api/saude"
```

A resposta esperada é `{"status":"ok"}`. Confira que a lista de migrações corresponde ao checkout implantado. A migração 0008 habilita o cadastro de administradores nominais e a visão de liderança. Em uma base nova, confirme a contagem de contas e faça o provisionamento pelo [roteiro do primeiro administrador](../security/PRIMEIRO_ADMIN.md#contagem-e-primeiro-usuário-em-uma-base-limpa).

- **Túnel SSH.** Em outro terminal do seu computador, execute `ssh -N -L 127.0.0.1:8010:127.0.0.1:8010 OPERADOR@HOST_UBUNTU`. Ajuste o último número se a porta do servidor for diferente. Abra [NAAP Monitor](http://127.0.0.1:8010/) e entre com a conta provisionada. **Meu perfil** dá acesso à carteira, à consulta de licitações e às preferências de avisos. Mantenha o comando aberto durante o uso.
- **Proxy HTTPS.** Valide o DNS e o certificado do domínio. Configure o proxy no host para o destino `http://127.0.0.1:8010`, preservando o cabeçalho `Host` externo. No Nginx, a diretiva `proxy_set_header Host $http_host;` atende a esse requisito. Se o proxy estiver em contêiner, o loopback dele é do próprio contêiner. Use uma ligação privada aprovada com o painel e valide antes de abrir o acesso. Confira HTTPS sem aviso de certificado e o cookie `__Host-naap_session` com `Secure`. [Nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) · [Atributos de cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Set-Cookie)

Para criar o primeiro acesso e testar duas carteiras isoladas, siga o [roteiro de segurança](../security/PRIMEIRO_ADMIN.md).

## 6. Operação e recuperação

### Coleta sob demanda

No terminal privado, com a migração 0007 aplicada, use a mesma função `naap_compose` e o mesmo projeto da stack. Informe o UUID do grupo, o CNPJ autorizado, a janela e a modalidade. Repita os mesmos filtros para retomar uma execução após falha.

```bash
naap_compose run --rm --no-deps accounts-admin monitoring UUID_DO_GRUPO CNPJ_AUTORIZADO enable
naap_compose run --rm --no-deps collector UUID_DO_GRUPO CNPJ_AUTORIZADO 2026-12-01 2026-12-01 6 --max-pages 3
```

O coletor usa a imagem do portal, a rede privada do banco e a saída para o PNCP. O JSON de execução informa páginas processadas, novas publicações e a próxima página. Uma próxima página nula identifica que a janela terminou. Em caso de falha do PNCP, a página pendente fica registrada e o comando termina com código 1. Use `disable` no primeiro comando para pausar a coleta do CNPJ. No Portainer Standalone, execute esses serviços auxiliares pelo terminal com o mesmo projeto, a mesma imagem e as mesmas redes. O pacote da stack web mantém esses perfis fora dos serviços iniciados.

Para reprocessar uma janela já concluída e procurar publicações tardias, acrescente `--replay` ao comando do coletor. A repetição preserva a deduplicação. O piloto manual usa a credencial do operador para abrir a conexão e assume o papel restrito da coleta antes de ler ou gravar dados. O uso agendado depende de credencial dedicada, validação da frequência e decisão de operação.

| Sintoma | Onde conferir |
| --- | --- |
| SSH falha | Console da VM, IP, firewall administrativo, chave do servidor e credencial do operador. |
| Migração termina com erro | Logs de `portfolio-migrations`, correspondência entre volume e arquivos de segredo, e a revisão do checkout. |
| O painel não abre remotamente | Túnel ativo ou rota HTTPS, porta do host, serviço saudável e saída do `curl` local. |
| Login retorna 403 atrás de proxy | Origem exata no navegador, `NAAP_PUBLIC_ORIGIN` e `Host` encaminhado. |
| Login funciona e a carteira está vazia | Grupo, conta, atribuição ativa e escopo individual no [roteiro de acesso](../security/PRIMEIRO_ADMIN.md). |

Ao atualizar a aplicação, preserve o volume. Para voltar à imagem anterior, confirme antes se ela é compatível com o esquema atual. Voltar a imagem não desfaz migrações. Use um backup restaurado e verificado quando a reversão exigir voltar os dados. [Migração e reversão](MIGRACAO_NUVEM.md)
