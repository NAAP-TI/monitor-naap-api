<p align="center">
  <img src="frontend/public/naap-logo.png" alt="NAAP" height="64">
</p>

<h1 align="center">Monitor NAAP</h1>

<p align="center">
  Sistema interno da NAAP que reúne, em um só lugar, o dia a dia das equipes de contabilidade pública:<br>
  carteira de clientes, licitações, análise de balanços, notas explicativas, rotinas e comunicação entre a equipe.
</p>

<p align="center">
  <img alt="Status" src="https://img.shields.io/badge/status-piloto%20em%20uso-2e7d32">
  <img alt="Migrações" src="https://img.shields.io/badge/migra%C3%A7%C3%B5es-0045-455a64">
  <img alt="Python" src="https://img.shields.io/badge/Python-3.12-3776ab">
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-0.165-009688">
  <img alt="React" src="https://img.shields.io/badge/React-19-61dafb">
  <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-17-336791">
</p>

---

## Objetivo

A NAAP atende prefeituras, câmaras e outras entidades públicas. Cada grupo de contadores cuida de uma carteira de clientes e, até aqui, acompanhava licitações, prazos, balanços e procedimentos em planilhas, e-mails e sites diferentes.

O Monitor NAAP existe para:

- **Centralizar o trabalho**: cada contador vê seus clientes, suas pendências e os avisos da equipe na tela inicial.
- **Automatizar o que é repetitivo**: monitorar o PNCP, conferir balanços, montar notas explicativas, lembrar rotinas e avisar por e-mail.
- **Dar visão à gestão**: líderes, diretoria e administração acompanham a operação de todos os grupos, com permissões por perfil.

## Status do projeto

**Piloto em uso pela equipe.** O sistema roda no servidor de homologação, com deploy automático a cada push na `main`, e é acessado pela internet em `monitor.dcnaap.com.br` (Cloudflare Tunnel + Cloudflare Access). O banco está na migração **0038**.

| Módulo | Situação | Migrações |
| --- | :---: | --- |
| Login, sessões, perfis (contador, líder, diretor financeiro, administrador) | ✅ Pronto | 0002–0010, 0013, 0014, 0017, 0019 |
| Carteira de clientes com validação de IBGE e CNPJ | ✅ Pronto | 0006, 0015, 0024 |
| Mapa de grupos, pessoas e acessos, organograma e presença | ✅ Pronto | 0012, 0030, 0032, 0036 |
| Licitações do PNCP, monitor automático e ficha de pontos de atenção | ✅ Pronto | 0007, 0020 |
| Área do diretor financeiro (prazos e contratos de todos os clientes) | ✅ Pronto | 0031 |
| Análise de balanços com IA e controle de consumo | ✅ Pronto | 0021, 0025 |
| Notas explicativas (modelos do time, leitura do BF em PDF, exportação Word) | ✅ Pronto | 0026, 0028, 0033, 0037 |
| Rotinas, checklists e POPs | ✅ Pronto | 0023 |
| Avisos, solicitações entre contadores e sugestões com kanban | ✅ Pronto | 0016, 0022, 0027 |
| Notificações (sino, e-mail via Brevo) com catálogo e permissões | ✅ Pronto | 0005, 0011, 0034 |
| Situação fiscal dos municípios (CAUC e Siconfi) | ✅ Pronto | 0035 |
| Perfis e permissões por função | ✅ Pronto | 0029 |
| Backup e restauração pela Gestão | ✅ Pronto | 0018 |
| Central técnica do administrador, logs e atividade das equipes | ✅ Pronto | 0038, 0040, 0045 |
| Calculadoras (prazos, dispensa, reajuste, índices, CNPJ) | ✅ Pronto | — |
| Telegram, Slack e WhatsApp como canais de aviso | 🟡 Opcional, não ativado | — |
| Remetente de e-mail com domínio próprio | 🟡 Documentado, pendente | — |
| Produção definitiva (fora da homologação) | 🟡 Roteiro pronto | — |

## Funcionalidades

**Para o contador**
- Início com pendências, avisos e alertas do dia.
- Carteira de prefeituras e entidades, com anotações e dados conferidos no IBGE e na Receita.
- Licitações do PNCP por período, modalidade, UF ou CNPJ, e ficha de pontos de atenção de cada compra.
- Análise de balanços (BO, BF, BP, DVP e DFC) com indicadores, conferência entre quadros e apoio de IA.
- Notas explicativas a partir dos modelos do time, com campos ligados aos valores e exportação para Word.
- Situação fiscal dos municípios (CAUC e entregas do Siconfi), com alerta quando muda.
- Rotinas e POPs, solicitações a colegas, sugestões para o sistema e calculadoras.

