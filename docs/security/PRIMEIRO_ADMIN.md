# Primeiro administrador e acessos do NAAP Monitor

O primeiro administrador geral é uma conta nominal, sem prazo de 24 horas, sem CNPJ e sem carteira. Na homologação privada, o operador cria essa conta uma vez pelo terminal. O titular entra no painel **Gestão** para administrar os grupos e acessos operacionais pelo navegador.

## Contagem e primeiro usuário em uma base limpa

No Ubuntu, com a nova stack saudável e a função `naap_compose` preparada pelo [guia de deploy](../operacao/DEPLOY.md), confira apenas a contagem. No Portainer, use a definição de Compose e o nome do mesmo projeto, a partir do terminal que opera o Docker Engine.

```bash
naap_compose exec -T postgres sh -c 'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
BEGIN READ ONLY;
SELECT count(*) AS contas,
       count(*) FILTER (WHERE enabled) AS contas_ativas,
       count(*) FILTER (WHERE (to_jsonb(c)->>'general_admin')::boolean) AS admins_gerais
FROM naap_auth.credential AS c;
ROLLBACK;
SQL
```

Uma instalação nova retorna zero nas três colunas. Uma relação inexistente indica que falta aplicar a migração de autenticação. Se o ambiente esperado como vazio já tiver contas, confira o projeto, o volume e a revisão antes de prosseguir. Para criar o primeiro acesso, escolha um usuário nominal. Use o método correspondente à origem da senha.

**Senha gerada no cofre.** Digite a senha exclusiva nos dois prompts protegidos.

```bash
naap_compose run --rm --no-deps accounts-admin bootstrap-admin responsavel.admin 'Nome do responsável'
```

**Senha gerada pelo script.** Salve `first_admin_password` no cofre antes de executar o comando. O redirecionamento envia o conteúdo diretamente ao provisionador, sem colocar a senha na linha de comando. O arquivo é removido somente se o provisionamento terminar com sucesso.

```bash
naap_compose run --rm --no-deps -T accounts-admin \
  bootstrap-admin responsavel.admin 'Nome do responsável' --password-stdin \
  < "$NAAP_SETUP_DIR/first_admin_password" && rm -- "$NAAP_SETUP_DIR/first_admin_password"
```

O banco guarda apenas o hash `scrypt` com salt da senha do usuário. A exclusão acima remove a cópia temporária do arquivo. A conta continua autenticando com a senha do cofre.

Entre pelo túnel SSH e confirme a visão geral da **Gestão**. Em **Grupos e usuários**, crie os grupos e escolha **Contador** ou **Contador-líder** para cada conta. Em **Pessoas e acessos**, atribua a carteira de cada pessoa. A liderança vê em **Minha equipe** as contas ativas e as carteiras atribuídas do próprio grupo. Anotações particulares continuam acessíveis à conta autora dentro da própria carteira. Para um usuário existente, use **Tornar líder** ou **Remover liderança** na lista do grupo.

Em **Administradores**, cadastre uma conta nominal adicional com senha própria. Valide o acesso da nova conta em outra sessão do navegador. Um administrador ativo pode revogar outra conta administrativa. A revogação desativa a conta, encerra o acesso e é auditada. A aplicação bloqueia a revogação da própria conta. O bootstrap permanece de uso único. A recuperação se todos os titulares perderem o acesso ainda exige procedimento próprio.

## 1. Tela de preparação: autorizar operadores e separar ambientes

1. Confirme quem pode administrar o Ubuntu e qual pessoa receberá cada conta nominal. Registre operador, autorização, tenant, escopo da carteira e data de revisão em canal restrito.
2. Use SSH com chave, com a impressão digital do host confirmada. No acesso a Docker ou Portainer, reserve as permissões de operação aos responsáveis pela infraestrutura. O serviço `accounts-admin` tem acesso administrativo ao banco e roda sob demanda. O navegador usa credenciais da aplicação.
3. Para operações com dados de clientes, use apenas a stack aprovada pelo [guia de deploy](../operacao/DEPLOY.md), através de túnel SSH ou HTTPS. Reserve para testes o modo temporário, um projeto Docker separado e dados sintéticos.
4. Gere no cofre uma senha inicial exclusiva de 15 a 128 caracteres para cada conta. Digite-a no prompt interativo ou no campo próprio do navegador. Combine a entrega diretamente com a pessoa pelo canal seguro aprovado. Registre a concessão sem incluir a senha em histórico, tickets ou capturas de tela. O MVP não oferece recuperação automática de senha. [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)

