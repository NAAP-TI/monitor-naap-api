# Auditoria do MVP — 05/12/2026

Revisão da branch `codex/painel-operacional-identidade` antes da migração 0006. Nesse recorte havia seis páginas e redirecionamentos, o serviço de arquivos estáticos e 14 operações HTTP da API. Consulte o [inventário de rotas](../architecture/ROTAS.md) para o contrato atual. A cobertura local usa o Docker, PostgreSQL descartável e fixtures identificadas de navegador.

## Achados e encaminhamentos

| Impacto | Evidência | Resultado |
| --- | --- | --- |
| Médio | [session.js](../../frontend/mvp/session.js) reaproveitava a primeira tentativa de sessão após falha e o botão de nova tentativa não fazia uma nova leitura | Revalidação com deduplicação enquanto a requisição estiver em curso. Regressão automatizada |
| Médio | [portfolio.js](../../frontend/mvp/portfolio.js) mantinha as preferências desabilitadas após indisponibilidade inicial | Nova tentativa na seção, com restauração do foco ao habilitar o formulário |
| Médio | [session.js](../../frontend/mvp/session.js) e [login.js](../../frontend/mvp/login.js) podiam exibir erro de parser quando o proxy devolvia resposta não JSON | Mensagens operacionais em português e preservação do código HTTP para o tratamento de acesso |
| Baixo | [index.html](../../frontend/mvp/index.html) abria a consulta com datas e UF de demonstração | Período inicial de sete dias, incluindo a data atual em São Paulo, com escolha de UF pelo usuário |
| Baixo | [Prévia React](../../tests/fixtures/access-panel/design/) tinha foco fora do menu móvel ao abri-lo e considerava apenas concessões diretas na visibilidade | Foco na opção ativa ao abrir, devolução de foco pelo Escape e abrangência municipal limitada ao mesmo grupo e município na fixture |
| Pendente de segurança | [auth.py](../../backend/mvp/auth.py) aplica controle de tentativas por conta. A proteção adicional por origem, MFA e recuperação administrativa ainda precisam de validação e decisão | Manter Gestão em ambiente privado. Tratar proteção de login público e recuperação no hardening |

As respostas 204 de login, logout e alterações de Gestão representam sucesso sem corpo. Cache sem snapshot, grupo sem usuários e contador sem atribuição são estados válidos. O portal apresenta esses estados e mantém separados erro de serviço, falha de entrada e ausência de dados. A agenda, a atividade e a liderança têm demonstração visual e aguardam integração operacional.

## Evidências de execução

| Verificação | Resultado |
| --- | --- |
| `pwsh -File infrastructure/mvp/start.ps1` e `GET /api/saude` | **PASS**, código 0. Docker local saudável e login retornado no navegador sem sessão |
| `pwsh -File infrastructure/auth/verify.ps1` | **PASS**, código 0. Login, sessão, escopo entre grupos, cadastros, concessões, revogação, preferências, roteamento, bundle, arquivos restritos, cache inicial `null` e recursos ausentes |
| `node --test tests/session.test.cjs` | **PASS**, código 0. Recuperação de sessão e resposta de proxy não JSON |
| `python -B -m unittest discover -s infrastructure/homolog -p 'test_*.py'` | **PASS**, código 0. Oito casos de seleção, integridade, caminhos e rollback simulado |
| Navegador, fixture isolada | **PASS**. Cinco telas conferidas a 390 px sem rolagem horizontal na página. Gestão abriu o diretório, preferências recuperaram-se de HTTP 503 simulado e o atalho de liderança abriu a tela com foco de teclado validado |
| `npm --prefix tests/fixtures/access-panel/design run build` | **PASS**, código 0. Prévia React e HTML portátil gerados |
| `pg_dump`, `pg_restore --list`, `sha256sum --check` e restauração com transação | **PASS**, código 0. Dois registros de amostra restaurados em PostgreSQL descartável, sem rede |
| Adaptador PNCP ao vivo dentro da imagem local | **PASS**, código 0. A consulta oficial de pregões eletrônicos em MA, em 01/12/2026, retornou 10 registros na primeira página e 33 no total. O teste do adaptador não gravou no cache. A consulta pela interface com gravação foi validada na rodada anterior |
| Migração Ubuntu/nuvem, restauração de dados operacionais e Core Web Vitals em campo | **NOT_EXECUTED**. Procedimentos e critérios em [operação](../README.md#documentação-do-naap-monitor) e [interface](INTERFACE.md) |

A revisão removeu READMEs provisórios, estilos sem referências e uma tela de liderança duplicada, preservando o endereço de teste via redirecionamento. Os metadados locais do IntelliJ saíram do Git. Os marcos e decisões anteriores estão no [histórico](../../harness/build-log.md).
