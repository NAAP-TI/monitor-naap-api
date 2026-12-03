# Migrar o NAAP Monitor para outro servidor

Procedimento para mover o MVP de um Ubuntu com Docker para outro Ubuntu, em Proxmox, VPS ou VM de nuvem. O exemplo restaura PostgreSQL em um volume novo, no mesmo major do PostgreSQL da origem e com a mesma revisão da aplicação. O ensaio deve usar dados sintéticos ou outra amostra autorizada. A migração entre servidores ainda não foi executada como parte deste guia.

## 1. Tela de inventário e janela de mudança

1. **Proxmox ou console do provedor, instância de origem.** Anote a VM, endereço, arquitetura, disco, nome da stack e quem pode fazer rollback. No **Portainer → Environments → Stacks**, confirme se selecionou o ambiente correto. Em **Volumes**, identifique o volume PostgreSQL e o projeto que o usa. Para Compose, confira o volume com `naap_compose ps -a` e `docker volume ls`.
2. **Console do provedor, instância de destino.** Confirme a VM, rede, firewall, armazenamento criptografado, espaço para backup e restauração, região e aprovação de transferência dos dados. Prepare acesso administrativo por chave e rede privada. Para um banco gerenciado, valide antes a criação de papéis, o suporte às migrações, as permissões e os donos das funções. O passo a passo abaixo usa PostgreSQL em Docker na VM.
3. **Terminal da origem.** Registre `git rev-parse HEAD`, tag da imagem, projeto Compose, versão PostgreSQL, administrador de bootstrap, banco, porta, origem web, volume e localização dos segredos. Registre apenas identificadores ou referências do cofre. Confirme em um banco autorizado a codificação e o locale da origem. Use a mesma configuração no destino ou ensaie a compatibilidade.
4. **DNS e proxy.** Registre origem e destino, nome do domínio, entradas A/AAAA existentes e TTL. Defina janela de congelamento de escrita e responsável pelo corte. Mantenha a origem preservada até encerrar a janela de reversão.

