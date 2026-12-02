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

## Interpretação

- O caso P07 confirma o mínimo 10 em publicação. O máximo 50 nessa rota e os limites das demais rotas têm evidência de OpenAPI.
- Oito timeouts, um HTTP 403 sem corpo e um HTTP 502 sem JSON não determinam a causa da falha. Nenhuma consulta de dados retornou 200 ou 204. A validação operacional de paginação, CNPJ, casos sem resultados e incrementais continua **PENDING**.
- A lista de observações não estabelece SLA, limite de tráfego ou ordenação estável.
- A evidência de anexos, resultados por item e termos é documental. Os GETs da base de integração e o download de arquivos ficaram **NOT_EXECUTED**.

Em uma nova execução autorizada, usar uma janela curta com resultados conhecidos, tamanho 10 e validar página 1 e página 2 sob os mesmos filtros. Registrar esquema, contagens e interseção dos controles sem guardar payloads. Validar amostras de CNPJ, escopo de atualização global e GETs essenciais por recurso antes de depender deles na implementação.
