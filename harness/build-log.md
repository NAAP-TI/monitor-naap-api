# Build log

## 2026-12-01 — Sprint 0 — Project Foundation

**Branch** — `feature/00-project-foundation`.

**Objetivo** — estabelecer a fundação documental para revisão do Product Owner.

### Inventário

- Raiz e GitHub: `AGENTS.md`, `README.md`, `GOALS.md`, `PLANS.md`, `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `.gitignore`, `.gitattributes`, `.editorconfig`, `.env.example`, `.github/pull_request_template.md` e `.github/workflows/README.md`.
- Documentação: arquivos em `docs/architecture/`, `docs/requirements/`, `docs/integrations/`, `docs/database/`, `docs/security/`, `docs/quality/` e `docs/adr/`.
- Harness: `README.md`, `context/`, 16 roteiros em `build/`, duas listas em `code_review/` e este registro.
- Áreas de implementação futura: quatro arquivos `README.md`, um em cada diretório `backend/`, `frontend/`, `infrastructure/` e `tests/`.
- Arquivos preexistentes editados pela Sprint 0: nenhum. A pasta `.idea/` já existia e foi preservada. A lista de arquivos da sprint corresponde aos 64 caminhos sem rastreamento no Git.

### Inspeção e branch

- `git rev-parse --show-toplevel`, `git status --short`, `git branch --show-current`, `git log -5 --oneline`, `git remote -v` e `git ls-files`: raiz confirmada, branch inicial `master`, sem commits, sem remotos e sem arquivos rastreados. O status inicial mostrava `.idea/`.
- `Get-ChildItem -Force` e `rg --files --hidden --no-ignore`: inventário inicial de arquivos, com exclusão dos metadados do Git. Nenhum nome típico de credencial foi encontrado. A inspeção não leu o conteúdo de configurações do IDE.
- A inspeção usou `git -c safe.directory=<raiz>` após a checagem de propriedade do Git. A exceção foi limitada ao comando.
- `git switch --orphan feature/00-project-foundation`: após autorização do Product Owner, a primeira tentativa local falhou ao criar `.git/HEAD.lock`. A execução com permissão para gravar em `.git` foi bem-sucedida. `git status --short --branch` e `git branch --show-current` confirmaram a troca, sem commits.

### Verificações e resultados

- `git status --short --branch`, `git branch --show-current` e `git remote -v`: branch esperada, sem commits e sem remotos configurados. Cinco entradas preexistentes de `.idea/` apareceram no índice após a troca de branch. A sprint preservou o estado encontrado.
- `git diff --check` e `git diff --stat`: código de saída 0, sem apontamentos no diff de arquivos rastreados fora do índice. `git diff --cached --name-only` lista apenas as cinco entradas do IDE. A sprint não adicionou entregáveis ao índice.
- `git ls-files --others --exclude-standard` e verificação PowerShell: 64 caminhos sem rastreamento correspondem exatamente à árvore exigida, todos Markdown ou configuração estática. Os 64 arquivos passaram nas verificações de UTF-8 sem BOM, finais LF, quebra final, espaços finais e bytes nulos. Foram verificados 75 destinos Markdown locais.
- Verificação PowerShell: 25 requisitos funcionais têm aceite, fase e status inicial. Os 16 roteiros têm as seções exigidas. Cinco ADRs estão propostos, o modelo STRIDE tem 18 cenários e a matriz tem 11 ações. Foram conferidos delimitadores e títulos de seis blocos Mermaid.
- Verificação local de segredos: 16 variáveis de exemplo estão vazias e nenhum padrão inspecionado indicou credencial nos arquivos da sprint. `git check-ignore --no-index` confirmou 16 exclusões e as exceções para `.env.example` e `harness/build/`.
- `git check-attr text eol`: amostras Markdown, Python, TypeScript, YAML e `.env.example` usam LF. Amostra de arquivo BAT usa CRLF.
- **NOT_EXECUTED** — renderização Mermaid e varredura com Gitleaks. `Get-Command` confirmou que os executáveis não estavam disponíveis. A sprint não instalou dependências.
- **NOT_EXECUTED** — testes de aplicação, chamadas ao PNCP, validação de URLs externas e auditoria de arquivos fora do workspace. As atividades executadas ficaram restritas à inspeção autorizada, à troca da branch local, às edições no repositório e às verificações locais. Nenhuma publicação remota foi executada.

### Pendências e bloqueios

As [questões abertas](context/OPEN_QUESTIONS.md), os [ADRs](../docs/adr/README.md) e a evidência do PNCP aguardam as decisões e a fase apropriadas. A Sprint 1 depende de aceite e autorização do Product Owner.

**Status** — READY_FOR_REVIEW. Aceite do Product Owner PENDING.

## 2026-12-01 — Sprint 1 — Descoberta e validação do PNCP

**Branch** — `codex/01-pncp-discovery`, a partir de `efb7f25`. O Product Owner autorizou a incorporação da governança, a Sprint 1 e leituras públicas pontuais. O aceite formal da Sprint 0 continua pendente na [matriz histórica](build/sprint-00-acceptance.md).

**Objetivo** — consolidar o ciclo de desenvolvimento e confirmar o contrato documental e o comportamento observável do PNCP.

### Alterações

- Criados `docs/integrations/PNCP_VALIDATION.md` e `harness/build/sprint-00-acceptance.md`.
- Atualizados `AGENTS.md`, `CHANGELOG.md`, `PLANS.md`, `docs/integrations/PNCP_DISCOVERY.md`, `harness/README.md`, este build log, os roteiros das fases 0 e 1 e os documentos de contexto de estado, restrições e pendências.
- Nenhum arquivo removido. Nenhuma aplicação, dependência ou configuração executável introduzida.

### Execução e testes

- `git status --short --branch` e `git log -3`: base `main` inicialmente limpa em `efb7f25`. `git switch -c codex/01-pncp-discovery` criou branch local dedicada.
- Consulta oficial e extração com `Invoke-WebRequest` e `ConvertFrom-Json`: consulta do Swagger HTML expirou. A configuração foi obtida com HTTP 200 e apontou para o OpenAPI 3.1.0, também HTTP 200. Contratos e diferenças estão na [descoberta](../docs/integrations/PNCP_DISCOVERY.md).
- Sandbox local bloqueou o acesso de rede inicial. Com a leitura escalonada, foram feitos 12 GETs de dados. Os comandos PowerShell trataram as falhas e encerraram com código 0. Os resultados HTTP foram dois 400, um 403 e um 502. Oito pedidos atingiram o timeout sem HTTP. Uma resposta 400 confirmou mínimo de página 10 na publicação. Parâmetros, orçamentos e limitações estão no [registro de validação](../docs/integrations/PNCP_VALIDATION.md).
- `git diff --check HEAD` e verificação PowerShell saíram com código 0. Foram conferidos 13 Markdown (11 modificados e dois novos), UTF-8 com LF, 59 links locais, padrões estáticos de segredos, 20 critérios da Sprint 0, quatro critérios da Sprint 1 e 12 casos de dados. Testes de aplicação e GETs de dados da API de Integração ficaram NOT_EXECUTED.

### Revisão e resultado

A revisão independente conferiu fontes e o diff documental, sem achados altos ou críticos. As correções registram filtros e tempos limite para reproduzir as amostras, persistem os resultados de aceite, preservam a convenção de nomes dos 16 roteiros e distinguem grafias do campo de vínculo conforme a fonte.

Os critérios S1-CA-01, S1-CA-02 e S1-CA-04 têm evidência para revisão. S1-CA-03 está PARTIAL. Não houve resposta HTTP 200 ou 204 nas listagens de dados. A causa dos timeouts, 403 e 502 permanece indeterminada.

**Status** — BLOCKED na validação positiva de S1-03. A retomada deve validar paginação, filtros e incrementais em execução que obtenha resposta útil. Revisão do Product Owner pendente. A sprint preservou o índice e o commit base, sem push ou merge.

## 2026-12-02 — Sprint 1 — Retomada da S1-03

O Product Owner autorizou a retomada. A inspeção encontrou `main` limpa em `efb7f25` e `origin/codex/01-pncp-discovery` em `8b308b7`. O comando `git switch -c codex/01-pncp-discovery --track origin/codex/01-pncp-discovery` falhou inicialmente com código 1 por falta de permissão para gravar `.git/index.lock`. A execução autorizada fora do sandbox retornou 0 e criou a branch dedicada.

### Execução e evidências

- O catálogo oficial e os manuais confirmaram as versões documentadas de Consultas (v1.0) e Integração (v2.6). A listagem pública forneceu o controle de publicação. O OpenAPI direto voltou a atingir o timeout. Sua versão permanece referenciada pela leitura bem-sucedida de 2026-12-01.
- O primeiro GET local com `curl.exe` retornou código 6 por falha de DNS no sandbox. Fora dele, os GETs com `curl.exe` e `Invoke-WebRequest` foram executados com prazo finito e TLS normal, usando somente amostras públicas. Os scripts registraram os resultados por caso e saíram com código 0.
- Em 17 GETs de dados houve sete HTTP 200, um 204, um 502 e oito timeouts. O filtro por CNPJ recuperou a contratação de controle e o detalhe confirmou seu identificador. Com os mesmos filtros no Maranhão, as páginas 1 e 2 retornaram dez identificadores cada, sem interseção. A atualização de contratações retornou dados e a janela de controle retornou 204 sem corpo. [Parâmetros, códigos e tempos](../docs/integrations/PNCP_VALIDATION.md#retomada-em-2026-12-02).
- Foram atualizados a descoberta, a validação, o roteiro da Sprint 1, o estado atual, o changelog e este registro. Dados retornados ficaram em memória e a evidência preserva apenas projeções. Testes de aplicação, downloads e GETs de dados da base de Integração ficaram **NOT_EXECUTED**.

### Verificação e revisão

- **PASS** — `git diff --check` e `git diff --cached --exit-code`, código 0. O índice permaneceu sem alterações.
- **PASS** — Verificação local com `node -`, código 0. Conferidos UTF-8 sem BOM, finais LF, padrões selecionados de credenciais, 23 links locais incluindo três âncoras, 17 casos de dados, três diagnósticos, quatro critérios e quatro tarefas. A primeira execução do verificador falhou na asserção de texto acentuado por causa da codificação de entrada do console. A asserção corrigida com escapes Unicode passou.
- A revisão independente recalculou os resultados e encontrou uma ambiguidade de baixa gravidade. A interpretação de 2026-12-01 foi datada para distinguir as lacunas daquela rodada das observações de 2026-12-02. A revisão não encontrou problemas de gravidade alta ou crítica.

**Status** — READY_FOR_REVIEW. S1-CA-03 tem resultado positivo nas amostras. Ordenação em produção, limites, cobertura temporal e recursos adicionais seguem pendentes. O trabalho ficou no diff local, com aceite da Sprint 1 pendente.

### Aceite e autorização de avanço

Em 2026-12-02, após receber o relatório de revisão, o Product Owner respondeu “Pode commitar e fazer o push e seguir para a próxima fase.” A Sprint 1 passou a **APPROVED**. A autorização abrange o commit e o push de encerramento na branch da Sprint 1 e o início da Sprint 2.

## 2026-12-02 — Sprint 2 — Base Docker de desenvolvimento

O commit `2c9fb26` da Sprint 1 foi publicado com `git push origin HEAD:refs/heads/codex/01-pncp-discovery`, código 0. A Sprint 2 partiu desse commit em `codex/02-infrastructure`, com trabalho local.

Foram definidos dois serviços de desenvolvimento com imagens oficiais fixadas por digest no Docker Hub, rede privada sem publicação de portas, volumes nomeados e segredos em arquivos locais. O workflow prepara credenciais descartáveis e verifica saúde, autenticação, isolamento e persistência com dados sintéticos. O armazenamento de objetos e os runtimes de aplicação continuam em avaliação. Permanecem os limites de escopo e aprovação dos ADRs.

### Verificações

| Comando ou evidência | Resultado |
| --- | --- |
| `docker-compose -f infrastructure/compose.yaml config --quiet` e `config --format json`, Compose 5.8.1 verificado pelo SHA-256 do release | **PASS**, código 0. Dois serviços, digests, rede interna, nome de projeto substituível, ausência de portas, volumes, healthchecks e atribuições de segredos conferidos. |
| `git check-ignore --no-index` nos dois caminhos de segredo | **PASS**, código 0. Os arquivos de senha e configuração Redis ficam fora do Git. |
| `actionlint -no-color .github/workflows/infrastructure.yml`, versão 1.7.12 verificada pelo SHA-256 do pacote | **PASS**, código 0. O primeiro comando, que usava uma opção de cor inválida, foi corrigido. |
| `bash --noprofile --norc -n -s` em dois blocos do workflow | **PASS**, código 0. Foi necessário usar Git Bash fora do sandbox após a inicialização MSYS ser negada no sandbox. |
| `git diff --check`, `git diff --cached --exit-code` e verificação local com `node -` | **PASS**, código 0. Conferidos dez arquivos, UTF-8 sem BOM, finais LF, 32 referências locais e padrões selecionados de credenciais. O índice permaneceu sem mudanças. |
| `docker-compose -f infrastructure/compose.yaml ps` e `wsl.exe --status` | Compose saiu com código 1 por falta do pipe `docker_engine`. Fora do sandbox, WSL informou indisponibilidade e saiu com código 50. Docker e Podman ficaram ausentes no PATH. |
| Inicialização, autenticação, isolamento e persistência com contêineres e execução do GitHub Actions | **NOT_EXECUTED**. Docker Engine indisponível neste host e workflow local. |

A revisão independente apontou o risco de compartilhar o nome do projeto entre checkouts no mesmo daemon. O procedimento agora orienta nome distinto por ambiente. A geração de segredo no CI também passou a propagar a falha do OpenSSL antes de gravar a configuração. A revisão estática final não encontrou achados médios, altos ou críticos remanescentes.

**Status** — BLOCKED na validação de execução. Prosseguir com o teste sintético em Docker Engine autorizado. Aceite da Sprint 2 pendente.

### Preparação do Ubuntu de testes

O Product Owner informou que dispõe de Ubuntu com Docker e indicou o destino SSH de testes. O destino permanece fora do código e dos pacotes. A Sprint 2 usa o servidor para validação sintética temporária. Implantação persistente e produção permanecem na fase de implantação.

- `deploy-test.ps1` empacota apenas o Compose e o teste sintético. O pacote segue pelo stdin de uma sessão SSH com chave de host verificada e sem encaminhamentos. O bootstrap confere SHA-256, e o teste recusa colisões por nome ou rótulo antes de criar recursos.
- `smoke-test.sh` passou a ser o ponto de entrada do Ubuntu e do GitHub Actions. Ele usa socket Unix local, cria credenciais sintéticas, confirma persistência dos volumes após recriar os contêineres e limpa os recursos temporários do próprio projeto.
- **PASS** — Parser do PowerShell, conteúdo do tar, exclusão de `.deploy.local` e arquivos de segredo, `actionlint` e `bash -n` do teste e do bootstrap. A tentativa com nome de projeto fora do padrão foi recusada com código 2.
- **PASS** — Fixture local de SSH com PowerShell 7, código 0. Conferiu a seleção do executável, as opções SSH, o argumento remoto, os bytes do tar sem BOM, o hash e a lista de entradas. A revisão independente motivou a sessão única, a propagação de falhas de decodificação, o teste de colisões por nome e a codificação binária explícita.
- **PASS** — Fixture de Docker apresentou um volume preexistente sem rótulo com o nome esperado. O teste recusou o projeto com código 2 antes de criar recursos.
- **BLOCKED** — Checagem SSH somente leitura com `BatchMode=yes`, verificação estrita da chave e tempo limite de conexão de 12 s. Código 255, timeout na porta 22. O pacote não foi transferido e S2-CA-03 continua **NOT_EXECUTED**.
- **BLOCKED na autenticação** — Após reconectar a rede, a checagem SSH chegou à etapa de autenticação e retornou código 255 com `Permission denied (publickey,password)`. Entre os sete caminhos de identidade configurados, nenhum arquivo estava presente, e o `ssh-add -l` retornou código 2. A checagem de diagnóstico registrou zero chaves oferecidas. A validação do Docker e S2-CA-03 continuam **NOT_EXECUTED**. Nenhum pacote foi enviado.
- **PASS em simulação local** — A opção `-Interactive` habilita o prompt do SSH no terminal do operador. O teste com executável SSH simulado verificou os dois valores de `BatchMode`, verificação estrita da chave do host e integridade binária do pacote. A autenticação e o teste no Ubuntu aguardam execução pelo operador.
- **FAIL no Ubuntu** — Na execução interativa reportada pelo operador, Docker Engine 29.9.3 e Compose 5.7.1 baixaram as imagens e inicializaram os dois serviços. O teste parou quando o PostgreSQL aceitou a senha inválida via TCP em `127.0.0.1`. A saída registra a remoção dos dois contêineres, dos volumes e da rede de teste. A persistência após recriação não foi exercitada.
- **Correção e verificação local** — O Compose passa `--auth-host=scram-sha-256` ao `initdb` em volumes novos. O teste negativo requer a mensagem de rejeição por autenticação e recusa falhas de transporte como evidência. `docker-compose config --format json`, `bash -n`, fixture Bash de três resultados e `git diff --check` passaram com código 0. A revisão independente ficou sem achados. A correção aguarda nova execução no Ubuntu.
- **PASS no Ubuntu** — O Product Owner enviou a saída final de `deploy-test.ps1 -Interactive` para o projeto `naap-monitor-test-5e0c68ac99fc4bc985524ccbfcf202e7`. O trecho contém `PASS: volumes preservados após recriação.` e `Validação da infraestrutura concluída.` O teste só chega a esses marcadores após saúde dos serviços, rede interna, ausência de portas publicadas, verificações de credenciais e releitura dos dados sintéticos de PostgreSQL e Redis após recriação. A saída confirma a remoção dos dois contêineres, dos dois volumes temporários e da rede de teste. O trecho não exibe código de saída numérico. A execução do workflow no GitHub continua **NOT_EXECUTED**.

**Status atualizado** — READY_FOR_REVIEW. Aceite da Sprint 2 pendente.
