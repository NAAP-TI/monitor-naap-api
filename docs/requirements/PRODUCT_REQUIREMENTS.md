# Requisitos do produto

O NAAP Monitor atende um escritório de contabilidade pública organizado em grupos. O escritório atribui prefeituras e entidades aos grupos e aos contadores responsáveis. Cada contador costuma responder por uma ou duas prefeituras. O produto acompanha o PNCP continuamente para essas carteiras e entrega as novidades aos responsáveis.

## Escopo prioritário confirmado pelo Product Owner

- **Monitoramento por carteira.** Consultar periodicamente o PNCP, mesmo quando ninguém estiver usando o portal. Detectar novas licitações, retificações e suspensões conforme a cobertura da fonte. Registrar origem, mudança e momento de detecção.
- **Isolamento por tenant.** Cada grupo é uma fronteira de acesso a carteiras, atribuições, histórico interno, anotações e entregas. Um contador do grupo A fica impedido de acessar a carteira do grupo B. Dentro do próprio grupo, o acesso depende das permissões e atribuições definidas.
- **Consulta pública pontual.** Permitir pesquisar uma prefeitura fora da carteira habitual. A busca mostra dados públicos do PNCP e preserva carteiras, históricos internos e anotações dos demais grupos.
- **Alertas factuais automáticos.** Enviar novos eventos oficiais por Slack, e-mail e WhatsApp para destinatários e canais autorizados da carteira. A informação deve ser rastreável à fonte. Esses alertas dispensam revisão humana por mensagem.
- **Análises e recomendações.** Exigir revisão humana antes de qualquer envio que inclua análise ou recomendação. Vincular a aprovação à versão e ao destino.

O tempo de detecção depende do intervalo de coleta e da disponibilização pelo PNCP. A implementação do monitoramento, do isolamento e dos canais permanece pendente.

## Jornada planejada

1. Cadastrar grupos, responsáveis, municípios, entidades e CNPJs autorizados.
2. Consultar o PNCP de forma contínua, deduplicar eventos e identificar as carteiras afetadas.
3. Entregar alertas factuais automaticamente aos responsáveis, com fonte oficial e registro de entrega.
4. Preservar documentos e evidências. Encaminhar análises e recomendações para revisão humana antes do envio.
5. Permitir consultas pontuais e acompanhar resultados, homologações, contratos, aditivos e vencimentos conforme o roadmap.

## Evidências de sucesso propostas

- Operador consegue rastrear um evento até a fonte, o documento e a execução de coleta.
- Revisor confere evidências e aprova uma versão específica.
- Um contador recebe um alerta factual da sua carteira sem abrir o portal. A entrega tem fonte e horário rastreáveis.
- Um contador do grupo A não consegue consultar a carteira ou os registros internos do grupo B. A pesquisa de um município fora da carteira retorna apenas informação pública.
- Equipe pode medir atraso de coleta, fila de revisão e estados de entrega. Limiares dependem de descoberta e homologação.

## Visão futura — Acompanhamento do trabalho contábil

Depois do monitoramento de licitações, o portal poderá reunir outras ferramentas do escritório. A ideia é oferecer um checklist para o contador acompanhar seu próprio trabalho, uma visão para o líder acompanhar a equipe sob sua responsabilidade e um dashboard que mostre evolução ao longo do tempo. O produto também poderá apoiar premiações por desempenho.

Esta visão está registrada para uma conversa própria. Fluxos de checklist, permissões da liderança, indicadores, critérios de reconhecimento e regras de premiação ficam **PENDING**. O isolamento entre grupos continua sendo requisito.

O [ADR de aprovação humana](../adr/ADR-0004-human-in-the-loop.md) registra a proposta inicial. Para o produto, vale a política confirmada acima. A revisão do ADR integra o planejamento da implementação dos canais.

Consulte os [requisitos funcionais](FUNCTIONAL_REQUIREMENTS.md), os [não funcionais](NON_FUNCTIONAL_REQUIREMENTS.md) e as [regras de negócio](BUSINESS_RULES.md).
