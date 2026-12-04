# Testes

Destino futuro das suítes e dados sintéticos previstos na [estratégia de testes](../docs/quality/TEST_STRATEGY.md).

## Prévia da identidade visual

O [protótipo dos três painéis](fixtures/access-panel/design/) usa React e Vite. Na raiz da worktree:

```powershell
npm --prefix tests/fixtures/access-panel/design ci
npm --prefix tests/fixtures/access-panel/design run dev
```

O desenvolvimento abre em [localhost:8179](http://127.0.0.1:8179/). O comando `npm --prefix tests/fixtures/access-panel/design run build` gera o site estático em `design/dist/` e um HTML independente, `design/dist/NAAP-Monitor-Previa.html`, que abre no navegador sem servidor. Com o build gerado, o servidor de fixtures também serve a prévia em [localhost:8178/design/](http://127.0.0.1:8178/design/).

Use **Visualizar como** para alternar entre Administrador geral, Contador-líder e Contador. A prévia inclui grupos, usuários, clientes, concessões, oportunidades e prazos fictícios. Cadastros, concessões, revogações e revisões vivem em memória e são reiniciados quando a página é recarregada. O seletor demonstra a interface de cada perfil. A aplicação operacional continua responsável por autenticação e permissão.

## Prévia do painel de acessos

Na raiz da worktree, rode `node ./tests/fixtures/access-panel/server.cjs`. O servidor escuta em `127.0.0.1:8178` e usa dados descartáveis em memória.

- [Administração geral](http://127.0.0.1:8178/demo?as=admin) — dois grupos, contas ativas e desativadas, concessões municipais e por entidade.
- [Contador](http://127.0.0.1:8178/demo?as=member) — perfil comum e recusa de Gestão na fixture.
- [Minha equipe](http://127.0.0.1:8178/equipe-demo) — protótipo navegável do contador-líder, com dois vinculados no mesmo grupo. A terceira pessoa do grupo e a conta de outro grupo ficam fora da visão ilustrada.
- [Falha do diretório](http://127.0.0.1:8178/demo?as=error) — resposta simulada de indisponibilidade e tentativa de recarregar.
- [Carregamento do diretório](http://127.0.0.1:8178/demo?as=slow) — respostas simuladas mais lentas para conferir o estado de carregamento.

Concessão e revogação na prévia valem apenas para a memória da fixture. O teste de autorização da aplicação usa `infrastructure/auth/verify_http.py` com o ambiente descartável da Sprint 4.
