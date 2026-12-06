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

## 2026-12-02 — MVP local de licitações do PNCP

O Product Owner aprovou a Sprint 2 e autorizou um demonstrador com consumo real. O pull com permissão de gravação em `.git` confirmou `main` sincronizada com `origin/main` em `73fc218`. A implementação foi feita em `codex/mvp-pncp`.

- Criados backend FastAPI, adaptador HTTPX, armazenamento via Psycopg, painel sem etapa de build, Compose do MVP, bootstrap do PostgreSQL, script de início, teste ao vivo e [roteiro](build/mvp-pncp.md). Os segredos gerados permanecem em caminhos ignorados e fora do contexto de build.
- Imagem oficial Python 3.12 em Bookworm fixada por digest verificado no pull. Versões diretas do backend verificadas no PyPI oficial. PostgreSQL reutiliza a imagem fixada na Sprint 2.
- **PASS** — `infrastructure/mvp/start.ps1` validou o Compose, construiu a imagem e iniciou os serviços saudáveis. Apenas o painel publicou porta no host, em `127.0.0.1:8010`. A página e `/api/saude` retornaram HTTP 200.
- **PASS** — Intervalo invertido foi rejeitado com HTTP 422 e origem web externa foi rejeitada com HTTP 403.
- **PASS** — `infrastructure/mvp/verify-live.ps1`, código 0. Pregões eletrônicos do Maranhão de 01/12/2026, 33 registros em quatro páginas. A primeira retornou dez registros em 26,89 s e a segunda dez em 19,90 s. Não houve sobreposição de identificadores. O PostgreSQL devolveu os mesmos identificadores e horário de coleta em ambas.
- **PASS** — Navegador mostrou os dados reais. Buscar Timon reduziu a primeira página a dois resultados, o detalhe mostrou o vínculo com o registro oficial, a segunda página salva teve dez registros e a consulta iniciada pelo botão mostrou `Resposta do PNCP`.
- **PASS** — `node --check`, `python -m compileall`, parser PowerShell e `git diff --check HEAD`. O ambiente Docker local está disponível e permaneceu ativo para a demonstração.
- A revisão independente apontou quatro melhorias de média severidade em reexibição após falha, identificação dos filtros iniciais, prazo total de rede e recuperação da inicialização. Os pontos foram tratados com restauração da consulta salva, identificação da janela de demonstração, timeout absoluto e procedimento de recuperação sem exclusão do volume. O painel também passou a mostrar horário de encerramento quando disponível. Validação de CNPJ é de formato.

**Status** — READY_FOR_REVIEW. Sem publicação, commit ou push nesta entrega. O MVP usa uma consulta manual e dados públicos em ambiente local, sem definir o escopo das demais sprints.

## 2026-12-02 — Registro da visão de produto

O Product Owner confirmou monitoramento contínuo por carteira, isolamento por grupo e entrega de alertas factuais oficiais por Slack, e-mail e WhatsApp. Mensagens com análise ou recomendação continuam sujeitas a revisão humana. Esta decisão orienta o desenho dos canais e não autoriza um disparo nesta sessão.

O [documento de produto](../docs/requirements/PRODUCT_REQUIREMENTS.md) registra, para uma etapa futura, checklist do contador, acompanhamento da equipe pelo líder, evolução do trabalho no dashboard e possíveis premiações. A sessão atualiza apenas documentação. As regras de reconhecimento ficam pendentes.

## 2026-12-02 — Sprint 3 — Banco de carteiras por tenant

O Product Owner autorizou a Sprint 3 com PostgreSQL compartilhado, grupo como fronteira do tenant e validação em banco separado. A branch `codex/mvp-pncp` foi mantida para preservar o trabalho local em andamento.

- Criados migração 0001, trilha de versões, schema de carteiras, auditoria e suíte local de validação. O papel de execução tem RLS e permissões restritas. O [guia](../infrastructure/database/README.md) registra a fronteira de confiança e a conexão por transação.
- **PASS** — `pwsh -File infrastructure/database/verify.ps1`, código 0, PostgreSQL 17.12 em contêiner descartável sem rede. A suíte confirmou reaplicação sem duplicar a versão, rollback diante de papel preexistente, integridade das atribuições, acesso restrito por tenant e auditoria persistida. Duas escritas concorrentes registraram um único evento.
- **PASS** — Backup e restauração em outro banco do mesmo cluster recuperaram registros, auditoria e RLS com o papel global existente. Restauração em outro cluster ficou **NOT_EXECUTED**.
- **PASS** — `git diff --check HEAD`, parser PowerShell, formatação dos arquivos novos e configuração Compose do MVP. A saúde HTTP do MVP retornou `ok`. O volume do MVP permaneceu fora dos testes.
- Revisão independente sem achados altos ou críticos. Foram explicitados o uso de tenant confiável na transação, o escopo da restauração e os casos de entidade na prefeitura errada e alteração não permitida de vínculo.

**Status** — READY_FOR_REVIEW. A autenticação, a autorização por contador, a coleta e os canais de entrega pertencem às próximas fases. Sem commit ou push.

## 2026-12-02 — Sprint 4 — Login e Minhas Carteiras

O Product Owner aprovou a Sprint 3, autorizou login e Minhas Carteiras e solicitou documentação de deploy em VPS Ubuntu administrado com Portainer. A entrega usa credenciais locais provisionadas pelo operador e a mesma branch de trabalho `codex/mvp-pncp`.

