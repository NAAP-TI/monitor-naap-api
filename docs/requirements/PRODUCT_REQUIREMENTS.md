# Requisitos do produto

O NAAP Monitor é a plataforma interna de operação da assessoria contábil do Grupo NAAP. A carteira de prefeituras e entidades reúne responsáveis, contatos, anotações, valores de referência, tarefas, prazos e evidências. Licitações são uma ferramenta da carteira, com consulta pontual, monitoramento contínuo, avisos e relatórios.

## Organização e acesso

- **Uso interno.** Acesso exclusivo a pessoas autorizadas do Grupo NAAP pela rede corporativa. O acesso externo pode ser habilitado como exceção protegida por Cloudflare Tunnel (`cloudflared`) e controle de identidade. A configuração efetiva ainda está pendente.
- **Administração geral.** Gerencia usuários, funções, permissões e organização das carteiras. A gestão do NAAP decide as transferências de clientes entre grupos.
- **Liderança.** Pode criar grupos no seu escopo, incluir contadores autorizados, distribuir responsabilidades, acompanhar suas carteiras e gerar relatórios da equipe. As regras detalhadas de delegação e vinculação ainda estão pendentes.
- **Contador.** Acompanha sua carteira e suas entregas e pode personalizar o painel com contatos, anotações e valores de referência. As permissões de compartilhamento dos registros ainda estão pendentes.
- **Carteira exclusiva.** Cada cliente, prefeitura ou entidade pública, é atendido por um único grupo por vez. A gestão do NAAP pode decidir transferi-lo para outro grupo. O grupo continua sendo a fronteira de acesso aos dados internos.

Para a transferência, propõe-se registrar origem, destino, responsável pela decisão, data de efeito e motivo. O aceite deve demonstrar que a carteira tem um único grupo ativo após a mudança e que acessos e destinatários de alertas são reavaliados. Ainda é preciso definir quais registros acompanham o cliente e quem pode consultar o histórico anterior.

### Acesso nominal e visão da equipe

O primeiro administrador é provisionado no terminal privado. A Gestão permite que um administrador ativo crie outra conta administrativa nominal e revogue o acesso de outro titular com auditoria. A própria conta não pode ser revogada por quem está autenticado nela. Para as contas operacionais, a Gestão pode conceder ou remover a liderança do grupo. A tela **Minha equipe** apresenta as contas ativas e suas carteiras atribuídas no mesmo grupo. A edição delegada, os vínculos individuais de supervisão e os relatórios de desempenho continuam previstos no roadmap.

### Primeiro incremento da carteira do contador

O contador pode salvar uma anotação particular por cliente atribuído. Uma concessão municipal permite registrar uma anotação da prefeitura e anotações das entidades alcançadas no município. Uma concessão exclusiva de entidade permite anotar apenas essa entidade. A conta precisa continuar com a atribuição ativa para ler ou editar. A trilha de auditoria guarda a operação sem o conteúdo da anotação.

Contatos estruturados, valores de referência, registros compartilhados e transferência de histórico ficam para entregas próprias.

## Módulo de licitações

- **Monitoramento por carteira.** Consultar periodicamente o PNCP, mesmo quando ninguém estiver usando o portal. Detectar novas licitações, retificações e suspensões conforme a cobertura da fonte. Registrar origem, mudança e momento de detecção.
- **Isolamento por tenant.** Cada grupo é uma fronteira de acesso a carteiras, atribuições, histórico interno, anotações e entregas. Um contador do grupo A fica impedido de acessar a carteira do grupo B. Dentro do próprio grupo, o acesso depende das permissões e atribuições definidas.
- **Consulta pública pontual.** Permitir pesquisar uma prefeitura fora da carteira habitual. A busca mostra dados públicos do PNCP e preserva carteiras, históricos internos e anotações dos demais grupos.
- **Alertas factuais automáticos.** Enviar novos eventos oficiais por Slack, e-mail e WhatsApp para destinatários e canais autorizados da carteira. A informação deve ser rastreável à fonte. Esses alertas dispensam revisão humana por mensagem.
- **Análises e recomendações.** Exigir revisão humana antes de qualquer envio que inclua análise ou recomendação. Vincular a aprovação à versão e ao destino.

O tempo de detecção depende do intervalo de coleta e da disponibilização pelo PNCP. O MVP já inclui a consulta pontual autenticada e o isolamento das carteiras; a coleta contínua e os canais de entrega permanecem pendentes.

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

## Outras ferramentas da carteira

O portal poderá oferecer um checklist para o contador acompanhar o próprio trabalho e uma visão para o líder identificar prazos, bloqueios e evolução da equipe. A carteira é o ponto de acesso a essas ferramentas. O produto também poderá apoiar premiações por desempenho.

Fluxos de checklist, permissões detalhadas da liderança, indicadores, critérios de reconhecimento e regras de premiação ficam **PENDING**. O isolamento entre grupos continua sendo requisito.

O [ADR de aprovação humana](../adr/ADR-0004-human-in-the-loop.md) registra a proposta inicial. Para o produto, vale a política confirmada acima. A revisão do ADR integra o planejamento da implementação dos canais.

Consulte os [requisitos funcionais](FUNCTIONAL_REQUIREMENTS.md), os [não funcionais](NON_FUNCTIONAL_REQUIREMENTS.md) e as [regras de negócio](BUSINESS_RULES.md).
