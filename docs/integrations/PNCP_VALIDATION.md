# Validação pontual da API de Consultas

**Data** — 2026-12-01, America/Sao_Paulo. Base operacional `https://pncp.gov.br/api/consulta`. O Product Owner autorizou as consultas públicas de leitura da S1-03. Foram usados GETs sem credenciais e sem dados da carteira. As duas amostras filtradas usam CNPJs de órgãos dos exemplos oficiais, identificados em [PNCP_DISCOVERY.md](PNCP_DISCOVERY.md). Nenhum payload de contratação, contrato ou documento foi armazenado.

## Método

PowerShell `Invoke-WebRequest`, com `-Method Get`, `Accept: application/json`, TLS normal, `-MaximumRedirection 0`, `-SkipHttpErrorCheck` e timeout finito. A projeção em memória, quando aplicável, verifica metadados de página, contagens e presença de campos sem registrar o conteúdo dos registros. O acesso local inicial sem escalonamento foi bloqueado pelo sandbox. A leitura autorizada fora do sandbox permitiu recuperar a configuração do Swagger e o OpenAPI.

| Recurso documental | Resultado observado |
| --- | --- |
| `/api/consulta/swagger-ui/index.html` | Timeout de 15 s e sem resposta HTTP observada. |
| `/api/consulta/v3/api-docs/swagger-config` | HTTP 200, JSON de 203 bytes, com `url=/pncp-consulta/v3/api-docs`. |
| `/api/consulta/v3/api-docs` | Timeout de 15 s e sem resposta HTTP observada. |
| `/pncp-consulta/v3/api-docs` | HTTP 200, JSON de 36.855 bytes. Metadados da API v1.0, OpenAPI 3.1.0 e servidor relativo `/api/consulta`. Extração confirmada por nova leitura. |

## Casos de dados

Em todos os casos abaixo a URL usa a base operacional. `Inicial/final` corresponde a `dataInicial` e `dataFinal`. `M` corresponde a `codigoModalidadeContratacao`. Página e tamanho correspondem a `pagina` e `tamanhoPagina`. Os orçamentos foram de 12 s para P01–P04, 20 s para P05–P08, 18 s para P09–P10 e 25 s para P11–P12.

| ID | GET e parâmetros | Evidência observada |
| --- | --- | --- |
| P01 | `/v1/contratacoes/publicacao`, inicial/final 20230801, M=6, página 1, tamanho 2 | Timeout de 12 s, sem HTTP. |
| P02 | Mesmo de P01, página 2 | HTTP 400, JSON de 187 bytes com campos `error`, `message`, `path`, `status` e `timestamp`. |
| P03 | Mesmo de P01, sem modalidade | HTTP 403, sem corpo. A requisição também tinha tamanho 2. O motivo do 403 não foi determinado e o caso não isola a obrigatoriedade da modalidade. |
| P04 | `/v1/contratos`, inicial/final 20230801, página 1, tamanho 2 | Timeout de 12 s, sem HTTP. |
| P05 | `/v1/contratacoes/publicacao`, 20230801–20230802, M=8, página 1, tamanho 10 | Timeout de 20 s, sem HTTP. |
| P06 | Mesmo de P05, página 2 | Timeout de 20 s, sem HTTP. |
| P07 | Mesmo de P05, tamanho 2 | HTTP 400, JSON de 187 bytes. A mensagem informa que o valor deve ser de pelo menos 10. |
| P08 | `/v1/contratos`, 20230801–20230802, página 1, tamanho 10 | Timeout de 20 s, sem HTTP. |
| P09 | `/v1/contratacoes/atualizacao`, inicial/final 20260831, M=8, página 1, tamanho 10 | Timeout de 18 s, sem HTTP. |
| P10 | `/v1/contratos/atualizacao`, inicial/final 20260831, página 1, tamanho 10 | Timeout de 18 s, sem HTTP. |
| P11 | `/v1/contratacoes/publicacao`, 20230801–20230802, M=8, `uf=DF`, `codigoMunicipioIbge=5300108`, `cnpj` do exemplo F1 §6.3, `codigoUnidadeAdministrativa=194035`, `idUsuario=3`, página 1, tamanho 10 | Timeout de 25 s, sem HTTP. |
| P12 | `/v1/contratos`, 20230801–20230831, `cnpjOrgao` do exemplo F1 §6.6, página 1, tamanho 10 | HTTP 502 com HTML de 107 bytes, após cerca de 12 s. Sem JSON de contrato. |