- **PASS** — `pwsh -File infrastructure/auth/verify.ps1`, código 0. Stack, imagem e segredos de teste exclusivos. A suíte verificou autenticação, limite de tentativas, proteção contra retorno da senha em erro de validação, tenant derivado da sessão, isolamento entre contadores e entidades, revogação, expiração, logout e desativação. A consulta pública retornou HTTP 200 sem sessão e sem fazer requisição externa durante o teste.
- **PASS** — Configuração JSON gerada para o Portainer e validada por `docker compose -f - config --quiet`. PostgreSQL interno, migração antes da aplicação e apenas a porta local no loopback. Implantação em Portainer remoto, certificado HTTPS e SSO/MFA ficaram **NOT_EXECUTED**.
- **PASS** — Atualização de `naap-monitor-mvp` no Docker local. Migrações com saída 0, API saudável, mesma identidade de volume e dez registros já salvos do PNCP conferidos antes e depois. A página Minhas Carteiras retorna 200 e a API protegida retorna 401 sem login. A tela de login foi aberta no navegador.
- Revisão independente sem achados altos ou críticos. Ajustados tag descartável, limite por usuário, revalidação de sessão ao retornar à aba e normalização da origem HTTPS.

**Status** — READY_FOR_REVIEW do recorte local. O [guia Ubuntu com Portainer](../docs/operacao/DEPLOY.md) descreve instalação e primeiro acesso. As contas de teste ficaram na stack descartável. Sem commit, push ou implantação remota.

## 2026-12-02 — Sprint 4 — Interface e administração temporária local

**Tarefa S4-ADMIN-LOCAL**. O pedido autorizou melhorias de interface e uma conta temporária para testar o cadastro de usuários e times de contadores. O fluxo reaproveita login, provisionamento, tenant por grupo e auditoria. A referência visual orientou a navegação escura e os cartões compactos. A primeira etapa do fluxo é criar um grupo, seguida pelo cadastro de um contador vinculado.

- **PASS**, código 0 — `pwsh -NoProfile -File infrastructure/auth/verify.ps1`. A stack descartável aplicou a migração 0003 e confirmou grupo criado, contador criado e autenticado, contagem, auditoria, expiração, rejeição de grupos de outro administrador, negação a contador, validação de entrada, rejeição de papéis extras, origem obrigatória e tratamento de duplicatas. Os testes anteriores de sessão, revogação, consulta pública e escopo de carteiras também passaram.
- **PASS**, código 0 — `pwsh -NoProfile -File infrastructure/mvp/temporary-admin.ps1`. A stack local ficou saudável com o mesmo volume e dez registros de cache antes e depois da atualização. A conta criada expira em 24 horas. A senha ficou em arquivo ignorado pelo Git, protegido pela conta Windows.
- **PASS**, código 0 — Playwright com Chrome headless. Em 375, 768 e 1440 px, login, consulta e administração couberam na largura da tela, com a rolagem da tabela localizada. Foram exercitados entrada pelo teclado, acesso à administração, estado sem grupos, logout, busca local por Timon, abertura de detalhe e fechamento com Escape. A primeira rodada consultou o estado desabilitado no próprio `fieldset`, e a segunda tentou pressionar Enter antes de o link aparecer. A rodada final aguardou o link e conferiu o controle herdado desabilitado.
- **PASS**, código 0 — `node --check`, `python -m compileall`, parser PowerShell, `git diff --check HEAD` e Compose do Portainer gerado e validado. O gerador removeu o modo de teste mesmo com a variável local ativada.

A revisão conferiu negação fora do escopo, expiração na autenticação e nas operações de escrita, consultas parametrizadas, ausência de permissões diretas de escrita para a API e separação da credencial da versão do código. Sem achados altos ou críticos após a revisão. O modo de teste fica desabilitado em configuração padrão e com origem pública. Os contadores e grupos persistem para o operador depois da expiração da conta administrativa. Atribuições de municípios seguem pelo operador. Implantação remota e MFA privilegiado ficaram **NOT_EXECUTED** neste recorte.

**Status** — READY_FOR_REVIEW. Sugestão de commit: `feat: adicionar administração temporária de grupos no MVP local`.

## 2026-12-02 — MVP local — Redesenho da interface

**Tarefa MVP-INTERFACE**. Após a revisão do Product Owner, a interface foi recomposta com base na referência enviada. A consulta pública passou a ter navegação grafite, faixa de quatro indicadores, gráficos de municípios e de situações, e filtros abaixo da visão geral. Os gráficos e o valor estimado usam os registros da página do PNCP. Minhas Carteiras ganhou uma entrada em duas colunas e cartões de perfil e carteira. Administração reaproveita o mesmo layout. A entrega envolve HTML, CSS e JavaScript do MVP local.

- **PASS**, código 0 — `pwsh -NoProfile -File infrastructure/mvp/start.ps1`. Imagem refeita e aplicação saudável no Docker local, com o PostgreSQL existente e o modo de administração anterior.
- **PASS**, código 0 — Playwright e Chrome headless em 375, 768 e 1440 px. Conferidos soma e contagens com a resposta salva, gráficos, filtro local, detalhe pelo teclado, página seguinte, login, carteiras e administração autenticadas. Respostas sintéticas exercitaram ausência de cache, município omitido, situações distintas e distinção entre zero e valor ausente.
- **PASS** — A aba aberta de Minhas Carteiras foi recarregada no Chrome e apresentou a nova área do contador. As capturas do painel e do login foram inspecionadas.
- **PASS**, código 0 — `node --check frontend/mvp/dashboard.js` e `git diff --check HEAD`.

**Status** — READY_FOR_REVIEW. Sugestão de commit `feat: redesenhar painel e telas de acesso do MVP`.

## 2026-12-03 — Sincronização e guias operacionais

O Product Owner autorizou a sincronização das atualizações feitas em casa e solicitou documentação de deploy, migração e primeiro administrador. `git fetch origin` encontrou `0a3d927` em `origin/main`. O rascunho local da Sprint 3, incluindo os arquivos não rastreados, foi preservado no stash identificado como “NAAP: preserve local Sprint 3 draft before syncing home changes”. O commit remoto traz a implementação de banco de carteiras em `infrastructure/database/`.

`git pull --ff-only origin main` atualizou `main` de `73fc218` para `0a3d927`, código 0. `git branch --no-merged main` não apontou branches locais com commits a integrar. A documentação ficou em `codex/docs-deploy-security`, com trabalho local.

