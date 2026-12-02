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
