# Fluxo de dados

No MVP, o navegador estabelece sessão pela API e recebe as carteiras autorizadas do PostgreSQL. A consulta pontual valida filtros, busca uma página no PNCP e guarda o snapshot para releitura. O armazenamento de documentos, a fila e as etapas de revisão abaixo integram a arquitetura proposta. [Mapa do MVP](ARCHITECTURE.md) · [Rotas](ROTAS.md)

Fluxos **PROPOSED**. Identificadores e capacidade do PNCP serão investigados na [Sprint 1](../integrations/PNCP_DISCOVERY.md).

## Dados e evidências

```mermaid
flowchart LR
    Scope["Carteiras por tenant e CNPJs autorizados"] --> Collect["Coleta e reconciliação"]
    Src["PNCP"] --> Collect
    Collect --> Facts["Contratações e eventos versionados"]
    Collect --> Q["Documentos em quarentena"]
    Q -->|"Documento liberado"| Extract["Extração com origem e versão"]
    Extract --> AI["Análise com evidências"]
    Extract --> Rule["Regras determinísticas"]
    Facts --> Rule
    Facts --> Factual["Evento factual oficial e destino autorizado"]
    Factual --> Delivery
    AI --> Review["Revisão humana"]
    Rule --> Review
    Review --> Approve["Aprovação por versão e destino"]
    Approve --> Delivery["Entrega e reconciliação"]
    Collect --> Audit["Auditoria protegida"]
    Review --> Audit
    Delivery --> Audit
```

## Sequência de monitoramento

```mermaid
sequenceDiagram
    participant B as Agendador
    participant W as Worker
    participant P as PNCP
    participant D as Estado persistido
    B->>W: Enfileirar escopo autorizado e janela
    W->>D: Ler escopo, execução e checkpoint
    loop Páginas da janela
        W->>P: Consultar operação de leitura validada
        alt Página recebida e validada
            P-->>W: Dados externos
            W->>D: Persistir fatos, eventos e checkpoint consistente
        else Falha de consulta ou validação
            W->>D: Registrar falha e manter ponto seguro
            Note over W,D: Retomar ou reconciliar a janela conforme política
        end
    end
```

## Sequência de análise e aprovação

```mermaid
sequenceDiagram
    participant W as Processador
    participant I as Provedor de IA
    participant R as Motor de regras
    participant H as Revisor
    participant A as Serviço de aprovação
    participant E as Worker de entrega
    participant C as Canal autorizado
    W->>I: Solicitar saída estruturada com dados autorizados
    I-->>W: Resultado para validação
    alt Resultado válido
        W->>R: Solicitar verificações determinísticas
        R-->>W: Resultado versionado
        W->>H: Apresentar análise, regras e evidências
        H->>A: Aprovar versão e destino como revisor autorizado
        A->>E: Enfileirar referência após solicitação autorizada de envio
        E->>A: Validar vigência, escopo e identidade do conteúdo
        alt Versão e aprovação vigentes
            E->>E: Reservar tentativa de entrega
            E->>C: Enviar conteúdo aprovado
            C-->>E: Retornar estado quando disponível
            E->>E: Registrar resultado ou reconciliar estado ambíguo
        else Aprovação ausente ou invalidada
            E->>E: Bloquear e auditar
        end
    else Resultado inválido
        W->>W: Registrar falha de validação e reter saída
    end
```

A transição entre envio e registro tem possibilidade de resultado ambíguo. A proposta é reconciliar antes de reprocessar e usar os mecanismos de idempotência confirmados para cada canal.