- **PASS** — Revisão dos três guias contra os arquivos Compose, renderizador do Portainer, migrações, CLI e telas do MVP. A revisão independente motivou correções na homologação HTTPS, na verificação de concessões sobrepostas e na validação do diretório de backup.
- **PASS**, código 0 — Checagem `bash -n` dos 21 exemplos Bash, validação de links locais e `git diff --check`.
- **PASS**, código 0 — `docker-compose config --format json`, `python infrastructure/auth/render-portainer.py` e validação da definição gerada com `docker-compose config --quiet`. A definição gerada conservou o bind em loopback e desabilitou a administração temporária.
- **NOT_EXECUTED** — Implantação em Ubuntu/VPS, restauração entre hosts e operação real na tela de administração. O fluxo permanente de administração está documentado como proposta e aguarda implementação e aceite.

## 2026-12-03 — Preparação da homologação persistente no Ubuntu local

O Product Owner autorizou iniciar a implantação de teste no Ubuntu local. O pré-teste SSH, com verificação estrita da chave e `BatchMode=yes`, chegou à autenticação e saiu com código 255 e `Permission denied (publickey,password)`. Nenhum arquivo foi enviado nessa tentativa.

Foi criado um pacote via `git archive` com caminhos selecionados da revisão `0a3d927`, fora do conteúdo versionado em `tmp/naap-homolog-0a3d927/`. O lançador interativo verifica SHA-256, prepara `~/naap-monitor-homolog/stack` e usa o projeto Docker `naap-monitor-homolog`, volume próprio e HTTP em `127.0.0.1:8011`. Gera segredos no Ubuntu e mantém a administração temporária desabilitada. A revisão independente motivou preservar os modos de leitura do tar para os mounts, tornar a preparação atômica e vincular a retomada ao mesmo Engine.

- **PASS**, código 0 — Parser PowerShell, `bash -n`, verificação de caminhos no arquivo, transporte binário com SSH simulado e `docker-compose config --format json`. A configuração confirmou bind de loopback, porta 8011, volume dedicado e administração temporária desabilitada.
- **NOT_EXECUTED** — Construção, inicialização, migrações e acesso por túnel no Ubuntu. O próximo passo é executar o lançador no terminal do operador com autenticação interativa.

### Retorno da execução na homologação

- **PASS no Ubuntu, evidência enviada pelo Product Owner** — A execução interativa construiu a imagem `naap-monitor:homolog-0a3d927` e deixou os serviços `mvp` e `postgres` saudáveis. `portfolio-migrations` terminou com código 0. O painel publicou `127.0.0.1:8011 -> 8010/tcp`, e a rota `/api/saude` respondeu `{"status":"ok"}`.
- **NOT_EXECUTED neste retorno** — Acesso pelo túnel, primeiro login e isolamento de carteiras na homologação. Publicação em produção não faz parte desta execução.

## 2026-12-03 — Preparação do motor de monitoramento

O MVP homologado já possui o cliente de consulta manual do PNCP e as tabelas de contratações e eventos por tenant. O [roteiro da Sprint 5](build/phase-05-pncp-monitoring.md) registra a proposta de iniciar por coleta manual, paginação, deduplicação e retomada com dados sintéticos. A frequência e o agendador seguem pendentes para revisão após esse incremento.

O teste local de acesso ao túnel na porta 8011 recebeu `curl` código 7. A checagem SSH sem interação chegou à autenticação e saiu com código 255. Esses resultados não contradizem a saúde registrada na execução do operador. Primeiro login e verificação de carteira no Ubuntu continuam **NOT_EXECUTED** nesta sessão.

**Status** — PLANNING da Sprint 5, com aceite da Sprint 4 e autorização do primeiro incremento pendentes do Product Owner.

## 2026-12-03 — Verificador de login da homologação

O Product Owner escolheu validar o login antes de trabalhar com dados reais. O teste local de conexão ao túnel na porta 8011 retornou `curl` código 7. O [verificador](../infrastructure/auth/verify-homolog-login.ps1) usa dois logins digitados pelo operador, dois grupos distintos e listas de entidades esperadas sem CNPJ em comum. Ele testa negação sem sessão, administração temporária desabilitada, login, comparação exata da carteira e acesso recusado após logout. A saída usa apenas rótulos de teste.

- **PASS**, código 0 — Fixture HTTP em loopback com PowerShell 7, senhas sintéticas, cenário positivo, retorno indevido de entidade, senha recusada e redirecionamento recusado. A checagem verificou limpeza das sessões simuladas e ausência de credenciais, IDs e nomes na saída. Um primeiro teste detectou que o tipo de sessão exigia carregar o módulo Utility antes da primeira consulta. A correção passou na nova execução.
- **NOT_EXECUTED** — Login e isolamento no Ubuntu. Aguardam o túnel e as duas contas de teste no terminal do operador. O [roteiro de acessos](../docs/security/PRIMEIRO_ADMIN.md) registra o procedimento.

## 2026-12-03 — Primeiro administrador geral na homologação privada

O Product Owner confirmou que a primeira conta é de administração geral, sem CNPJ ou carteira, para cadastrar grupos, usuários, municípios, entidades e acessos pelo navegador. O bootstrap interativo cria uma única conta nominal. A migração 0004 usa papel, tabela e cookie de sessão próprios para a administração. O papel comum recebe somente credenciais ordinárias por RLS e não tem execução das funções de Gestão. Cada mudança bem-sucedida grava a ação e o identificador do administrador no grupo gerenciado. A recuperação da conta e o acesso privilegiado por origem pública permanecem pendentes.

