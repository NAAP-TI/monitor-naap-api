# MVP local — Consulta de licitações

O Product Owner aprovou a Sprint 2 e autorizou uma demonstração com consumo real do PNCP em 2026-12-02. Este recorte oferece consulta manual, banco e painel. As fases completas de banco, autenticação, monitoramento e painel continuam no roadmap.

**Status** — READY_FOR_REVIEW.

| Tarefa | Entrega | Aceite e evidência |
| --- | --- | --- |
| MVP-01 | Consulta de publicações, com filtros e mapeamento validado | PASS. Duas páginas reais de dez registros distintos e consulta ao vivo pelo painel. |
| MVP-02 | Armazenamento no PostgreSQL e Compose da demonstração | PASS. Releitura das duas páginas, contêineres saudáveis, banco interno e porta do painel no loopback. |
| MVP-03 | Painel responsivo, indicadores, busca na página e detalhe | PASS na navegação de desktop. Busca por Timon encontrou dois registros na primeira página. Detalhe, link oficial e paginação foram conferidos. |

## Escopo técnico

FastAPI, HTTPX, Psycopg e PostgreSQL servem a consulta e a persistência. HTML, CSS e JavaScript sem etapa de build permitem servir o painel na mesma origem. Esse arranjo atende à demonstração local. A stack e a arquitetura do produto permanecem sob os ADRs correspondentes.

A listagem usa a API pública de publicação. A data inicial predefinida corresponde à consulta verificada durante a descoberta. O tipo de CNPJ é textual e a validação é de formato. O PNCP informa o total geral e o painel calcula apenas contagens da página exibida. Cada resposta aceita é projetada nos campos usados pela interface. O banco mantém um resultado por combinação de filtros e página, com atualização transacional.

O uso previsto é individual e local. Autenticação de usuários, carteira de clientes, coleta agendada, envio externo e implantação permanecem fora deste recorte. A porta do banco fica interna. O papel de consulta tem acesso limitado aos snapshots, com parâmetros SQL vinculados. O adaptador usa HTTPS com host fixo, tamanho e prazo limitados, sem seguir redirecionamentos. O painel trata texto externo como dados.

## Apresentação

1. Abra [o painel local](http://127.0.0.1:8010/), entre com uma conta provisionada e selecione **Consulta de licitações** em **Meu perfil**. Os filtros iniciais selecionam pregões eletrônicos do Maranhão publicados em 01/12/2026.
2. Clique em **Consultar PNCP** para buscar ao vivo. Compare o total do PNCP com a quantidade nesta página. O PNCP pode levar dezenas de segundos.
3. Use **Buscar nesta página** para localizar um município ou texto do objeto. Abra uma contratação e confira o controle, a situação, a publicação e o link ao registro oficial.
4. Use **Próxima** para mudar de página. Páginas já obtidas são lidas do banco e o painel exibe a hora da coleta. Se o PNCP falhar, a interface mantém o último resultado disponível com seu contexto.

Para iniciar e repetir a validação, siga o [README](../../README.md).
