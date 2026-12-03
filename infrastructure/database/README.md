# Banco de carteiras — Sprint 3

A migração inicial cria o schema `naap_portfolio` no PostgreSQL 17 e registra a versão aplicada. O banco é compartilhado por grupos. Cada grupo é um tenant e cada chave interna de carteira, atribuição, contratação, evento e auditoria inclui esse escopo.

## Integridade e acesso

- Prefeituras e entidades são cadastradas por tenant. CNPJs são texto, com suporte ao formato numérico e alfanumérico. O schema verifica o formato. A validação de inscrição e a autorização do monitoramento pertencem ao fluxo de cadastro.
- Uma atribuição vincula um contador da mesma equipe a uma prefeitura e, opcionalmente, a uma entidade específica. A revogação mantém o histórico e permite uma nova atribuição. Entidades começam com monitoramento desabilitado.
- A contratação preserva o identificador oficial do PNCP por tenant. Eventos têm chave idempotente por contratação. A definição dessa chave na coleta pertence à Sprint 5. Datas da fonte podem ficar ausentes até o adaptador confirmar seus valores.
- A auditoria guarda ator humano ou serviço, ação, recurso, horário e resultado. O papel de execução pode adicionar eventos de auditoria. A consulta e a administração da trilha exigem um papel próprio.

O papel `naap_portfolio_runtime` não tem login nem permissão para contornar as regras de acesso por linha (RLS). A aplicação autenticada deverá obter o tenant de uma atribuição verificada e definir `naap.tenant_id` na mesma transação com `SET LOCAL` ou `set_config` no escopo local. Sem contexto, leituras ficam vazias e escritas são recusadas. Credenciais do banco pertencem aos serviços de confiança. A variável da transação é um controle de escopo para esses serviços, enquanto as permissões do contador dentro do próprio grupo serão aplicadas pela camada de autorização. [RLS do PostgreSQL](https://www.postgresql.org/docs/17/ddl-rowsecurity.html) · [Configuração por transação](https://www.postgresql.org/docs/17/sql-set.html)

## Migração e verificação

O comando abaixo roda o teste com a imagem já usada na base Docker. Ele usa um contêiner descartável sem rede, monta somente esta pasta em modo leitura e cria um banco novo. As amostras são sintéticas. O volume do MVP fica fora da execução.

```powershell
pwsh -File infrastructure/database/verify.ps1
```

Para um banco de desenvolvimento explicitamente selecionado, um operador com permissão para criar o schema e o papel pode executar a migração pelo `psql`. Use uma configuração de conexão existente e uma credencial fora do repositório.

```text
psql -X -v ON_ERROR_STOP=1 --dbname=service=naap-dev -f infrastructure/database/migrate.sql
```

A migração roda em transação, serializa execuções no mesmo banco e pula versões aplicadas. Se o papel já existir antes da primeira aplicação, o comando aborta e preserva o estado existente para verificação do operador. O teste usa um cluster próprio. A restauração em outro cluster também exige provisionar os papéis esperados, pois `pg_dump` atua no nível do banco. [Backup lógico do PostgreSQL](https://www.postgresql.org/docs/17/backup-dump.html)

Os arquivos `fixtures.sql` e `verify.sql` pertencem ao teste isolado. O [roteiro da Sprint 3](../../harness/build/phase-03-database.md) registra os resultados e o escopo.