## 2. Primeiro administrador geral na homologação Ubuntu

1. **Terminal do IntelliJ — atualizar a stack que já existe.** Execute na raiz do projeto. O script empacota os arquivos da aplicação, solicita a autenticação SSH, testa o backup lógico do PostgreSQL, aplica a migração e atualiza o container da aplicação. A porta continua em `127.0.0.1:8011`. O backup fica em `~/naap-monitor-homolog/`, com caminho exibido ao final do backup. O lançador atende à instalação original `0a3d927` e às atualizações aplicadas por ele.

   ```powershell
   pwsh -File .\infrastructure\homolog\update-admin.ps1 -Server tinaap@192.168.15.5
   ```

2. **Terminal do Ubuntu — criar sua conta.** Entre com `ssh tinaap@192.168.15.5`. Substitua `nicholas.admin` e o nome de exemplo pelos valores que deseja usar. O prompt pede a senha inicial e a confirmação sem exibir o que foi digitado. A conta recebe uma identificação interna automaticamente, sem CNPJ, código IBGE ou grupo de cliente. Criar a conta de novo é recusado depois do primeiro sucesso.

   ```bash
   "$HOME/naap-monitor-homolog/stack/compose.sh" run --rm --no-deps accounts-admin \
     bootstrap-admin nicholas.admin 'Nicholas Monteiro'
   ```

3. **Segundo terminal do IntelliJ — abrir o túnel.** Deixe o processo rodando enquanto usa o painel.

   ```powershell
   ssh -o ExitOnForwardFailure=yes -o StrictHostKeyChecking=yes -N -L 127.0.0.1:8011:127.0.0.1:8011 tinaap@192.168.15.5
   ```

