# Backup e restauração

O PostgreSQL reúne contas, carteiras, concessões, preferências, auditoria e resultados de consultas. O dump é um artefato restrito. Armazene-o fora do Git em armazenamento criptografado e com acesso só aos operadores autorizados. Defina retenção, frequência, RPO e RTO com o responsável pelo ambiente.

## Criar e conferir o backup

No Ubuntu, carregue a função `naap_compose` do [guia de deploy](DEPLOY.md), usando o projeto e o banco da origem. `pg_dump` faz uma leitura consistente com o serviço ativo. Para o backup final de uma migração, congele escritas conforme o [roteiro de migração](MIGRACAO_NUVEM.md).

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

Confirme a integridade antes de copiar ou restaurar.

```bash
cd /CAMINHO_DO_BACKUP
sha256sum --check SHA256SUMS
```

Registre horário, revisão, versão do PostgreSQL e resultado do teste. A soma e a listagem do índice confirmam a integridade do arquivo e a leitura dos metadados. A recuperação precisa de restauração e validação em um banco vazio.

## Restaurar e validar

1. Prepare uma stack isolada com a mesma versão principal do PostgreSQL, a revisão aprovada e os papéis previstos. Guarde os segredos operacionais separadamente do dump.
2. Siga a [preparação e restauração do destino](MIGRACAO_NUVEM.md#4-destino-preparar-papéis-e-restaurar-em-banco-vazio). Compare as migrações e as contagens antes de revogar as sessões copiadas.
3. Teste saúde, login, carteiras de dois grupos, preferências e consulta de licitações. Registre o resultado e o tempo real de recuperação.
4. Para o serviço de produção, mantenha o volume atual disponível até terminar o ensaio e obter aceite do corte. A troca de imagem não reverte alterações no banco.

[pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html) · [pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html)
