# Contexto do sistema

Contexto **PROPOSED**. Os canais e provedores dependem de autorização. A aplicação tem ciclo próprio e usa exclusivamente recursos autorizados para o NAAP Monitor.

```mermaid
flowchart LR
    Ops["Operador autorizado"]
    Rev["Revisor ou supervisor"]
    Gest["Gestor destinatário"]
    Monitor["NAAP Monitor"]
    Fonte["PNCP e documentos oficiais"]
    Ia["Provedor de IA aprovado"]
    Canal["Telegram ou WhatsApp oficial autorizado"]
    Ops -->|"Consulta e operação por escopo"| Monitor
    Rev -->|"Revisão e aprovação"| Monitor
    Monitor -->|"Consultas planejadas"| Fonte
    Fonte -->|"Dados e documentos externos"| Monitor
    Monitor -->|"Conteúdo mínimo autorizado"| Ia
    Ia -->|"Resultado para validação"| Monitor
    Monitor -->|"Notificação aprovada"| Canal
    Canal --> Gest
```

Usuários internos operam por papel e município atribuído. O gestor recebe a comunicação aprovada para o destino associado. O [modelo de ameaças](../security/THREAT_MODEL.md) detalha as fronteiras.
