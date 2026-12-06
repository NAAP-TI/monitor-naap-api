# Testes

Para testar os perfis e a consulta com dados fictícios no Docker Desktop, use o [laboratório local](local-lab/README.md). Ele tem banco próprio, PNCP simulado e prévia da liderança.

## Primeira apresentação e testes

1. Suba a stack local com `pwsh -File infrastructure/mvp/start.ps1`. O Docker compila o React e publica o bundle na mesma origem do portal. Abra o [login local](http://127.0.0.1:8010/). Se precisar criar o primeiro acesso, use o [roteiro de provisionamento](../docs/security/PRIMEIRO_ADMIN.md).
2. Em uma sessão de administrador, abra [Gestão](http://127.0.0.1:8010/gestao). Confira os indicadores, abra **Pessoas e acessos** e valide os cadastros e as concessões de um grupo autorizado para teste.
3. Em perfis separados do navegador, entre com dois contadores de grupos diferentes. Abra [Minhas Carteiras](http://127.0.0.1:8010/perfil#carteiras) e confirme que cada conta vê a própria atribuição. O acesso à Gestão deve ser recusado. Confira também o estado de uma conta sem carteira e a releitura das preferências após novo login.
4. Abra [Consulta de licitações](http://127.0.0.1:8010/perfil/licitacoes) e selecione **Consultar PNCP**. Para um filtro conhecido, use 01/12/2026 nas duas datas, **Pregão eletrônico** e **MA**. Confira a data da coleta e abra uma contratação na fonte oficial. Para a verificação automatizada com uma conta local, rode `pwsh -File infrastructure/mvp/verify-live.ps1`.
5. Mostre a liderança na prévia abaixo e identifique-a como demonstração. A regra de vínculo entre líder e contador está pendente. Agenda, coleta recorrente e entrega de avisos permanecem fora do piloto operacional.

Registre a revisão testada, perfil, casos aprovados e falhas. Use a [estratégia de testes](../docs/quality/TEST_STRATEGY.md) e o [guia Ubuntu e Portainer](../docs/operacao/DEPLOY.md) para reproduzir a stack em ambiente privado.

## Regressões automatizadas

- `node --test tests/session.test.cjs` verifica recuperação após falha da sessão e resposta de proxy fora do JSON.
- `pwsh -File infrastructure/auth/verify.ps1` sobe PostgreSQL descartável e testa rotas, isolamento, gestão, preferências e anotações particulares com HTTP real.
- A mesma suíte testa a retomada e a deduplicação do coletor com uma fixture. Use `-LivePncp` para consultar também o órgão oficial de referência e armazenar a página somente no banco descartável.
- `python -B -m unittest discover -s infrastructure/homolog -p 'test_*.py'` verifica a seleção e validação de artefatos de homologação.

## Prévia da identidade visual

O [protótipo dos três painéis](fixtures/access-panel/design/) usa React e Vite. Na raiz da worktree:

```powershell
npm --prefix tests/fixtures/access-panel/design ci
npm --prefix tests/fixtures/access-panel/design run dev
```

O desenvolvimento abre em [localhost:8179](http://127.0.0.1:8179/). O comando `npm --prefix tests/fixtures/access-panel/design run build` gera o site estático em `design/dist/` e um HTML independente, `design/dist/NAAP-Monitor-Previa.html`, que abre no navegador sem servidor. Com o build gerado, o servidor de fixtures também serve a prévia em [localhost:8178/design/](http://127.0.0.1:8178/design/).

Use **Visualizar como** para alternar entre Administrador geral, Contador-líder e Contador. A prévia inclui grupos, usuários, clientes, concessões, oportunidades e prazos fictícios. Cadastros, concessões, revogações e revisões vivem em memória e são reiniciados quando a página é recarregada. O seletor demonstra a interface de cada perfil. A aplicação operacional continua responsável por autenticação e permissão.

## Prévia do painel de acessos

Na raiz da worktree, compile os painéis operacionais e inicie o servidor de fixtures. O servidor escuta em `127.0.0.1:8178` e usa dados descartáveis em memória.

```powershell
npm --prefix frontend/mvp/react ci
npm --prefix frontend/mvp/react run build
node ./tests/fixtures/access-panel/server.cjs
```

- [Administração geral](http://127.0.0.1:8178/demo?as=admin) — dois grupos, contas ativas e desativadas, concessões municipais e por entidade.
- [Contador](http://127.0.0.1:8178/demo?as=member) — perfil comum e recusa de Gestão na fixture.
- [Minha equipe](http://127.0.0.1:8178/design/#lider/equipe) — seção de liderança da prévia React. Compile a prévia para abrir este endereço. O endereço anterior redireciona para esta tela.
- [Falha do diretório](http://127.0.0.1:8178/demo?as=error) — resposta simulada de indisponibilidade e tentativa de recarregar.
- [Carregamento do diretório](http://127.0.0.1:8178/demo?as=slow) — respostas simuladas mais lentas para conferir o estado de carregamento.

Concessão e revogação na prévia valem apenas para a memória da fixture. O teste de autorização da aplicação usa `infrastructure/auth/verify_http.py` com o ambiente descartável da Sprint 4.
