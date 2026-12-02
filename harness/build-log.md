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