- **PASS**, código 0 — `psql -f .../migrate.sql` no PostgreSQL 17.12 descartável, de 0003 para 0004 e reexecução sem reaplicar. `infrastructure/auth/verify_http.py` executado contra Uvicorn e PostgreSQL locais, com bootstrap único, cadastro, acesso granular, revogação de carteira e sessão, auditoria, recusa por origem, grupos de teste fora da Gestão e tentativa de usar uma sessão ordinária fabricada. A origem pública recusou a rota e o login privilegiado. Apenas dados sintéticos.
- **PASS**, código 0 — Parser PowerShell, `bash -n`, `node --check`, `git diff --check` e `docker-compose config --format json` com ambiente de teste explícito. Dois TARs do mesmo conteúdo tiveram SHA-256 igual. A simulação do lançador confirmou backup antes da migração, troca da aplicação, reexecução e retorno à imagem anterior após falha injetada no Compose. O teste de atualização usou dublês de Compose e HTTP.
- **REVIEW** — A revisão independente apontou a possibilidade de fabricar uma sessão com a credencial comum e a falta de travessia dos diretórios de migração. Foram adicionados isolamento de papel e sessões no banco, teste HTTP negativo e modos de leitura explícitos nos binds. O guia de migração passou a prever invalidação das sessões comuns e gerais no destino.
- **NOT_EXECUTED** — Atualização da stack Ubuntu, criação da conta nominal e login no navegador de homologação. O operador executa o [roteiro do primeiro administrador](../docs/security/PRIMEIRO_ADMIN.md) via SSH interativo. O aceite da Sprint 4 segue com o Product Owner.

## 2026-12-03 — Perfil autenticado e preferências de avisos

O Product Owner informou que o acesso inicial de administrador geral funcionou no Ubuntu e pediu que o login anteceda o perfil, a carteira e a consulta. A origem da consulta continua sendo o PNCP. O perfil guarda por conta as preferências de novas licitações, retificações e suspensões e prazos. As preferências registram alterações em auditoria. Ativação de coleta e entrega de avisos seguem nas fases correspondentes.

- **PASS**, código 0 — PostgreSQL 17.12 e Uvicorn descartáveis, migração da revisão 0004 para a 0005 e reexecução. `infrastructure/auth/verify_http.py` confirmou proteção de páginas e APIs, bloqueio de HTML por `/static`, proteção após logout e expiração, preferência persistente entre sessões e recusa de origem incorreta, de campos fora do contrato e de sessão de navegador trocada. As checagens de administração comum e temporária e de administrador geral passaram.
- **PASS**, código 0 — A consulta autenticada com resposta PNCP sintética e a releitura pelo cache do PostgreSQL passaram. A origem pública recusou o acesso administrativo privilegiado como antes. `node --check`, parser PowerShell e `git diff --check` passaram.
- **PASS em simulação**, código 0 — `bash -n`, pacote determinístico e atualização da stack original e de uma release instalada pelo lançador. O teste simulado refez a instalação e acionou rollback após falhas. O runner estável aponta para o marcador trocado somente após a checagem.
- **REVIEW** — A revisão separada apontou risco de aba antiga e de dois arquivos de controle do deploy. As telas autenticadas passaram a verificar o identificador da sessão da página, reagir à troca de conta e compartilhar o fluxo de saída. O atualizador passou a trocar somente o marcador de revisão.
- **NOT_EXECUTED** — Atualização e navegação no Ubuntu com esta revisão, consulta externa a PNCP e entrega de avisos. A descoberta de lances depende da identificação do portal e permanece registrada em [questões abertas](context/OPEN_QUESTIONS.md).

## 2026-12-04 — Refatoração visual do front-end da Sprint 4

**Status** — READY_FOR_REVIEW no recorte visual solicitado. A interface em `frontend/mvp` usa a paleta malva, ameixa e dourado inspirada no site da NAAP. A entrega inclui ilustração estática 3D no login, cartões auxiliares no perfil, filtros antes dos indicadores na consulta e estilos compartilhados com Gestão e Administração. A alteração foi restrita à camada visual e aos elementos de navegação para rotas existentes.

- **PASS**, código 0 — `node --check` nos seis scripts do MVP e `git diff --check` nos arquivos da entrega.
- **PASS**, código 0 na reexecução — Cálculo de contraste relativo com Node. Os pares avaliados de texto variaram entre 6,31:1 e 7,89:1. A primeira execução retornou código 1 para a borda dos campos, com 2,84:1. A tonalidade foi ajustada e atingiu 3,42:1.
- **PASS com fixture sintética** — Capturas do login anterior e refatorado, do perfil em desktop e celular e da consulta em desktop. Verificados foco de usuário para senha com Tab, entrada e saída, exibição de carteiras, salvamento de preferências, paginação, abertura e fechamento de detalhes com Escape, link de origem, busca local sem correspondência, resposta simulada da consulta, recusa simulada de Gestão e Administração e ausência de rolagem horizontal de página nas larguras comparadas. Na consulta estreita, a tabela permaneceu em sua região de rolagem.
- **NOT_EXECUTED** — Regressão integrada com Docker e PostgreSQL, autenticação e isolamento reais de tenants, expiração real de sessão, consulta real ao PNCP, falha de origem PNCP e operações privilegiadas na homologação. Docker não estava disponível no executor. Os testes com fixture exercitam a interface.
- **REVIEW** — Diff revisado para conferir controles de formulário, IDs e rotas usados pelo JavaScript, carregamento protegido pela sessão e ausência de alterações no backend, em dependências ou no deploy. Nenhum achado alto ou crítico identificado na revisão do incremento visual.

Sugestão de commit: `refactor(frontend): aplicar identidade visual da NAAP ao MVP`.

## 2026-12-04 — CI/CD da homologação privada

O Product Owner solicitou o deploy automático da homologação após push na `main`. O GitHub Actions executa a suíte HTTP com PostgreSQL descartável e publica o pacote da revisão bem-sucedida. O serviço de usuário no Ubuntu verifica o SHA atual da `main`, a conclusão da execução, a integridade e os caminhos do pacote antes de chamar o atualizador existente. O token de leitura fica no Ubuntu. A operação mantém o volume, verifica o backup e volta à imagem anterior se o rollout falhar.

