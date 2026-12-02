# Descoberta do PNCP

Verificação em **2026-12-01** na Sprint 1. **VERIFIED** identifica evidência no manual ou OpenAPI. Comportamento observado em produção tem evidência separada no [registro de validação](PNCP_VALIDATION.md). **PENDING** identifica lacunas. As decisões de implementação são **PROPOSED**.

## Fontes e fronteiras

| ID | Fonte e versão | Uso |
| --- | --- | --- |
| F1 | [Manual da API de Consultas v1.0](https://www.gov.br/pncp/pt-br/pncp/manuais/ManualPNCPAPIConsultasVerso1.0.pdf/@@display-file/file), §§3–4 e 6.3–6.6 | API pública de listagem em `https://pncp.gov.br/api/consulta`. |
| F2 | [OpenAPI da API de Consultas](https://pncp.gov.br/pncp-consulta/v3/api-docs), OpenAPI 3.1.0, API v1.0 | JSON obtido seguindo o `url` declarado pela [configuração Swagger](https://pncp.gov.br/api/consulta/v3/api-docs/swagger-config). O servidor relativo publicado é `/api/consulta`. |
| F3 | [Manual de Integração v2.6](https://pncp.gov.br/manual/pt-br/latest/singlehtml/), §§5, 7, 11 e 13 | API em `https://pncp.gov.br/api/pncp`. Inclui GETs por recurso e operações de manutenção autenticadas. O acesso público de cada GET requer evidência própria. |
| F4 | [Portal institucional](https://www.gov.br/pncp/pt-br) e [catálogo de manuais](https://www.gov.br/pncp/pt-br/pncp/manuais) | Referências oficiais e versões anunciadas. |
| F5 | [Comunicado 04/2024](https://www.gov.br/pncp/pt-br/central-de-conteudo/comunicados/2024/o4-2024-o-pncp-ficara-indisponivel-para-implantacao-de-melhorias) e [Comunicado 03/2025](https://www.gov.br/pncp/pt-br/central-de-conteudo/comunicados/2025/no-03-25-implantacao-da-consulta-aos-contratos-e-empenhos-por-data-de-atualizacao-no-pncp) | Evidência histórica das capacidades incrementais de contratações e contratos/empenhos. |
| F6 | [Histórico do Manual de Integração](https://pncp.gov.br/manual/pt-br/latest/historico_de_versoes/) e [documentos técnicos da Receita Federal](https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/documentos-tecnicos/cnpj) | Compatibilidade declarada com CNPJ alfanumérico. A aceitação por filtro continua PENDING. |

A [interface Swagger](https://pncp.gov.br/api/consulta/swagger-ui/index.html) apresentou timeout. F2 não declara esquema de autenticação global ou nas rotas mapeadas. A API de Integração descreve acesso JWT. A presença de `401` no OpenAPI de Consultas indica resposta possível e não estabelece por si só exigência de credencial.

Em 2026-12-02, o catálogo F4 continuava indicando o Manual de Consultas v1.0 e o Manual de Integração v2.6. O GET direto de F2 atingiu o timeout na nova rodada. A matriz abaixo usa a leitura do OpenAPI obtida em 2026-12-01. Os resultados operacionais por rodada estão no [registro de validação](PNCP_VALIDATION.md).

## Operações na API de Consultas

Rotas relativas a `/api/consulta`. Entradas de listagem ficam na query. Datas usam `AAAAMMDD` conforme F1. O intervalo indicado é o tamanho de página documentado em F2.

| Operação GET | Obrigatórios | Opcionais | Schema 200 e paginação | Fonte |
| --- | --- | --- | --- | --- |
| `/v1/contratacoes/publicacao` | `dataInicial`, `dataFinal`, `codigoModalidadeContratacao`, `pagina` | `cnpj`, `codigoModoDisputa`, `uf`, `codigoMunicipioIbge`, `codigoUnidadeAdministrativa`, `idUsuario`, `tamanhoPagina` | `PaginaRetornoRecuperarCompraPublicacaoDTO`, 10–50 | F1 §6.3, F2 |
| `/v1/contratacoes/atualizacao` | Mesmos de publicação | Mesmos de publicação | Mesmo DTO, 10–50. Consulta por atualização global. | F2, F5 |
| `/v1/contratacoes/proposta` | `dataFinal`, `pagina` | `codigoModalidadeContratacao`, `cnpj`, `uf`, `codigoMunicipioIbge`, `codigoUnidadeAdministrativa`, `idUsuario`, `tamanhoPagina` | Mesmo DTO, 10–50 | F1 §6.4, F2. Modalidade diverge entre fontes. |
| `/v1/contratos` | `dataInicial`, `dataFinal`, `pagina` | `cnpjOrgao`, `codigoUnidadeAdministrativa`, `usuarioId`, `tamanhoPagina` | `PaginaRetornoRecuperarContratoDTO`, 10–500 | F1 §6.6, F2 |
| `/v1/contratos/atualizacao` | Mesmos de contratos | Mesmos de contratos | Mesmo DTO, 10–500. Consulta por atualização global. | F2, F5 |
| `/v1/orgaos/{cnpj}/compras/{ano}/{sequencial}` | `cnpj` textual, `ano` inteiro e `sequencial` inteiro ≥ 1, no caminho | — | `RecuperarCompraDTO` | F2. F3 §11.5 documenta recurso equivalente na base de integração. |

F2 define `pagina` a partir de 1 nas listagens acima. O envelope de paginação contém `data` como lista, `totalRegistros`, `totalPaginas`, `numeroPagina`, `paginasRestantes` como inteiros e `empty` como booleano. F1 e F2 documentam `200`, `204`, `400`, `422` e `500` para as listagens. F2 também lista `401`. O cliente futuro deve aceitar corpo vazio em `204`.

### Identidade, datas e campos

- **Contratação** — F2 declara `numeroControlePNCP` textual, `anoCompra` e `sequencialCompra` inteiros, `orgaoEntidade`, `modalidadeId` e `situacaoCompraId`. O detalhe inclui `existeResultado`. Preserve o identificador e valide o vínculo com o escopo autorizado.
- **Datas** — F2 declara `dataPublicacaoPncp`, `dataInclusao`, `dataAtualizacao` e `dataAtualizacaoGlobal` como `date-time` nas contratações. F3 §11.5 descreve atualização global considerando itens, resultados, documentos e imagens de itens. Fuso efetivo, fronteiras da janela, ordenação e efeito de exclusões no incremental ficam PENDING.
- **Contrato** — F2 declara `numeroControlePNCP`, `numeroControlePncpCompra`, `anoContrato`, `sequencialContrato`, datas de publicação e atualização, inclusive global, e datas de assinatura e vigência. O vínculo com a compra tem grafia distinta do identificador próprio. O efeito dos termos sobre a atualização global permanece PENDING.
- **CNPJ** — `cnpj` na contratação e `cnpjOrgao` nos contratos são filtros textuais em F2. Preserve CNPJs numéricos, alfanuméricos e zeros iniciais. Valide aceitação real e semântica de origem e sub-rogação antes de assumir cobertura por filtro.

## Documentos, resultados e eventos

As rotas abaixo são relativas a `/api/pncp` em F3. São **VERIFIED** como documentação. Consumo sem credenciais, disponibilidade para a carteira e respostas reais seguem **PENDING**.

| Recurso | Operação documentada | Evidência |
| --- | --- | --- |
| Arquivos | GET `/v1/orgaos/{cnpj}/compras/{ano}/{sequencial}/arquivos` lista metadados e `sequencialDocumento`. GET no mesmo caminho com `/{sequencialDocumento}` recupera o arquivo. | F3 §§11.8–11.9 |
| Itens e resultados | GET `/v1/orgaos/{cnpj}/compras/{ano}/{sequencial}/itens` lista itens. Acrescente `/{numeroItem}/resultados` para consultar resultados por item, com `dataResultado` como data de homologação e campos de situação. O valor agregado não substitui evidência por item. | F3 §§11.13 e 11.17 |
| Histórico e suspensão | GET `/v1/orgaos/{cnpj}/compras/{ano}/{sequencial}/historico` é paginado e documenta inclusão, retificação ou exclusão por recurso. A situação 4 representa suspensão. A cobertura de transições e exclusões no feed global exige validação. | F3 §§7.13 e 11.19 |
| Contratos vinculados | GET `/v1/orgaos/{cnpj}/contratos/contratacao/{anoContratacao}/{sequencialContratacao}` consulta contratos/empenhos por contratação. Preserve o identificador próprio do contrato e o vínculo com a compra. | [F3 §13.10](https://pncp.gov.br/manual/pt-br/latest/contrato_empenho/consultar_contratos_ou_empenhos_de_uma_contratacao.html), F2 |
| Termos e aditivos | GET `/v1/orgaos/{cnpj}/contratos/{ano}/{sequencial}/termos` consulta termos. O tipo 2 indica aditivo. Retificação, rescisão, apostilamento e aditivo são conceitos distintos. | F3 §§7.20 e 13.22 |

## Divergências e lacunas

- F1 menciona cabeçalho para as entradas de §6.3. Exemplos e F2 as colocam na query. F1 admite página de até 500 em publicação e propostas. F2 declara 10–50 nessas rotas e no incremental de contratações. P07 confirmou a rejeição do tamanho 2 em publicação. Usar provisoriamente a faixa mais restrita.
- F1 §6.4 diverge internamente sobre modalidade em propostas abertas. F2 marca modalidade como opcional. Confirmação operacional PENDING.
- F1 §6.6 e F3 §13.10 documentam `numeroControlePNCPCompra`. F2 declara `numeroControlePncpCompra` no schema de contrato. Registrar a diferença por contrato de integração e verificar a grafia em resposta real antes de definir o adaptador.
- Quota de tráfego, ordenação estável, precisão dos timestamps, presença de campos fora das amostras, janelas máximas e periodicidade de atualização permanecem PENDING.
- A rodada de 2026-12-02 confirmou, nas amostras, filtro por CNPJ, detalhe, duas páginas sob os mesmos filtros, retorno da atualização de contratações e HTTP 204 sem corpo. A página 2 nacional e o incremental por UF ficaram sem resposta HTTP. A cobertura operacional está delimitada nos [resultados de S1-CA-03](PNCP_VALIDATION.md#resultado-do-aceite-s1-ca-03).
- O PNCP registra [manutenções programadas](https://www.gov.br/pncp/pt-br/central-de-conteudo/comunicados/2026/no-10-26-manutencao-preventiva-na-api-de-consulta-do-pncp-no-ambiente-de-producao-entre-os-dias-23-e-26-10-26). O [Comunicado 11/26](https://www.gov.br/pncp/pt-br/central-de-conteudo/comunicados/2026/no-11-26-atualizacao-tecnica-plataformas-adaptem-as-urls-usadas-para-acessar-as-apis-do-pncp) prevê alteração no tratamento de barras finais em produção em 17/12/2026. Usar as rotas documentadas sem barra final e reconfirmar após a mudança.

## Implicações propostas

1. Separar descoberta por publicação, atualização de contratações e atualização de contratos. Propostas abertas são uma visão complementar.
2. Deduplicar por fonte, escopo e `numeroControlePNCP` validado, com unicidade transacional. Comparar dados de domínio normalizados para registrar mudanças relevantes. Preservar identidades próprias de resultados e termos após verificação.
3. Sobrepor janelas para reconciliar alterações tardias ou paginação móvel. Persistir fatos e checkpoint consistentemente. Avançar a marca d'água após concluir a janela e reprocessar janelas incompletas.
4. Aplicar timeout, limites conservadores de concorrência e taxa, backoff exponencial com jitter para falhas transitórias e `Retry-After` quando disponível. Investigar erros de acesso ou parâmetros antes de repetir. Instrumentar atraso, estados e falhas de schema sem payloads ou dados pessoais nos logs.
5. Separar metadados de downloads. Validar origem e destino HTTPS, saída e redirecionamentos. Aplicar limites e quarentena. Links externos de processos exigem política própria.
6. Registrar resultados e homologações como cobertura funcional explícita após validar acesso às evidências por item. Vincular requisito, aceite e fase responsável para decisão do Product Owner.
