# Testes

Destino futuro das suítes e dados sintéticos previstos na [estratégia de testes](../docs/quality/TEST_STRATEGY.md).

## Prévia do painel de acessos

Na raiz da worktree, rode `node ./tests/fixtures/access-panel/server.cjs`. O servidor escuta em `127.0.0.1:8178` e usa dados descartáveis em memória.

- [Administração geral](http://127.0.0.1:8178/demo?as=admin) — dois grupos, contas ativas e desativadas, concessões municipais e por entidade.
- [Contador](http://127.0.0.1:8178/demo?as=member) — perfil comum e recusa de Gestão na fixture.
- [Minha equipe](http://127.0.0.1:8178/equipe-demo) — protótipo navegável do contador-líder, com dois vinculados no mesmo grupo. A terceira pessoa do grupo e a conta de outro grupo ficam fora da visão ilustrada.
- [Falha do diretório](http://127.0.0.1:8178/demo?as=error) — resposta simulada de indisponibilidade e tentativa de recarregar.
- [Carregamento do diretório](http://127.0.0.1:8178/demo?as=slow) — respostas simuladas mais lentas para conferir o estado de carregamento.

Concessão e revogação na prévia valem apenas para a memória da fixture. O teste de autorização da aplicação usa `infrastructure/auth/verify_http.py` com o ambiente descartável da Sprint 4.