- **PASS**, código 0 — `python -B -m unittest discover -s infrastructure/homolog -p 'test_*.py' -v`, com oito testes. Casos incluem evento e revisão errados, CI falho, pacote adulterado, link e mudança em configuração Docker, mudança da `main` durante a coleta, falha sem repetição automática e confirmação de publicação.
- **PASS**, código 0 — `actionlint -no-color .github/workflows/homolog.yml`, `bash -n` e `git diff --check`. Empacotamento de um commit local real e normalização do TAR com resultado determinístico.
- **PASS em simulação**, código 0 — O pacote normalizado passou pelo atualizador com Compose e HTTP simulados. Foram verificados backup antes da montagem, reexecução da revisão e rollback após falhas injetadas na versão inicial e na atualização seguinte.
- **REVIEW** — O serviço usa uma cópia local do atualizador e confere os arquivos que controlam o Docker e os executores shell do banco. Recusa caminhos, tipos e tamanhos não autorizados, incluindo links e arquivos esparsos. Restrições de escrita na `main` e revisão de workflows e migrações são condições da ativação documentada.
- **NOT_EXECUTED** — Workflow real no GitHub, habilitação do serviço `systemd` no Ubuntu e primeiro push com deploy real. O [guia de CI/CD](../infrastructure/homolog/README.md) descreve a configuração e verificação.

Sugestão de commit: `ci(homolog): automatizar testes e deploy da main`.

## 2026-12-04 — Painel de acessos por grupo e carteira

**Status** — READY_FOR_REVIEW para o incremento visual e o fluxo administrativo que usa os contratos vigentes. Worktree `painel-acessos-naap`, branch `codex/painel-acessos-naap`, base `e9ddebb` e refatoração visual anterior copiada como alterações locais.

- **VERIFIED** — `GET /api/gestao` retorna grupos operacionais. O parâmetro existente `group_id` fornece usuários (nome, usuário e situação ativa), municípios, entidades e concessões em um grupo validado pelo servidor. `POST /api/gestao` mantém o ator da sessão administrativa, a proteção de origem e a auditoria. O painel lê os grupos em lotes de até quatro requisições simultâneas e atualiza o grupo alterado após a confirmação. A rota protegida `/gestao` passa a ser o destino inicial do administrador geral.
- **PROPOSED / PENDING** — Vínculo explícito e auditado entre contas ativas do mesmo grupo, configurado pelo administrador geral. Cada contador tem no máximo um líder por grupo, e cada líder pode acompanhar vários contadores. A liderança tem somente leitura das carteiras de pessoas diretamente vinculadas. Remover o vínculo ou desativar uma conta encerra a visibilidade associada. O contrato atual não fornece papel de liderança nem vínculo de equipe. A prévia Minha equipe está em `tests/fixtures/access-panel`. Nenhuma alteração de papel, permissão, contrato JSON ou schema foi aplicada.
- **PASS**, código 0 — `node --check` nos scripts do MVP e no servidor sintético, e `git diff --check`.
- **PASS com fixture** — Navegador local com dois grupos. Conferidos pesquisa e filtros preservados ao voltar, foco no card de origem, conta sem carteira, busca vazia, escopos municipal e por entidade, cancelamento de revogação por teclado, revogação confirmada e concessão no mesmo detalhe, navegação pelos destinos do administrador, perfil sem carteira pessoal, navegação do contador, recusa simulada de acesso direto, carregamento, erro e nova tentativa. Verificado menu recolhível com nome acessível, Escape e retorno de foco em 390 px, sem rolagem horizontal de página. O protótipo de liderança abriu pessoa e entidade por teclado e exibiu apenas os vínculos ilustrados.
- **NOT_EXECUTED** — Regressão HTTP com PostgreSQL e Docker, verificação de auditoria persistida e autenticação real. O executor tinha Node, mas Docker não estava disponível e o executável Python disponível era um alias sem runtime utilizável. O roteiro `infrastructure/auth/verify_http.py` recebeu verificações da entrada de administrador e da recusa de contador em `/gestao`. A prova de isolamento do contador-líder no servidor depende de aprovação e implementação do papel.
- **REVIEW** — Diff revisado para escopo de grupo e sessão, ator das mutações, bloqueio após erro de autorização, renderização de dados por texto, navegação e recuperação em caso de alteração salva com falha de releitura. Nenhum achado crítico ou alto identificado na revisão do incremento.

Prévia reproduzível em `tests/README.md`. Sugestão de commit: `feat(gestao): organizar painel de acessos por grupo e carteira`.

## 2026-12-04 — Configuração da suíte HTTP no CI

