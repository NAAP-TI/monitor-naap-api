# Requisitos não funcionais

Metas **PROPOSED**. O SLA, os limites de capacidade e objetivos numéricos de recuperação dependem de testes de carga, infraestrutura e validação das integrações.

| Dimensão | Proposta verificável |
| --- | --- |
| Segurança | Testar negação por padrão, menor privilégio e isolamento entre clientes e municípios. |
| Disponibilidade | Monitorar a aplicação e suas dependências separadamente. Sinalizar fonte externa indisponível. |
| Desempenho | Processar documentos em workers. Medir latência e idade da fila sob carga representativa. |
| Escalabilidade | Medir concorrência permitida pela fonte e ampliar workers conforme filas e limites aprovados. |
| Manutenibilidade | Verificar fronteiras de módulos e registrar mudanças de decisão em ADR. |
| Observabilidade | Correlacionar coleta, filas, análise e entrega em métricas, logs estruturados e alertas. |
| Auditabilidade | Rastrear identidade, versão, fonte, decisão e estado nas ações sensíveis. |
| Integridade | Verificar escopo consistente, referências válidas e conteúdo vinculado a versões. |
| Idempotência | Repetir coleta e tarefas concorrentes sem duplicação lógica de contratações. |
| Recuperação | Retomar coleta após falha parcial e demonstrar restauração de backup. |
| Acessibilidade | Verificar navegação por teclado, foco, contraste e rótulos em fluxos críticos. |
| Privacidade | Minimizar dados em logs, exportações e provedores. Validar retenção e acesso. |
| Portabilidade | Reproduzir ambiente em Windows e Linux por configuração documentada e contêineres na fase própria. |
| Testabilidade | Isolar integrações e executar cenários determinísticos com fixtures sintéticas. |

## Monitoramento e aprovação

O intervalo inicial de consulta proposto é de **5 minutos**, ajustável conforme disponibilidade e limites confirmados da API. O tempo efetivo de detecção também depende da disponibilização pela fonte, paginação, fila e recuperação de falhas. Meça o atraso separadamente quando a fonte fornecer timestamps válidos.

Testes devem evidenciar isolamento entre tenants, bloqueio de envio a destinatário fora da carteira autorizada, entrega de alerta factual sem revisão individual e bloqueio de análise ou recomendação sem aprovação. Devem comprovar também ausência de duplicação lógica, rastreabilidade e recuperação após falhas.
