# NAAP Monitor

Aplicativo interno da NAAP para as equipes de contabilidade pública: carteiras de prefeituras e entidades, licitações do PNCP, avisos, solicitações entre contadores, relatórios da equipe e ferramentas de cálculo.

## Rodar no seu computador

Pré-requisitos: Docker Desktop aberto, em modo Linux. Funciona no Windows PowerShell comum e no PowerShell 7.

```powershell
.\dev.ps1
```

Na primeira vez, o build leva alguns minutos. No fim, o script mostra o endereço `http://127.0.0.1:8010/` e a senha das três contas de demonstração:

| Conta | Papel |
| --- | --- |
| `admin.demo` | Administrador geral |
| `lider.demo` | Contador-líder |
| `contador.demo` | Contador |

Outros comandos:

| Comando | O que faz |
| --- | --- |
| `.\dev.ps1 front` | Abre a interface com recarga automática em `http://localhost:5173`. Precisa do Node 20 ou mais recente e da API rodando. |
| `.\dev.ps1 logs` | Mostra os logs da API. |
| `.\dev.ps1 down` | Para tudo. Os dados continuam salvos. |
| `.\dev.ps1 reset` | Apaga o banco local, depois de pedir confirmação. |

Se o Windows bloquear o script, rode antes `Set-ExecutionPolicy -Scope Process Bypass`.

## Testar sem Docker local (direto na homologação)

Na raiz do projeto, com PowerShell 7, Git e SSH, envie a versão atual para o servidor. Os arquivos ainda não commitados também vão:

```powershell
pwsh -File .\infrastructure\homolog\update-admin.ps1 -Server tinaap@192.168.15.5
```

O build da imagem acontece no servidor. Depois, abra o túnel descrito abaixo.

## Acessar o servidor

O servidor publica o app apenas em `127.0.0.1` do próprio servidor. Por isso o endereço não abre direto no navegador, mesmo quando o SSH funciona. É preciso abrir um túnel e deixar esse terminal aberto:

```powershell
ssh -N -L 8011:127.0.0.1:8011 tinaap@192.168.15.5
```

Com o túnel aberto, acesse `http://127.0.0.1:8011/`. A homologação usa a porta 8011. Uma stack de produção normalmente usa a 8010. Os detalhes, inclusive o que fazer quando o SSH falha, estão em [docs/OPERACAO.md](docs/OPERACAO.md).

Pela internet, a equipe usa `https://monitor.dcnaap.com.br` (Cloudflare Tunnel). O endereço fica atrás do Cloudflare Access: primeiro a pessoa confirma o e-mail autorizado com um código, depois faz o login do sistema. A configuração e o cadastro de novos e-mails estão em [docs/OPERACAO.md](docs/OPERACAO.md) §2.1 e §2.2.

## Auditoria de segurança

Sob demanda, peça ao Claude Code: "use o agente seguranca" (definido em `.claude/agents/seguranca.md`). Ele sobe uma cópia descartável (`tests/security/stack.sh`, Linux), ataca a aplicação com `tests/security/audit.py` (sessão, força bruta, CSRF, IDOR entre grupos, SQL injection, XSS, backup malicioso, segredos, dependências, riscos de IA) e entrega os achados com a correção. Contra a homologação, só pelo túnel e com `--somente-leitura`.

## Estrutura

```
backend/mvp/        API FastAPI (sessão, carteiras, PNCP, avisos, solicitações, gestão)
frontend/           SPA React + Vite; design.json é o design system
infrastructure/     Docker Compose, migrações SQL, deploy de homologação e produção
tests/              Testes automatizados; tests/security/ = auditoria de segurança
docs/               ARQUITETURA.md e OPERACAO.md
dev.ps1             Ambiente local em um comando
```