- **FAIL**, código 1 — A primeira [execução de homologação no GitHub Actions](https://github.com/NAAP-TI/monitor-naap-api/actions/runs/47380035144/job/145205339192) passou pelos casos de sessão, isolamento e administração temporária. Em `verify_general_admin`, `connect_api()` encontrou `KeyError: 'NAAP_AUTH_DB_PASSWORD_FILE'` no contêiner `accounts-admin`. As etapas de empacotamento e publicação foram puladas.
- **VERIFIED** — O Compose da aplicação disponibiliza o segredo ao serviço `mvp`. O serviço `accounts-admin` recebe por padrão a credencial de provisionamento. `infrastructure/auth/compose.verify.yaml` adiciona o segredo descartável de autenticação ao `accounts-admin` somente na execução da suíte, mantendo a credencial de provisionamento e as verificações existentes.
- **PASS**, código 0 — Parser de PowerShell, `git diff --check` e simulação do comando Docker. A simulação confirmou a associação do override somente ao contêiner do teste HTTP, a presença do arquivo descartável durante a suíte e a remoção dos segredos e da stack em caso de sucesso ou falha simulada de execução.
- **NOT_EXECUTED** — Nova execução integrada com Docker e PostgreSQL. Docker indisponível no executor local.

Sugestão de commit: `fix(ci): montar segredo de autenticação na suíte HTTP`.

## 2026-12-04 — Prévia da identidade visual dos três painéis

**Status** — READY_FOR_REVIEW para a prévia visual, branch `codex/identidade-paineis-naap`. A interface administrativa, de liderança e de contador está em `tests/fixtures/access-panel/design`. A paleta malva, ameixa e dourado aparece na navegação, nos cartões e nos estados da interface. Os dados e as ações simuladas vivem no navegador e são descartados ao recarregar. A prévia não altera o código, os contratos nem as permissões do ambiente operacional.

- **PASS**, código 0 — `node --check` no protótipo e no servidor de demonstração. `git diff --check` no incremento.
- **PASS** — Navegador Chromium com três perfis sintéticos. Verificados filtros de função e situação, cadastro de grupo, usuário e cliente, concessão e revogação, filtro de equipe, leitura de carteira, revisão simulada de oportunidade, busca sem resultados, detalhes pelo teclado e menu móvel com retorno de foco. Na largura de 390 px, a página permaneceu sem rolagem horizontal. As tabelas mantêm sua região de rolagem.
- **REVIEW** — Arquivos de demonstração fora de `frontend/mvp`. Revistos o escopo sintético por perfil, o escape de dados antes da renderização e a ausência de gravações e chamadas externas. Nenhum achado alto ou crítico na revisão da prévia.
- **NOT_EXECUTED** — Integração dos novos painéis a APIs, homologação no Ubuntu e aplicação de permissões reais de liderança. A decisão de vínculo contador–líder continua pendente.

Sugestão de commit: `feat(preview): criar identidade visual e paineis por perfil`.

## 2026-12-04 — Prévia dos painéis em React

**Status** — READY_FOR_REVIEW para a migração da prévia na branch `codex/identidade-paineis-naap`. A escolha de React foi autorizada para a demonstração. A interface usa React e React DOM 19.3.1, Vite 8.4.1, componentes JSX, estado local e fixtures identificadas. O lockfile fixa as dependências e a folha de estilos preserva a identidade visual. A execução permanece em `tests/fixtures/access-panel/design`, fora do frontend operacional.

- **PASS**, código 0 — `npm ci --ignore-scripts --no-audit --no-fund` e `npm run build`. A tentativa inicial de instalação com cache offline falhou porque o tarball do Vite não estava no cache do sandbox. A instalação limpa pelo registro npm passou.
- **PASS**, código 0 — `node --check` no servidor de demonstração, `git diff --check` e validação do HTML autônomo com `node --experimental-vm-modules`. O módulo embutido foi analisado e não depende de imports, scripts externos ou folha de estilos externa.
- **PASS no navegador via HTTP local** — Alternância de perfis, filtros preservados com alterações de carteira, concessão e revogação, cadastro de grupo, usuário e cliente, acesso ao grupo pelo card, escopo sintético da liderança, revisão de oportunidade e navegação por teclado em largura de 390 px. Console sem erro nos fluxos testados.
- **NOT_EXECUTED** — Abertura por `file:` no navegador automatizado, que bloqueia esse protocolo. A validação do artefato portátil foi estrutural. Integração com as APIs operacionais e implantação permanecem fora da prévia.

Sugestão de commit: `refactor(preview): migrar paineis para react`.

## 2026-12-04 — Identidade visual no painel administrativo operacional

**Status** — READY_FOR_REVIEW na branch `codex/painel-operacional-identidade`. A abertura de `/gestao` exibe a visão geral com a identidade visual da prévia. Os indicadores de grupos, contas ativas, cadastros e concessões usam o diretório autorizado de `/api/gestao`. A conta exibida no menu vem de `/api/minhas-carteiras`. Pessoas e acessos está em `/gestao#acessos`. Cadastros, concessões e a consulta ao PNCP continuam nos fluxos operacionais existentes.

- **PASS**, código 0 — `node --check`, `git diff --check`, `infrastructure/mvp/start.ps1` e `infrastructure/auth/verify.ps1` com PostgreSQL descartável. A verificação HTTP local confirmou a nova folha de estilos, JavaScript e saúde da aplicação.
- **PASS no navegador** — Painel administrativo autenticado no Docker, com quatro indicadores zerados e mensagem de ausência de grupos no banco local. Conferidos o acesso ao diretório, o foco após a navegação e o menu móvel por Tab e Escape, sem rolagem horizontal. Em cópia descartável da fixture, conferidos os indicadores preenchidos e o retorno ao cartão ao fechar a carteira.
- **REVIEW** — A revisão independente conferiu contratos, IDs e sintaxe. A página explicita que concessões são vínculos sem revogação. A navegação durante uma requisição adia o foco até liberar o conteúdo.

Agenda de prazos e atividade recente da prévia aguardam dados operacionais. Sugestão de commit: `feat(gestao): aplicar identidade visual ao painel operacional`.

## 2026-12-04 — Painéis React para a primeira apresentação

**Status** — READY_FOR_REVIEW em `codex/painel-operacional-identidade`. Visão geral da Gestão e painel do contador renderizados em React com a identidade da prévia. O Docker compila um bundle na mesma origem da API e mantém os contratos de sessão, carteiras, Gestão e preferências. O painel de liderança segue na prévia identificada até decisão sobre o vínculo e as permissões reais.

- **PASS**, código 0 — Build Vite local e no Docker, serviço HTTP saudável e bundle servido com HTTP 200. `node --check`, `git diff --check` e oito testes do reconciliador, incluindo aceitação dos arquivos React conhecidos e recusa de um arquivo inesperado.
- **PASS**, código 0 — `infrastructure/auth/verify.ps1` com PostgreSQL descartável. Confirmados bundle, entradas autenticadas dos dois painéis, isolamento entre grupos, concessões, revogação, auditoria e persistência de preferências.
- **PASS no navegador** — Visão geral React autenticada no Docker e painel do contador pela fixture isolada, incluindo navegação para a carteira e preferências. Uma nova consulta oficial pelo portal retornou 33 pregões eletrônicos no Maranhão em 01/12/2026, com 10 na primeira página e confirmação de armazenamento.
- **REVIEW** — Reforçada a disponibilidade das telas de cadastro, acesso e preferências em caso de falha do bundle. O atualizador da homologação deve receber a nova configuração antes da publicação, conforme o [guia de CI/CD](../infrastructure/homolog/README.md).
- **NOT_EXECUTED** — Publicação no Ubuntu e testes com as contas de um cliente. O [roteiro de apresentação](../tests/README.md) registra os passos do piloto.

Sugestão de commit: `feat(frontend): integrar painéis React ao portal autenticado`.

## 2026-12-05 — Auditoria do MVP e organização da documentação

**Status** — READY_FOR_REVIEW na branch `codex/painel-operacional-identidade`. Inventário de diretórios, módulos, rotas e estados vazios, identidade visual compartilhada no portal e guias de deploy, backup e migração em `docs/operacao/`. A revisão independente identificou duas falhas de recuperação de sessão e preferências, corrigidas nesta rodada.

- **PASS** — Docker local e suíte HTTP descartável, teste Node de recuperação, oito testes do reconciliador, build da prévia e checagem em navegador a 390 px. O ensaio isolado de backup validou criação, checksum e restauração de dados descartáveis. Comandos e cobertura na [auditoria do MVP](../docs/quality/AUDITORIA_MVP.md).
- **PASS**, código 0 — Adaptador PNCP consultou a fonte oficial de dentro da imagem final e retornou 33 resultados, 10 na primeira página, sem gravar cache.
- **NOT_EXECUTED** — Deploy Ubuntu, migração de dados reais e medição de performance em campo.

Sugestão de commit: `chore(mvp): auditar rotas, padronizar telas e documentar operação`.

## 2026-12-05 — Anotações particulares na carteira do contador

**Status** — READY_FOR_REVIEW. Primeiro incremento da plataforma de assessoria orientada por carteiras. A anotação fica vinculada à conta e ao recurso efetivamente concedido. Concessão municipal permite anotação da prefeitura e das entidades abrangidas. Concessão específica permite anotar a entidade concedida. Uma revisão obrigatória evita sobrescrita silenciosa em outra aba. A auditoria recebe o identificador da nota, sem o texto.

- **PASS**, código 0 — `infrastructure/auth/verify.ps1` no Docker com PostgreSQL descartável. Conferidos leitura e gravação por município e entidade, contas diferentes no mesmo grupo, outro grupo, administrador geral, revogação, revisão vencida, proteção da tabela e auditoria.
- **PASS**, código 0 — Build Vite, oito testes do reconciliador e regressão de sessão. No navegador, uma fixture temporária confirmou gravação, conflito em outra aba, preservação do rascunho e carregamento da versão salva.
- **REVIEW** — Incluída a migração 0006 na atualização manual. A abertura da anotação revalida a atribuição. Revisões desatualizadas retornam HTTP 409.
- **PENDING** — Contatos e valores estruturados, compartilhamento entre pessoas, delegação de liderança e regras de transferência de histórico. Implantação no servidor do escritório não executada.

Sugestão de commit: `feat(carteira): adicionar anotações particulares por cliente`.

## 2026-12-05 — Coleta PNCP sob demanda por carteira

**Status** — READY_FOR_REVIEW para S5-01 a S5-03 na branch `codex/painel-operacional-identidade`. A migração 0007 isola checkpoints por grupo e limita a habilitação a um grupo por CNPJ. O operador aciona a coleta para uma janela e modalidade. A página e seu checkpoint são gravados na mesma transação. O reprocessamento de uma janela concluída preserva a deduplicação.

- **PASS**, código 0 — `infrastructure/auth/verify.ps1 -LivePncp`. A suíte HTTP passou. Em PostgreSQL descartável, a verificação reproduziu falha na página 2, rejeição de CNPJ divergente, rollback de gravação parcial, concorrência na mesma janela, retomada, deduplicação, reconsulta e isolamento de carteiras.
- **PASS**, código 0 — A mesma execução consultou a API oficial com o CNPJ público `01597627000134`, modalidade 6, em 01/12/2026. Duas publicações foram gravadas no banco descartável.
- **PASS**, código 0 — `infrastructure/mvp/start.ps1`, migração 0007 confirmada no volume existente, `/api/saude` com `status: ok` e ajuda do coletor disponível. O renderizador do Portainer manteve os serviços auxiliares fora da stack web. Os oito testes do reconciliador passaram.
- **REVIEW** — A revisão independente identificou a necessidade de reprocessar janelas concluídas e de registrar falhas recuperáveis de gravação. A reconsulta idempotente e o registro do SQLSTATE foram cobertos no teste final. Se a conexão cair, a transação preserva o último checkpoint confirmado e o erro aparece na saída do comando quando o banco estiver indisponível para registrá-lo.
- **NOT_EXECUTED** — Piloto no Ubuntu, coleta com uma carteira operacional, agendamento e envio de alertas. A S5-04 depende de homologação, credencial dedicada e limites operacionais confirmados.

Sugestão de commit: `feat(monitoramento): coletar publicações por carteira com retomada`.

## 2026-12-05 — Laboratório Docker local com dados fictícios

**Status** — READY_FOR_REVIEW. Ambiente solicitado para testar perfis e fluxos no Docker Desktop do Windows, em projeto separado do serviço local na porta 8010. O portal autentica contas fictícias no PostgreSQL do laboratório. A liderança está na prévia React. O adaptador PNCP e o coletor obtêm dados simulados de um serviço da rede interna.

- **PASS**, código 0 — `pwsh -File tests/local-lab/lab.ps1` compilou o portal e a prévia, aplicou as migrações e carregou as contas e carteiras fictícias. As verificações de saúde do laboratório e da aplicação na porta 8010 retornaram `ok`.
- **PASS**, código 0 — `python tests/local-lab/verify.py` conferiu administração geral e temporária, conta desativada, três escopos de carteira, conta sem carteira, leitura de anotação, preferências, cache, paginação, vazio, fonte simulada, falha de origem e logout.
- **PASS**, código 0 — Coletor de Aurora gravou 12 publicações em duas páginas. O replay gravou zero. Vale gravou três publicações em uma página.
- **PASS no navegador** — Tela de entrada identifica os dados fictícios. A prévia de liderança exibe dois contadores e abre as concessões de um deles.
- **REVIEW** — O teste inicial mostrou falha de importação e indisponibilidade das portas publicadas diretamente pela rede interna do Docker Desktop. A configuração corrigida define o caminho dos módulos e publica apenas o gateway no loopback. Portal e prévia usam hostnames distintos para preservar as fronteiras de sessão. O ensaio do coletor detectou e corrigiu a passagem de `--replay` pelo PowerShell.
- **NOT_EXECUTED** — Implantação externa. A validação do PNCP real continua coberta separadamente pelo roteiro da Sprint 5. Agendamento, alertas e permissões de liderança seguem os respectivos requisitos de produto.

Sugestão de commit: `test(laboratorio): adicionar ambiente local com perfis e PNCP simulado`.

## 2026-12-06 — Liderança e administradores nominais

**Status** — READY_FOR_REVIEW na branch `codex/painel-operacional-identidade`. O Product Owner autorizou adicionar liderança e administradores nominais e reservou para si a implantação limpa no servidor. A migração 0008 preserva o bootstrap único, permite cadastrar e revogar administradores pela Gestão privada e registra a concessão e a revogação de liderança. **Minha equipe** mostra as carteiras das demais contas ativas do mesmo grupo. As anotações continuam particulares.

- **PASS**, código 0 — `pwsh -NoProfile -File infrastructure/auth/verify.ps1`. PostgreSQL descartável confirmou bootstrap, cadastro do segundo administrador, negação por origem, sessão obsoleta, revogação, proteção da última conta, revogação concorrente, promoção e rebaixamento de liderança, escopo da equipe e acesso recusado a anotações alheias. Os testes anteriores de autenticação, Gestão, preferências, carteiras e coleta também passaram.
- **PASS**, código 0 — `docker compose --env-file .env.example ... config --quiet`, sintaxe de JavaScript e Python, teste de recuperação da sessão e oito casos do reconciliador.
- **PASS**, código 0 — O laboratório existente avançou de 0007 para 0008 com a mesma contagem de contas. `python tests/local-lab/verify.py` confirmou os fluxos do cenário preservado.
- **REVIEW** — A revisão independente verificou isolamento por tenant e proteção da última conta. Foram integrados os arquivos da equipe ao empacotador manual, serializada a emissão da sessão administrativa com a revogação e capturados os dois cabeçalhos antes do teste concorrente.
- **NOT_EXECUTED** — Implantação no servidor do trabalho. Delegação de edição, recuperação administrativa e MFA seguem pendentes.

Sugestão de commit: `feat(gestao): cadastrar lideres e administradores nominais`.

## 2026-12-06 — Configuração e segredos do primeiro deploy

**Status** — READY_FOR_REVIEW. O preparador para Ubuntu gera `.env.production`, três segredos de serviço e, se solicitado, a senha temporária da primeira conta administrativa. Os arquivos ficam no diretório privado do operador, fora do checkout. Os valores ficam fora da saída do script. O provisionador aceita a senha redirecionada por stdin e grava somente o hash do usuário.

- **PASS**, código 0 — Cinco testes em contêiner Linux sem rede verificaram geração, permissões, ausência de valores na saída e na configuração, preservação de arquivos, rejeição de volume conhecido e de caminhos inseguros.
- **PASS**, código 0 — `infrastructure/auth/verify.ps1` provisionou o primeiro administrador da base descartável via stdin e verificou o login, o hash `scrypt` e os verificadores SCRAM dos papéis do PostgreSQL.
- **REVIEW** — A revisão independente verificou a preservação dos segredos e a via stdin. O gerador valida os diretórios antes de criar os arquivos, e o guia bloqueia o uso da função Compose quando a configuração não carrega.
- **NOT_EXECUTED** — Geração de segredos operacionais e implantação no Ubuntu do escritório. Os testes do preparador simularam o inventário do Docker.

Sugestão de commit: `feat(deploy): preparar configuracao e segredos da primeira instalacao`.

## Sprint 6 — Documentos do PNCP e validação dos perfis

**Status** — READY_FOR_REVIEW para S6-01 e S6-02. A listagem sob demanda de documentos passou a integrar os detalhes da contratação. O laboratório ganhou `teste.lider` na aplicação autenticada, preservando as contas existentes, e o [inventário por perfil](../docs/quality/FUNCIONALIDADES_POR_PERFIL.md) registra o que está disponível e o que segue pendente.

- **PASS**, código 0 — `infrastructure/auth/verify.ps1 -LivePncp` validou login, permissões, carteiras, liderança, administração nominal, preferências e coleta em PostgreSQL descartável. A fonte oficial retornou duas publicações e metadados de três documentos. O teste ficou restrito à listagem dos documentos.
- **PASS**, código 0 — `node --test tests/session.test.cjs tests/documents.test.cjs` verificou recuperação de sessão, recusa da associação divergente, feedback da lista, estado vazio e nova tentativa.
- **PASS**, código 0 — `tests/local-lab/lab.ps1` e `python tests/local-lab/verify.py` verificaram administração, liderança, contador, isolamento e documentos no Docker local após os ajustes finais. `infrastructure/mvp/start.ps1` atualizou o portal da porta 8010, cuja saúde retornou `ok`.
- **REVIEW** — A revisão independente identificou divergência possível entre o controle e o link de uma contratação e a necessidade do cabeçalho de sessão para consultas externas. A versão final verifica a referência no detalhe, exige o cabeçalho e anuncia a quantidade de documentos. Não foram identificados achados altos ou críticos.
- **NOT_EXECUTED** — Implantação no Ubuntu, ingestão e extração dos anexos. A S6-03 depende da definição de armazenamento, quarentena e limites de processamento. A homologação e a decisão sobre agendamento da S5-04 também seguem pendentes.

Sugestão de commit: `feat(licitacoes): listar documentos do PNCP e validar perfis`.
