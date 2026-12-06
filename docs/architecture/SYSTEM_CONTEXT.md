# Contexto do sistema

Para a topologia em execução no MVP, consulte o [mapa da arquitetura](ARCHITECTURE.md). O contexto abaixo inclui a visão de evolução e os atores futuros.

Contexto **PROPOSED**. Os canais e provedores dependem de autorização. A aplicação tem ciclo próprio e usa exclusivamente recursos autorizados para o NAAP Monitor.

```mermaid
flowchart LR
    Ops["Operador autorizado"]
    Rev["Revisor ou supervisor"]
    Gest["Gestor destinatário"]
    Monitor["NAAP Monitor"]
    Fonte["PNCP e documentos oficiais"]
    Ia["Provedor de IA aprovado"]
    Canal["Slack, e-mail e WhatsApp autorizados"]
    Ops -->|"Consulta e operação por escopo"| Monitor
    Rev -->|"Revisão e aprovação"| Monitor
    Monitor -->|"Consultas planejadas"| Fonte
    Fonte -->|"Dados e documentos externos"| Monitor
    Monitor -->|"Conteúdo mínimo autorizado"| Ia
    Ia -->|"Resultado para validação"| Monitor
    Monitor -->|"Alerta factual ou mensagem aprovada"| Canal
    Canal --> Gest
```

Usuários internos operam por tenant, papel e município atribuído. Os responsáveis recebem alertas factuais automáticos e mensagens revisadas nos destinos autorizados de suas carteiras. O [modelo de ameaças](../security/THREAT_MODEL.md) detalha as fronteiras.
