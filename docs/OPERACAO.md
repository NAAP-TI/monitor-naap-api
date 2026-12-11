# Operação

## 1. Ambiente local

`.\dev.ps1` gera os segredos em `infrastructure/secrets/mvp/`, que é ignorada pelo Git. Depois sobe Postgres, migrações e API, e cria as contas `admin.demo`, `lider.demo` e `contador.demo` quando o banco está vazio. O projeto Compose se chama `naap-monitor-mvp`. Para rodar comandos manuais com a mesma stack:

```powershell
$c = 'compose','-p','naap-monitor-mvp','-f','infrastructure/compose.yaml','-f','infrastructure/compose.mvp.yaml'
docker @c ps -a
docker @c logs portfolio-migrations
docker @c run --rm --no-deps accounts-admin --help
```

| Sintoma | Causa provável |
| --- | --- |
| `docker: not found` ou erro de pipe | O Docker Desktop está fechado ou em modo Windows. |
| A migração termina com erro depois de trocar os segredos | O volume antigo foi criado com outras senhas. Rode `.\dev.ps1 reset`. |
| O login funciona e a carteira aparece vazia | A conta não tem atribuição. Use o admin, em Pessoas. |
| A tela mostra "interface não compilada" (503) | A imagem foi gerada sem o frontend. Rode `.\dev.ps1` de novo para refazer o build. |
| Licitações dá erro | O PNCP está fora do ar ou a rede bloqueia `pncp.gov.br`. O cache continua disponível. |

Testes: `pwsh -File infrastructure/auth/verify.ps1` roda a suíte HTTP completa em uma stack descartável. `python -m unittest discover -s infrastructure/homolog` testa o empacotamento.

## 2. Acessar o servidor de homologação

A homologação fica em `tinaap@192.168.15.5`, na porta `8011`, publicada só em `127.0.0.1`. Abrir `http://192.168.15.5:8011` não funciona por desenho. Use um túnel:

```powershell
ssh -N -L 8011:127.0.0.1:8011 tinaap@192.168.15.5
# deixe aberto e acesse http://127.0.0.1:8011/
```

Se o próprio SSH falha, confira nesta ordem:

1. Você está na rede da NAAP ou na VPN? O IP `192.168.15.5` é privado.
2. `Test-NetConnection 192.168.15.5 -Port 22` deve mostrar `TcpTestSucceeded: True`. Se não mostrar, o problema é o firewall ou a VM está desligada. Confira pelo console do Proxmox.
3. Se aparecer "Permission denied (publickey)", sua chave não está em `~/.ssh/authorized_keys` do usuário `tinaap`. Adicione pelo console.
4. Se aparecer "REMOTE HOST IDENTIFICATION HAS CHANGED", a VM foi recriada. Confirme a nova impressão digital pelo console e rode `ssh-keygen -R 192.168.15.5`.
5. Se o túnel abre e a página não carrega, rode no servidor `curl -s http://127.0.0.1:8011/api/saude`. Se não vier `{"status":"ok"}`, veja `~/naap-monitor-homolog/stack/compose.sh ps -a` e os logs de `portfolio-migrations`.

O menu de Gestão (administrador geral) só existe quando `NAAP_PUBLIC_ORIGIN` está vazio, que é o caso da homologação acessada por túnel.

## 3. Atualizar a homologação

**Manual**, a partir do seu PC (PowerShell 7), na raiz do projeto:

```powershell
pwsh -File .\infrastructure\homolog\update-admin.ps1 -Server tinaap@192.168.15.5
```

O script empacota os arquivos da aplicação, inclusive os ainda não commitados. No servidor, ele faz backup lógico do banco, aplica as migrações e troca o contêiner. Se a saúde falhar, volta para a imagem anterior.

**Automática (CI/CD).** O workflow `.github/workflows/homolog.yml` testa cada push na `main`, compila o frontend, empacota com `package.sh` e, se `NAAP_DIRECT_DEPLOY=true`, roda `reconcile.py` no runner self-hosted do servidor. O reconciliador só aceita arquivos da lista em `reconcile.py` e recusa o pacote se o `Dockerfile`, o `Dockerfile.dockerignore` ou os arquivos de Compose forem diferentes dos que estão instalados no servidor.

> Esta versão mudou o `Dockerfile` e moveu o `.dockerignore` para `backend/mvp/Dockerfile.dockerignore` para compilar a nova SPA. Antes do próximo deploy automático, reinstale a configuração confiável com `pwsh -File .\infrastructure\homolog\setup-runner.ps1`. O mesmo vale sempre que `infrastructure/compose*.yaml` mudar (a versão das notificações adicionou a pasta `notifications` ao serviço `mvp`). Se usar o modo periódico, reenvie o instalador do CD.

**Primeiro administrador** em banco novo, uma única vez, no servidor:

```bash
"$HOME/naap-monitor-homolog/stack/compose.sh" run --rm --no-deps accounts-admin bootstrap-admin nome.sobrenome 'Nome Completo'
```

