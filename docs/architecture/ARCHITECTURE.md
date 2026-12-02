# Arquitetura preliminar

Arquitetura **PROPOSED**. Um monólito modular concentra a lógica de domínio. API, agendador e workers executam em processos separados, com contratos internos explícitos e acesso mínimo. PostgreSQL é a fonte de estado transacional proposta. A fila transporta referências de trabalho, com validação de escopo no consumidor.

## Componentes

```mermaid
flowchart TD
    Browser["Navegador"] --> Proxy["Nginx com HTTPS"]
    Proxy --> Web["Frontend Next.js"]
    Proxy --> API
    subgraph App["Monólito modular"]
        API["API FastAPI"] --> Access["Identidade e acesso"]
        API --> Domain["Carteira, contratações e contratos"]
        API --> Review["Revisão, aprovação e auditoria"]
        Jobs["Workers Celery"] --> Domain
        Jobs --> Review
        Jobs --> Processing["Coleta, documentos, IA e regras"]
        Jobs --> Notify["Entregas"]
        Beat["Celery Beat"]
    end
    Beat --> Queue["Redis para fila"]
    API --> Queue
    Queue --> Jobs
    API --> DB["PostgreSQL"]
    Jobs --> DB
    Jobs --> Obj["Armazenamento S3 compatível"]
    Processing --> PNCP["PNCP"]
    Processing --> IA["Provedor de IA"]
    Notify --> Channel["Canais autorizados"]
```

## Responsabilidades

- Identidade, carteira e acesso verificam concessões por recurso e atribuições.
- Coleta e contratos registram execuções, fatos observados e histórico de alterações.
- Documentos preservam originais, integridade e referências às extrações.
- Análises com IA e motor determinístico têm entradas e resultados versionados. Cada módulo preserva sua trilha de evidência.
- Revisão, entregas e auditoria registram decisões, vínculos imutáveis e resultados.
- Adaptadores encapsulam PNCP, armazenamento, IA e canais. A saída externa é validada no limite da integração.

## Stack de referência

| Área | Proposta |
| --- | --- |
| Backend | Python, FastAPI, Pydantic, SQLAlchemy, Alembic e HTTPX |
| Frontend | Next.js, React, TypeScript, Tailwind CSS e biblioteca acessível a selecionar |
| Persistência | PostgreSQL, Redis para processamento assíncrono e cache quando necessário, MinIO ou armazenamento compatível com S3 |
| Assíncrono | Celery e Celery Beat |
| Documentos | PyMuPDF ou pypdf, pdfplumber conforme necessidade, OCR opcional e verificação de arquivos maliciosos |
| IA | Interface independente de provedor, schema validado, prompts versionados, evidências e controle de custos |
| Infraestrutura | Docker, Docker Compose, Nginx, HTTPS e GitHub Actions |
| Qualidade | Pytest, Ruff, Mypy, Playwright, ESLint, Prettier e Pre-commit |
| Segurança | OWASP ASVS Nível 2, OWASP API Security Top 10, STRIDE, RBAC, menor privilégio, defesa em profundidade, LGPD e gestão de segredos |

A Sprint 2 avaliará compatibilidade, manutenção e suporte oficial antes de fixar versões. Consulte os [ADRs](../adr/README.md) e o [fluxo de dados](DATA_FLOW.md).