**Para o líder e a diretoria**
- Carteiras da equipe e relatórios exportáveis.
- Painel da diretoria com prazos e contratos de todos os clientes da empresa.

**Para a administração**
- Central técnica com a saúde do sistema e logs.
- Mapa de grupos, pessoas e acessos, clientes, perfis e permissões, liga/desliga de ferramentas.
- Atividade das equipes, consumo de IA, kanban de sugestões, procedimentos padrão e cópias de segurança.

## Stack e tecnologias

| Camada | Tecnologia |
| --- | --- |
| Backend | Python 3.12, FastAPI, Uvicorn, psycopg 3 |
| Banco de dados | PostgreSQL 17, SQL puro com migrações versionadas (`infrastructure/auth/migrate.sql`) |
| Frontend | React 19 + Vite, SPA única servida pelo FastAPI, ícones Lucide, fontes locais (Manrope e Fraunces), design system em `frontend/design.json` |
| Inteligência artificial | API da Claude (Anthropic) para análise de balanços, com limite de consumo por pessoa |
| Documentos | openpyxl (planilhas), pypdf (leitura de PDF), gerador próprio de Word e PDF |
| Integrações | PNCP, IBGE, BrasilAPI (CNPJ), Tesouro Transparente (CAUC), Siconfi, Brevo (e-mail) |
| Infraestrutura | Docker e Docker Compose, GitHub Actions com runner próprio, Cloudflare Tunnel e Access |
| Segurança | CSP estrita sem CDN, cookies de sessão seguros, Zero Trust na Gestão, auditoria automatizada em `tests/security/` |

## Começando

**Com Docker Desktop (modo Linux):**

```powershell
.\dev.ps1          # sobe banco, migrações e API em http://127.0.0.1:8010/
.\dev.ps1 front    # interface com recarga automática em http://localhost:5173 (Node 20+)
.\dev.ps1 logs     # logs da API
.\dev.ps1 down     # para tudo, mantendo os dados
.\dev.ps1 reset    # apaga o banco local (pede confirmação)
```

O script cria as contas de demonstração `admin.demo`, `lider.demo` e `contador.demo` e mostra as senhas no fim. Se o Windows bloquear o script, rode antes `Set-ExecutionPolicy -Scope Process Bypass`.

**Sem Docker local**, envie a versão atual para a homologação e acesse pelo túnel SSH:

```powershell
pwsh -File .\infrastructure\homolog\update-admin.ps1 -Server tinaap@192.168.15.5
ssh -N -L 8011:127.0.0.1:8011 tinaap@192.168.15.5   # deixe aberto e acesse http://127.0.0.1:8011/
```

## Estrutura

```
backend/mvp/        API FastAPI: sessão, carteiras, PNCP, balanços, notas, rotinas, notificações, gestão
frontend/           SPA React + Vite (src/pages, src/components, design.json)
infrastructure/     Docker Compose, migrações SQL, suíte HTTP, deploy de homologação e produção
tests/              Testes automatizados; tests/security/ é a auditoria de segurança
docs/               ARQUITETURA.md e OPERACAO.md
dev.ps1             Ambiente local em um comando
```

## Documentação

| Documento | Conteúdo |
| --- | --- |
| [docs/ARQUITETURA.md](docs/ARQUITETURA.md) | Visão geral, papéis e permissões, pastas, dados e segurança, API, cada módulo em detalhe e decisões técnicas. |
| [docs/OPERACAO.md](docs/OPERACAO.md) | Ambiente local, acesso ao servidor, Cloudflare, deploy, produção, backup, PNCP, notificações, chave da IA, situação fiscal e logs. |

## Testes e segurança

- Suíte HTTP completa em stack descartável: `pwsh -File infrastructure/auth/verify.ps1`.
- Empacotamento da homologação: `python -m unittest discover -s infrastructure/homolog`.
- Auditoria de segurança sob demanda (`tests/security/`): sobe uma cópia descartável e testa sessão, força bruta, CSRF, acesso entre grupos, SQL injection, XSS, backup malicioso, segredos, dependências e riscos de IA. Contra a homologação, só pelo túnel e com `--somente-leitura`.

---

<p align="center"><sub>Uso interno da NAAP. Não distribuir.</sub></p>