4. **Tela de login.** Abra [NAAP Monitor da homologação](http://127.0.0.1:8011/). Digite seu usuário e sua senha da aplicação. Após **Entrar**, o sistema abre **Meu perfil**. Selecione **Gestão** no menu lateral.
5. **Tela Gestão — grupo e cadastros.** Em **Criar grupo**, informe o nome do grupo. Selecione-o em **Grupo em gestão**. Cadastre os usuários em **Cadastrar usuário** e os municípios em **Cadastrar município**. Em **Cadastrar entidade**, selecione o município e preencha o CNPJ da entidade, sem pontuação.
6. **Tela Gestão — conceder e conferir acesso.** Em **Conceder acesso**, selecione usuário, município e entidade. A opção **Todo o município** inclui as entidades futuras cadastradas nesse município. Em outro perfil do navegador, entre com a conta criada e confira a carteira. O menu **Gestão** é exclusivo do administrador geral.
7. **Tela Gestão — revogar acesso.** Use **Revogar** ao lado da concessão correspondente, ou **Desativar** ao lado do usuário para encerrar as sessões dele. A revogação de uma entidade ainda permite o acesso se houver uma concessão ativa para todo o município. Confira o resultado em **Minhas Carteiras** e encerre as sessões usadas no teste.

A administração geral fica disponível no ambiente privado acessado pelo túnel. A origem pública HTTPS bloqueia o login do administrador geral e a API de Gestão. O MVP ainda depende de um procedimento aprovado de recuperação da conta e de MFA para administração exposta publicamente.

## 3. Ubuntu operacional: cadastrar carteiras por CLI

No terminal SSH do servidor, entre no checkout certo, carregue as variáveis da stack e a função `naap_compose` do [guia de deploy](../operacao/DEPLOY.md). Isso se aplica também a stacks gerenciadas por Portainer. Execute a CLI a partir do terminal, com o mesmo projeto, imagem e segredos.

1. **Terminal — grupo.** Crie o primeiro grupo com nome aprovado e guarde o UUID apresentado. Se o grupo já existe e seu UUID é conhecido, reutilize-o. A chamada `group` cria um novo tenant.

   ```bash
   GRUPO="$(naap_compose run --rm --no-deps -T accounts-admin group 'Grupo autorizado')"
   printf 'Grupo criado: %s\n' "$GRUPO"
   ```

2. **Terminal — conta nominal.** Substitua o nome e o identificador de exemplo. O prompt solicita senha e confirmação. O identificador aceita de 3 a 64 caracteres ASCII conforme a validação da aplicação. Use somente uma conta por pessoa e por concessão aprovada.

   ```bash
   naap_compose run --rm --no-deps accounts-admin account \
     "$GRUPO" contador.a 'Nome do contador'
   ```

3. **Terminal — cadastro de carteira.** Defina `IBGE` e `CNPJ` com os identificadores autorizados. Cadastre a prefeitura e então a entidade. Se elas já existirem no grupo, avance para a atribuição.

   ```bash
   IBGE=CODIGO_IBGE_AUTORIZADO
   CNPJ=CNPJ_AUTORIZADO
   naap_compose run --rm --no-deps -T accounts-admin municipality \
     "$GRUPO" "$IBGE" 'Nome da prefeitura'
   naap_compose run --rm --no-deps -T accounts-admin entity \
     "$GRUPO" "$IBGE" "$CNPJ" 'Nome da entidade'
   ```

4. **Terminal — menor escopo.** Atribua só a entidade, se isso satisfizer a autorização. Omitir `--cnpj` amplia a atribuição às entidades cadastradas naquela prefeitura.

   ```bash
   naap_compose run --rm --no-deps -T accounts-admin assign \
     contador.a "$IBGE" --cnpj "$CNPJ"
   ```

5. **Navegador — Minhas Carteiras.** Pelo túnel ou HTTPS aprovado, abra `/minhas-carteiras`. Em **Acesse sua conta**, preencha **Usuário** e **Senha** e clique em **Entrar**. Confira o grupo e as entidades exibidos. Se houver outra conta autorizada para homologação, use um perfil separado do navegador para verificar o outro grupo. Use o laboratório para ensaios com contas sintéticas. Clique em **Sair** ao terminar.

## 4. Laboratório privado: criar um administrador temporário

1. **Terminal do Ubuntu — ambiente separado.** Na raiz do checkout, use a mesma preparação da seção 3 do [guia de deploy](../operacao/DEPLOY.md) em uma sessão exclusiva. Defina um projeto de laboratório que ainda não exista, uma porta livre e um diretório de segredos novo. Gere os três segredos seguindo o guia. Use a execução pelo terminal com Compose. Se a máquina também hospeda a stack operacional, confira o projeto e a porta antes de prosseguir.

   ```bash
   export NAAP_STACK=naap-admin-lab
   export NAAP_HTTP_PORT=8011
   export NAAP_SECRET_DIR="$(pwd -P)/infrastructure/secrets/admin-lab"
   export NAAP_PUBLIC_ORIGIN=''
   export NAAP_LOCAL_ADMIN_DEMO=1
   ```

2. **Terminal do Ubuntu — conta temporária.** Inicie o `mvp` do laboratório pela opção Compose do guia e, após a saúde ficar disponível, execute o comando abaixo. Use uma senha exclusiva gerada para o teste e confirme no prompt. A CLI cria a conta e atribui a validade de 24 horas.

   ```bash
   naap_compose run --rm --no-deps accounts-admin temporary-admin admin.lab
   ```

3. **Terminal do operador — túnel.** Abra `ssh -N -L 127.0.0.1:8011:127.0.0.1:8011 OPERADOR@HOST_UBUNTU`, com a porta do laboratório. Use o navegador em [Minhas Carteiras do laboratório](http://127.0.0.1:8011/minhas-carteiras). Em **Acesse sua conta**, digite o usuário temporário e senha, clique em **Entrar** e selecione **Administração**.
4. **Tela Administração → Criar grupo.** Confira o cartão **Acesso temporário** e o horário de expiração. Em **Nome do grupo**, informe um nome sintético e clique em **Criar grupo**. Confirme a entrada em **Grupos cadastrados**.
5. **Tela Administração → Cadastrar contador.** Selecione o **Grupo** criado por essa conta. Preencha **Nome do contador**, **Usuário** e **Senha inicial**, e clique em **Cadastrar contador**. A conta temporária cria contadores somente nos grupos que ela criou. Cadastro e atribuição de carteira continuam etapas distintas. Para o teste com carteira, o operador faz o cadastro e a atribuição por CLI no mesmo ambiente de laboratório.
6. **Outro perfil do navegador.** Entre com o contador em **Minhas Carteiras**. Confira que o menu **Administração** está ausente para essa conta. Antes de atribuir a carteira, a tela mostra **Nenhuma carteira atribuída**. Depois da atribuição, confira apenas as entidades autorizadas.

## Validação de login na homologação Ubuntu

Para o ensaio complementar de isolamento, use duas contas de contador de grupos distintos. Atribua pelo menos uma entidade a cada conta e escolha carteiras sem CNPJ em comum. Crie as contas no painel **Gestão** ou siga a seção **Ubuntu operacional** para cada grupo. Na stack instalada pelo lançador de homologação, use este atalho na sessão SSH do Ubuntu para aproveitar os comandos da CLI:

```bash
naap_compose() {
  "$HOME/naap-monitor-homolog/stack/compose.sh" "$@"
}
```

No terminal do seu computador, abra o túnel e deixe-o rodando. Se o SSH informar erro de encaminhamento, corrija-o antes de digitar credenciais da aplicação em outra janela.

```powershell
ssh -o ExitOnForwardFailure=yes -o StrictHostKeyChecking=yes -N -L 127.0.0.1:8011:127.0.0.1:8011 OPERADOR@HOST_UBUNTU
```

Em outro terminal, na raiz do projeto, execute o [verificador](../../infrastructure/auth/verify-homolog-login.ps1) com PowerShell 7.4 ou posterior.

```powershell
pwsh -File .\infrastructure\auth\verify-homolog-login.ps1
```

Informe usuário, grupo esperado e lista completa dos CNPJs esperados para cada conta. Digite as senhas nos prompts protegidos. O script verifica saúde, negação sem sessão, login, grupo, escopo exato e negação após logout. A saída registra apenas os resultados por conta. Compartilhe somente as linhas de resultado. Para conferir também a tela, abra [Minhas Carteiras](http://127.0.0.1:8011/minhas-carteiras) em dois perfis separados do navegador e compare o que cada conta vê.

## 5. Encerrar o acesso, revogar e guardar evidência

No terminal da stack correta, revogue uma atribuição de entidade com o mesmo CNPJ usado no cadastro. Para uma atribuição no nível da prefeitura, omita `--cnpj`. Se a conta ainda tiver uma atribuição municipal ativa, ela continuará vendo a entidade mesmo após a retirada da atribuição específica. Confira as concessões sobrepostas e confirme o acesso efetivo em **Minhas Carteiras** após a revogação. A desativação corta o acesso da conta e elimina suas sessões. Execute as ações apenas conforme a revogação autorizada.

```bash
naap_compose run --rm --no-deps -T accounts-admin revoke contador.a "$IBGE" --cnpj "$CNPJ"
naap_compose run --rm --no-deps -T accounts-admin disable contador.a
```

Após o ensaio, confirme que o terminal ainda aponta para o laboratório, desative `admin.lab` e reaplique o serviço com o modo de teste desligado.

```bash
naap_compose run --rm --no-deps -T accounts-admin disable admin.lab
export NAAP_LOCAL_ADMIN_DEMO=0
naap_compose up -d --wait --wait-timeout 120 mvp
curl --silent --show-error --output /dev/null --write-out '%{http_code}\n' \
  "http://127.0.0.1:$NAAP_HTTP_PORT/administracao"
```

O código esperado é 404. Confirme que o contador desativado não consegue entrar e que os grupos e a trilha de auditoria do laboratório continuam acessíveis ao operador autorizado para verificação. Feche o túnel.

Guarde evidências com data, revisão implantada, operador, usuário, tenant, escopo, testes e resultado. Use imagens sem credenciais, cookies ou dados de clientes.