A base contém credenciais protegidas, sessões, carteiras e auditoria. Trate o dump como informação restrita. Use diretório privado em disco criptografado e SSH com chave de host verificada. Mantenha backups fora do Git. [Backup lógico do PostgreSQL](https://www.postgresql.org/docs/17/backup-dump.html)

## 2. Origem: ensaiar e gerar o backup final

No terminal do Ubuntu de origem, carregue as variáveis e a função `naap_compose` usadas pela stack, conforme o [guia de deploy](DEPLOY_UBUNTU_PORTAINER.md). Faça um ensaio antes da janela de corte. Para o backup final, suspenda a entrada no proxy e tarefas que gravam, feche sessões administrativas e pare o painel. No Portainer, use **Containers → serviço mvp → Stop** para parar somente esse contêiner. Mantenha o PostgreSQL ativo. Em instalação operada por Compose, use `naap_compose stop mvp`.

Exporte `NAAP_BACKUP_ROOT` com o caminho absoluto do volume criptografado aprovado. O script usa um diretório novo no volume informado e não exibe segredos.

```bash
(
  set -euo pipefail
  umask 077
  : "${NAAP_BACKUP_ROOT:?Informe o diretório criptografado aprovado}"
  test -d "$NAAP_BACKUP_ROOT"
  output="$(mktemp -d "$NAAP_BACKUP_ROOT/naap-backup.XXXXXXXX")"
  naap_compose exec -T postgres sh -ec '
    export PGPASSWORD="$(cat /run/secrets/postgres_password)"
    pg_dump -w -h 127.0.0.1 -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"
  ' > "$output/naap.dump"
  test -s "$output/naap.dump"
  naap_compose exec -T postgres pg_restore --list < "$output/naap.dump" > "$output/naap.toc"
  (cd "$output" && sha256sum naap.dump > SHA256SUMS)
  printf 'Backup localizado em %s\n' "$output"
)
```

Registre, antes de copiar, as versões e as contagens agregadas abaixo. No destino, substitua a primeira linha por `BANCO_CONFERENCIA="$NAAP_RESTORE_DB"` e compare os resultados antes de revogar as sessões copiadas. O comando usa a identidade administrativa e registra apenas metadados e contagens.

```bash
BANCO_CONFERENCIA="${POSTGRES_DB:-naap_monitor}"
naap_compose exec -T postgres sh -ec '
  export PGPASSWORD="$(cat /run/secrets/postgres_password)"
  exec psql -Xw -v ON_ERROR_STOP=1 -h 127.0.0.1 -U "$POSTGRES_USER" -d "$1"
' sh "$BANCO_CONFERENCIA" <<'SQL'
SELECT current_database(), pg_encoding_to_char(encoding), datcollate, datctype
FROM pg_database WHERE datname = current_database();
SELECT version FROM naap_portfolio.schema_migration ORDER BY version;
SELECT
  (SELECT count(*) FROM naap_portfolio.tenant) AS grupos,
  (SELECT count(*) FROM naap_auth.credential) AS contas,
  (SELECT count(*) FROM naap_portfolio.assignment) AS atribuicoes,
  (SELECT count(*) FROM naap_portfolio.audit_event) AS eventos;
SQL
```

## 3. Transferência: terminal com SSH

No destino, crie um diretório novo e restrito no armazenamento aprovado e anote seu caminho absoluto. No terminal da origem, substitua os caminhos e o nome de acesso abaixo. Confirme a chave do host em canal confiável antes de transferir.

```bash
cd /CAMINHO_DO_BACKUP
scp -o StrictHostKeyChecking=yes naap.dump SHA256SUMS OPERADOR@HOST_DESTINO:/CAMINHO_PRIVADO_DESTINO/
```

No destino, confira a integridade antes de abrir o arquivo.

```bash
cd /CAMINHO_PRIVADO_DESTINO
chmod 0600 naap.dump SHA256SUMS
sha256sum --check SHA256SUMS
```

Se o checksum falhar, pare a restauração e faça nova transferência. Se o ambiente tiver outros arquivos ou serviços persistentes além deste MVP, inventarie-os antes do corte e defina a cópia separadamente. Não copie o diretório de dados bruto de um PostgreSQL em execução.

## 4. Destino: preparar papéis e restaurar em banco vazio

1. Siga as telas 1 a 3 do [guia de deploy](DEPLOY_UBUNTU_PORTAINER.md) no servidor novo. Faça checkout da mesma revisão aprovada. Escolha nome próprio para a stack, gere segredos novos para o volume novo e use o **mesmo nome de administrador de bootstrap** da origem para preservar os donos esperados do arquivo. Confirme que a porta não é acessível pelo público e mantenha o painel parado.
2. **Terminal.** Na raiz do checkout do destino, execute o PostgreSQL e a migração em um **banco de bootstrap**. Isso cria `naap_mvp_reader`, `naap_portfolio_runtime` e `naap_portfolio_api` e, a partir da migração 0004, `naap_general_admin_api`. A migração prepara as credenciais do cluster usando os segredos do destino. O dump de um banco preserva objetos e grants. Se a origem tiver papéis adicionais, revise e provisione somente os esperados antes de restaurar. [pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html) · [pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html)

   ```bash
   export POSTGRES_DB=naap_bootstrap
   (
     set -eu
     naap_compose up -d --wait --wait-timeout 120 postgres
     naap_compose run --rm --no-deps -T portfolio-migrations
   )
   ```

3. **Terminal.** Defina `NAAP_DUMP` com o caminho absoluto verificado. Crie uma base vazia para o restore. Se o nome já existir, pare e identifique a operação em curso. O comando guarda donos e grants e usa uma transação única para os objetos restaurados. Use somente um dump de origem autorizada.

   ```bash
   export NAAP_DUMP=/CAMINHO_PRIVADO_DESTINO/naap.dump
   export NAAP_RESTORE_DB=naap_restore
   (
     set -eu
     test -s "$NAAP_DUMP"
     naap_compose exec -T postgres sh -ec '
       export PGPASSWORD="$(cat /run/secrets/postgres_password)"
       createdb -w -h 127.0.0.1 -U "$POSTGRES_USER" --template=template0 "$1"
     ' sh "$NAAP_RESTORE_DB"
     naap_compose exec -T postgres sh -ec '
       export PGPASSWORD="$(cat /run/secrets/postgres_password)"
       pg_restore -w -h 127.0.0.1 -U "$POSTGRES_USER" \
         --exit-on-error --single-transaction -d "$1"
     ' sh "$NAAP_RESTORE_DB" < "$NAAP_DUMP"
   )
   ```

4. Compare versões de migração e contagens com o backup de origem. Antes do corte, invalide as sessões comuns e administrativas copiadas **somente no banco restaurado**. Todos os usuários da aplicação deverão entrar novamente. Confirme o projeto e a base de destino antes da execução.

   ```bash
   naap_compose exec -T postgres sh -ec '
     export PGPASSWORD="$(cat /run/secrets/postgres_password)"
     exec psql -Xw -v ON_ERROR_STOP=1 -h 127.0.0.1 -U "$POSTGRES_USER" -d "$1"
   ' sh "$NAAP_RESTORE_DB" <<'SQL'
   BEGIN;
   SELECT current_database();
   DELETE FROM naap_auth.session;
   SELECT to_regclass('naap_auth.general_session') IS NOT NULL AS has_general_session \gset
   \if :has_general_session
       DELETE FROM naap_auth.general_session;
   \endif
   COMMIT;
   SQL
   ```

5. Aponte a aplicação para a base restaurada com `export POSTGRES_DB="$NAAP_RESTORE_DB"`. Mantenha o mesmo projeto, volume e segredos do destino. Guarde esse valor como configuração permanente do ambiente. Volte à tela 4 do guia de deploy para subir `mvp` por Compose ou gerar a stack do Portainer com a configuração final. Para entregar ao Portainer um projeto novo que foi preparado por Compose, primeiro confirme o nome e o volume do projeto no terminal. Pare e remova os contêineres de preparação com `naap_compose down`, sem `--volumes`. Confirme em **Volumes** que o volume PostgreSQL continua presente, então crie a stack final com o mesmo nome. Mantenha a rota pública fechada até completar o teste privado.

## 5. Navegador e DNS: homologação e corte

1. **Terminal e navegador privados.** Confira `/api/saude`, abra **Minhas Carteiras** e entre com uma conta autorizada para a homologação. Teste duas contas de grupos diferentes e confirme a separação de carteiras. Compare as contagens e os registros de migração. Se `NAAP_PUBLIC_ORIGIN` estiver configurada, faça a homologação com essa mesma origem, por HTTPS e certificado válido. Use DNS privado de homologação ou resolução local autorizada do domínio para o novo proxy a partir da VPN ou rede administrativa. Um túnel direto para o painel HTTP serve para a checagem de saúde local. Para validar o login nesse ambiente, o navegador precisa chegar ao proxy HTTPS com o hostname configurado.
2. **Painel do DNS ou do proxy.** Depois da aprovação, altere a rota para o destino preparado. Confira entradas IPv4 e IPv6 aplicáveis e confirme de uma sessão externa que o domínio chegou ao servidor correto. Mantenha a origem sem escritas durante a propagação. Registre horário do corte, revisão e evidências.
3. **Portainer ou terminal.** Confira saúde, migração e erros após abrir o acesso. Mantenha o backup e a origem no período de retenção aprovado. Descarte dumps e arquivos de transporte segundo a política do ambiente.

## 6. Reversão

Antes de liberar escritas no destino, retorne a rota à origem preservada, mantenha o destino fechado e reative a aplicação na origem. Valide a saúde e o login. Se o destino já recebeu escritas, congele-o, gere novo backup e decida com o responsável pelos dados como reconciliar as alterações antes de reabrir a origem. Registre a decisão e evite manter as duas instâncias aceitando escritas. Repetir o procedimento de restauração exige outra base vazia.