## Interpretação em 2026-12-01

- O caso P07 confirma o mínimo 10 em publicação. O máximo 50 nessa rota e os limites das demais rotas têm evidência de OpenAPI.
- Oito timeouts, um HTTP 403 sem corpo e um HTTP 502 sem JSON não determinam a causa da falha. Nenhuma consulta de dados retornou 200 ou 204 naquela rodada. Paginação, CNPJ, casos sem resultados e incrementais ficaram pendentes até a retomada registrada abaixo.
- A lista de observações não estabelece SLA, limite de tráfego ou ordenação estável.
- A evidência de anexos, resultados por item e termos é documental. Os GETs da base de integração e o download de arquivos ficaram **NOT_EXECUTED**.

Em uma nova execução autorizada, usar uma janela curta com resultados conhecidos, tamanho 10 e validar página 1 e página 2 sob os mesmos filtros. Registrar esquema, contagens e interseção dos controles sem guardar payloads. Validar amostras de CNPJ, escopo de atualização global e GETs essenciais por recurso antes de depender deles na implementação.

## Retomada em 2026-12-02

A retomada da S1-03 foi autorizada pelo Product Owner. A [listagem pública do PNCP](https://pncp.gov.br/app/editais?pagina=1) exibia a divulgação em 01/12/2026 da contratação `01597627000134-1-000048/2026`, usada como controle. A modalidade 6 corresponde a pregão eletrônico no §5.2 do Manual de Consultas v1.0. O CNPJ pertence à amostra pública, e nenhum dado da carteira foi usado.

### Método e diagnóstico

- O primeiro `curl.exe` no sandbox retornou código 6, sem resolução DNS. O acesso autorizado fora do sandbox usou HTTPS com validação TLS, sem redirecionamentos, credenciais ou downloads de arquivos. Os scripts projetaram os dados em memória e exibiram somente metadados, contagens e resultados de comparação.
- D01 e R01–R06 usaram `curl.exe` via Node com `Accept: application/json`, `--connect-timeout 8`, `--max-time 18` e limite de 2 MiB. Todos retornaram código de saída 28 e nenhum código HTTP. O processo Node terminou com código 0 após registrar cada falha.
- D02 e D03 usaram `curl.exe` com `--connect-timeout 8` e `--max-time 25`, descartando a resposta e registrando os tempos. DNS, conexão TCP e TLS concluíram em ambos. Nenhum primeiro byte de resposta HTTP foi registrado. Os resultados não determinam a causa nem provam indisponibilidade geral do PNCP.
- R07–R08 usaram `Invoke-WebRequest -Method Get -UseBasicParsing -TimeoutSec 25 -MaximumRedirection 0` com `Accept: application/json`. R09–R12 usaram o mesmo método com tempo limite de 35 s. As consultas com `uf=MA` usaram 45 s. Em R13 o status 502 foi obtido da resposta associada à exceção HTTP.

| ID | GET de diagnóstico | Resultado |
| --- | --- | --- |
| D01 | `/pncp-consulta/v3/api-docs` | Timeout em 18,011 s, sem HTTP. |
| D02 | `/api/consulta/v3/api-docs/swagger-config` | Código 28 em 25,006 s, sem HTTP. TLS em 0,155 s. |
| D03 | `/app/editais?pagina=1` | Código 56 em 0,236 s, sem HTTP. TLS em 0,172 s. |

### Casos de dados

Use a base `https://pncp.gov.br/api/consulta`. Nas listagens, tanto `dataInicial` quanto `dataFinal` recebem a data indicada. Todas enviaram `codigoModalidadeContratacao=6` e `tamanhoPagina=10`. Para a publicação filtrada, `cnpj=01597627000134`.

| ID | Operação e parâmetros | Resultado observado |
| --- | --- | --- |
| R01 | `/v1/contratacoes/publicacao`, 20261201, página 1 | Timeout em 18,040 s, sem HTTP. |
| R02 | Mesmo de R01, página 2 | Timeout em 18,017 s, sem HTTP. |
| R03 | Mesmo de R01, com CNPJ | Timeout em 18,015 s, sem HTTP. |
| R04 | `/v1/contratacoes/atualizacao`, 20261201, página 1 | Timeout em 18,023 s, sem HTTP. |
| R05 | Mesmo de R01, data 20210101, controle para resposta vazia | Timeout em 18,006 s, sem HTTP. |
| R06 | `/v1/orgaos/01597627000134/compras/2026/48` | Timeout em 18,001 s, sem HTTP. |
| R07 | Mesmos parâmetros de R03 | **HTTP 200** em 22,406 s. Duas contratações, ambas com o CNPJ solicitado. A contratação de controle estava entre elas. |
| R08 | Mesmo caminho de R06 | **HTTP 200** em 20,117 s. `numeroControlePNCP` correspondeu ao controle público. O JSON expôs, entre outros campos, `anoCompra`, `sequencialCompra`, `dataPublicacaoPncp`, `dataAtualizacaoGlobal` e `existeResultado`. |
| R09 | Mesmos parâmetros de R01 | **HTTP 200** em 29,666 s. Página 1 de 161, total informado de 1.606 registros. Dez controles distintos na página. |
| R10 | Mesmos parâmetros de R02 | Timeout em 35,120 s, sem HTTP. A comparação entre páginas na amostra nacional ficou sem evidência. |
| R11 | Mesmos parâmetros de R04 | **HTTP 200** em 22,480 s. Página 1 de 536, total informado de 5.356 registros. Dez controles distintos na página. |
| R12 | Mesmos parâmetros de R05 | **HTTP 204** em 23,749 s, sem corpo. |
| R13 | Mesmos parâmetros de R01, com `uf=MA` | HTTP 502 em 18,184 s. |
| R14 | Mesmos parâmetros de R02, com `uf=MA` | **HTTP 200** em 28,311 s. Página 2 de 4, total informado de 33 registros. Dez controles distintos e dez registros com `dataPublicacaoPncp` e `dataAtualizacaoGlobal` projetados. |
| R15 | Mesmos parâmetros de R04, com `uf=MA` | Timeout em 45,026 s, sem HTTP. |
| R16 | Mesmos parâmetros de R13 | **HTTP 200** em 25,740 s. Página 1 de 4, total informado de 33 registros. Dez controles distintos. |
| R17 | Mesmos parâmetros de R14, logo após R16 | **HTTP 200** em 18,163 s. Página 2 de 4, total informado de 33 registros. Dez controles distintos. |

### Resultado do aceite S1-CA-03

**PASS nas amostras executadas.** Dos 17 GETs de dados, sete retornaram HTTP 200, um retornou HTTP 204, um retornou HTTP 502 e oito atingiram o timeout. Os processos PowerShell registraram os resultados por caso e terminaram com código 0.

- R07 confirmou o filtro de CNPJ para a amostra e trouxe as chaves `data`, `empty`, `numeroPagina`, `paginasRestantes`, `totalPaginas` e `totalRegistros`. R08 confirmou o mesmo controle pelo detalhe da API de Consultas.
- R16 e R17 tiveram os mesmos filtros e tamanho de página. Informaram 33 registros e quatro páginas, com três páginas restantes na primeira e duas na segunda. Os dois conjuntos de dez identificadores tiveram interseção zero. Ambas as páginas exibiram os campos de data em todos os registros amostrados. O resultado vale para esse par de requisições.
- R11 comprovou retorno paginado da rota de atualização de contratações. R12 comprovou HTTP 204 sem corpo na janela de controle. A segunda página nacional (R10) e o incremental por UF (R15) ficaram sem resposta HTTP.
- Permanecem pendentes os limites operacionais, a ordenação em janelas móveis, as fronteiras temporais e a cobertura de tipos de alteração, o comportamento do CNPJ alfanumérico e a validação positiva de contratos, aditivos e GETs por recurso da API de Integração. As amostras não estabelecem latência esperada ou causa dos timeouts e do HTTP 502.

## Sprint 6 — Metadados de documentos da contratação

O `GET /api/pncp/v1/orgaos/01597627000134/compras/2026/48/arquivos` retornou HTTP 200 com uma lista JSON de três documentos da contratação pública de referência. A amostra confirmou `sequencialDocumento`, `titulo`, `tipoDocumentoNome` e `dataPublicacaoPncp`. O request usou HTTPS, sem autenticação, sem redirecionamento, com limite de 256 KiB e 42 segundos. A aplicação monta o link de cada arquivo a partir do identificador consultado e do sequencial devolvido. Os bytes dos documentos ficaram fora da consulta. [Manual de Integração do PNCP, §11.8](https://pncp.gov.br/manual/pt-br/latest/contratacao/consultar_todos_documentos_de_uma_contratacao.html) · [Download oficial, §11.9](https://pncp.gov.br/manual/pt-br/latest/contratacao/baixar_documento_de_uma_contratacao.html)
