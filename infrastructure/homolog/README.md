# CI/CD da homologação do NAAP Monitor

O workflow **CI e entrega da homologação** valida pull requests para `main` e revisões enviadas à `main`. O teste usa PostgreSQL descartável, dados sintéticos e as rotas da aplicação. Um push na `main` que passa pelo CI publica um pacote com os arquivos versionados da aplicação e das migrações. O Ubuntu lê a revisão atual da `main`, confirma o CI verde daquela revisão e busca o pacote pelo HTTPS de saída. A homologação continua em `127.0.0.1:8011`, no projeto Compose `naap-monitor-homolog`.

O atualizador instalado no Ubuntu verifica a integridade do pacote e compara o Compose, o Dockerfile, o `.dockerignore` e os scripts de execução do banco com a configuração instalada. Ele faz e verifica um backup lógico, aplica as migrações e testa a saúde e o acesso antes de concluir. Se a aplicação falhar, tenta subir a imagem anterior no mesmo banco. Migrações aditivas já concluídas permanecem aplicadas. A imagem é construída no Ubuntu a partir do código testado pelo CI. As migrações SQL da `main` rodam com o papel administrativo do banco. Revise cada mudança de migração como parte da publicação.

## Configuração única

1. **GitHub — histórico e acesso.** Inclua esta implementação na `main` pelo fluxo de revisão do repositório. Antes de ativar o timer, confira quem tem permissão de escrita e quem pode contornar as regras da `main`. Restrinja as alterações da branch e do workflow a pessoas autorizadas a publicar código e migrações no Ubuntu. Proteja a branch contra exclusão e force push e revise as alterações do próprio CI/CD. Se a `main` exigir pull request, o merge dispara o mesmo workflow. Na aba **Actions**, procure **CI e entrega da homologação** e confira a execução da `main`.
2. **GitHub — credencial de leitura.** Em **Settings → Developer settings → Personal access tokens → Fine-grained tokens**, selecione o proprietário `NAAP-TI`, apenas o repositório `monitor-naap-api` e as permissões de repositório **Actions — Read-only** e **Contents — Read-only**. Defina expiração e confirme a aprovação pela organização, se exigida. Guarde o token para o prompt do servidor. [Permissões dos tokens](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)
3. **IntelliJ — enviar o instalador.** Na raiz do repositório, execute uma vez. O pacote contém apenas o instalador e os arquivos de serviço do CD.

   ```powershell
   $cdSetup = Join-Path ([IO.Path]::GetTempPath()) 'naap-monitor-cd-install.tar.gz'
   tar -czf $cdSetup -- .dockerignore backend/mvp/Dockerfile infrastructure/compose.yaml infrastructure/compose.mvp.yaml infrastructure/auth/migrate.sh infrastructure/mvp/init.sh infrastructure/homolog/update-admin.sh infrastructure/homolog/install-cd.sh infrastructure/homolog/reconcile.py infrastructure/homolog/naap-monitor-homolog-cd.service infrastructure/homolog/naap-monitor-homolog-cd.timer
   if ($LASTEXITCODE -ne 0) { throw 'Falha ao empacotar o instalador.' }
   scp -o StrictHostKeyChecking=yes $cdSetup 'tinaap@192.168.15.5:~/naap-monitor-cd-install.tar.gz'
   if ($LASTEXITCODE -ne 0) { throw 'Falha ao enviar o instalador.' }
   ssh -o StrictHostKeyChecking=yes tinaap@192.168.15.5
   ```

4. **Ubuntu — ativar o serviço.** Execute com o mesmo usuário que opera a stack existente. `enable-linger` mantém o serviço de usuário disponível após o logout e no próximo boot. Cole o token no prompt protegido do instalador. O arquivo da credencial fica em `~/naap-monitor-homolog/cd/` com permissão privada.

   ```bash
   sudo loginctl enable-linger "$(id -un)"
   cd_setup="$(mktemp -d)"
   tar -xzf "$HOME/naap-monitor-cd-install.tar.gz" -C "$cd_setup"
   bash "$cd_setup/infrastructure/homolog/install-cd.sh"
   ```

## Uso e verificação

Após a configuração, envie as alterações aprovadas à `main`. A aprovação do CI libera o pacote. O serviço do Ubuntu verifica o GitHub aproximadamente a cada minuto quando está ocioso. Confira a instalação no `journal` pelo SHA publicado e valide a interface pelo túnel já usado no projeto.

```bash
systemctl --user list-timers naap-monitor-homolog-cd.timer
journalctl --user -u naap-monitor-homolog-cd.service -n 80 --no-pager
curl --fail --silent --show-error http://127.0.0.1:8011/api/saude
```

- Se o CI falhar, a homologação permanece na revisão anterior. Confira a aba **Actions** antes de repetir a atualização.
- Se a atualização local falhar, o serviço pausa novas tentativas para aquele SHA e registra o erro no `journal`. Corrija a causa e prefira enviar uma nova revisão. Para repetir a mesma revisão depois do diagnóstico, remova apenas `~/naap-monitor-homolog/cd/failed` e execute `systemctl --user start naap-monitor-homolog-cd.service`.
- Para manutenção manual, pare o timer com `systemctl --user stop naap-monitor-homolog-cd.timer` e confira se `naap-monitor-homolog-cd.service` terminou. Reative o timer quando quiser retomar os deploys da `main`.
- Alterações no Compose, no Dockerfile, no `.dockerignore`, nos scripts de execução do banco ou no instalador exigem a revisão e a repetição da configuração inicial com os arquivos novos. O serviço mantém a versão do atualizador instalada pelo operador.
- A integração dos painéis React altera o Dockerfile, o `.dockerignore` e os caminhos aceitos pelo atualizador. Antes de aplicar essa revisão pelo CD, repita a configuração inicial com `install-cd.sh`, `reconcile.py` e os arquivos atualizados. A construção no Ubuntu precisa acessar as imagens do Docker Hub e o registro npm.
- Quando o token expirar, substitua `~/naap-monitor-homolog/cd/github-token` por outro token de leitura, mantenha a permissão `0600` e teste com `systemctl --user start naap-monitor-homolog-cd.service`.
- Os pacotes do GitHub expiram após 14 dias. Se o servidor ficar desligado além da retenção, reexecute o workflow do push atual da `main`. Acompanhe espaço e política de retenção dos backups e das imagens mantidos no Ubuntu.
