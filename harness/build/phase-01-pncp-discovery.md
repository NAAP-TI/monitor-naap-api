# Sprint 1 — Descoberta e validação do PNCP

**Status** — APPROVED em 2026-12-02. O Product Owner autorizou o commit, o push e o avanço para a Sprint 2 após receber a entrega para revisão.

## Objetivo

Confirmar cobertura e contrato da fonte.

## Escopo

Documentação oficial e verificações pontuais autorizadas da API de consulta.

## Fora do escopo

Coletor, scheduler e consumo em produção.

## Pré-requisitos

Autorização explícita da Sprint 1 confirmada. O Product Owner autorizou o início separadamente do aceite formal da Sprint 0.

## Entregáveis

Matriz operação–evidência, limitações e lacunas.

## Critérios de aceite

| ID | Critério | Resultado e evidência |
| --- | --- | --- |
| S1-CA-01 | Fontes oficiais, versões e data registradas. Consulta pública, leitura por recurso e manutenção diferenciadas. | PASS — [Inventário de fontes e fronteiras](../../docs/integrations/PNCP_DISCOVERY.md). |
| S1-CA-02 | Matriz documenta operações, métodos, entradas, schemas, paginação, autenticação, limites e divergências com evidências. | PASS documental — [Contrato e lacunas](../../docs/integrations/PNCP_DISCOVERY.md). |
| S1-CA-03 | Consultas pontuais registram parâmetros, HTTP e resultado observado ou falha de conexão, com lacunas explícitas. A validação em produção exige resposta útil. | PASS nas amostras — respostas úteis para filtro por CNPJ, detalhe, paginação com interseção zero, atualização de contratações e controle HTTP 204. [Registro das consultas](../../docs/integrations/PNCP_VALIDATION.md#retomada-em-2026-12-02). |
| S1-CA-04 | Recomendações de coleta, identidade, segurança e retomada têm vínculo com evidências e hipóteses. Revisão e estado ficam registrados. | PASS — [Implicações propostas](../../docs/integrations/PNCP_DISCOVERY.md), [estado](../context/CURRENT_STATE.md) e [build log](../build-log.md). |

## Tarefas

| ID | Objetivo e escopo | Dependências | Arquivos | Aceite e testes | Risco | Status |
| --- | --- | --- | --- | --- | --- | --- |
| S1-01 | Inventariar manuais, portal e OpenAPI em leitura | Fontes oficiais | `docs/integrations/PNCP_DISCOVERY.md` | S1-CA-01, comparar versões, bases e escopo | Manual divergir do serviço | APPROVED |
| S1-02 | Mapear operações, parâmetros e dados relevantes | S1-01 | `docs/integrations/PNCP_DISCOVERY.md` | S1-CA-02, verificar parâmetros e campos nas fontes | Semântica incompleta | APPROVED |
| S1-03 | Validar amostras públicas pontuais | S1-02, autorizações | `docs/integrations/PNCP_VALIDATION.md` | S1-CA-03, GET de páginas pequenas e casos positivos e negativos | Timeout e dados externos não confiáveis | APPROVED |
| S1-04 | Revisar, documentar e preparar decisão do Product Owner | S1-01 a S1-03 | Harness e changelog | S1-CA-04, revisar diff, links e pendências | Escopo futuro inferido além da evidência | APPROVED |

## Riscos

Manual divergir do comportamento observado.

## Dependências

Sprint 0 e fontes oficiais acessíveis.

## Testes previstos

Verificar paginação, datas, identificadores, documentos, resultados e falhas com amostras autorizadas.

## Condições de bloqueio

Fonte indisponível ou permissões insuficientes para verificações necessárias.