Os demais usuários, grupos, lideranças e administradores são criados pela interface, em Gestão.

## 4. Produção (piloto)

1. Use um checkout fixo da revisão aprovada. Rode `python3 infrastructure/mvp/prepare-production.py --stack naap-monitor-piloto --port 8010 --public-origin https://SEU-DOMINIO`. O script gera `.env.production` e os três segredos fora do repositório.
2. Suba com `docker compose --env-file <arquivo> -p naap-monitor-piloto -f infrastructure/compose.yaml -f infrastructure/compose.mvp.yaml -f infrastructure/compose.production.yaml up -d --build --wait mvp`.
3. Publique por Nginx, a partir de `infrastructure/production/nginx.conf.example`. O exemplo começa com `deny all`, limita `POST /api/sessao` e preserva o `Host`. Com origem pública, o cookie passa a ser `__Host-naap_session` com `Secure`, e a Gestão web fica desligada. Contas e grupos passam a ser criados pela CLI `accounts-admin`.
4. Valide com `pwsh -File .\infrastructure\auth\verify-homolog-login.ps1 -BaseUrl https://SEU-DOMINIO/`.

Para usar o Portainer, gere a stack com `docker compose ... config --format json | python3 infrastructure/auth/render-portainer.py` e cole no editor de stacks.

## 5. Backup e restauração

```bash
naap_compose exec -T postgres sh -ec 'export PGPASSWORD="$(cat /run/secrets/postgres_password)"
  pg_dump -w -h 127.0.0.1 -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > naap.dump
sha256sum naap.dump > SHA256SUMS
```

- Guarde o dump em disco criptografado e fora do Git, porque ele contém credenciais e sessões.
- Para restaurar, primeiro rode `portfolio-migrations` em um banco de bootstrap, para criar os papéis. Depois rode `createdb --template=template0` e `pg_restore --exit-on-error --single-transaction` em um banco vazio. Compare as versões em `naap_portfolio.schema_migration` e as contagens de grupos, contas e atribuições. Apague `naap_auth.session` e `naap_auth.general_session` no banco restaurado e aponte `POSTGRES_DB` para ele.
- Voltar para uma imagem anterior não desfaz migrações. Se precisar reverter dados, use um backup restaurado e conferido.

## 6. Coleta do PNCP sob demanda

```bash
naap_compose run --rm --no-deps accounts-admin monitoring <UUID_GRUPO> <CNPJ> enable
naap_compose run --rm --no-deps collector <UUID_GRUPO> <CNPJ> 2026-12-01 2026-12-01 6 --max-pages 3
```

Para retomar uma coleta, repita os mesmos filtros. `--replay` reprocessa uma janela que já terminou, e a deduplicação continua valendo.

## 7. Notificações (e-mail, Telegram, Slack, WhatsApp)

O monitor roda dentro da API e não precisa de comando. Cada pessoa escolhe em **Meu perfil** o que acompanhar e por quais canais receber; o sino do topo sempre mostra os alertas. Um canal só aparece como disponível quando o arquivo de credencial dele existe na pasta `notifications/` ao lado dos outros segredos (`infrastructure/secrets/mvp/notifications/` no local; na homologação, a pasta indicada por `NAAP_SECRET_DIR` em `homolog.env`). Os arquivos são lidos a cada envio, então trocar uma credencial não exige reiniciar.

Crie a pasta antes do primeiro deploy (se o Docker criar, ela fica como root):

```bash
dir="$(grep -h '^NAAP_SECRET_DIR=' ~/naap-monitor-homolog/stack/homolog.env | cut -d= -f2)/notifications"
install -d -m 0755 "$dir"   # o contêiner roda como uid 10001: arquivos 0644 dentro de uma pasta privada (0700) do operador
```

| Arquivo | Conteúdo |
| --- | --- |
| `email.json` | `{"host": "smtp.office365.com", "port": 587, "security": "starttls", "username": "alertas@naap.com.br", "password": "...", "sender": "NAAP Monitor <alertas@naap.com.br>"}` (`security`: `starttls`, `ssl` ou `none`) |
| `telegram.json` | `{"token": "123456:ABC..."}` do @BotFather. As pessoas clicam em **Conectar Telegram** e tocam em Iniciar no bot. |
| `slack.json` | `{"token": "xoxb-..."}` de um app Slack com o escopo `chat:write`, instalado no workspace. As pessoas informam o ID de membro (ou de um canal onde o app foi adicionado). |
| `whatsapp.json` | `{"token": "...", "phone_number_id": "...", "template": "naap_alerta", "language": "pt_BR", "api_version": "v23.0"}` da WhatsApp Cloud API (Meta). O modelo precisa estar aprovado, na categoria Utilidade, com um único parâmetro no corpo, por exemplo: `NAAP Monitor: {{1}}`. |

Depois de criar um arquivo: `chmod 0644 "$dir"/*.json`. Teste pelo botão **Enviar teste** do perfil. Falhas aparecem no próprio canal (selo "Falhou" com o motivo) e no log da API (`docker compose logs mvp | grep naap.notifier`).

