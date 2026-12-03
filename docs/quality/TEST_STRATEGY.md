# Estratégia de testes

Estratégia **PROPOSED**. Use amostras sintéticas e preserve amostras externas somente conforme autorização. Registre comandos, ambiente, resultados e verificações não executadas.

| Tipo | Cobertura e evidência esperadas |
| --- | --- |
| Unitário | Regras, estados, validação, versões e limites. Pytest para domínio backend. |
| Integração | Banco, armazenamento e filas com configuração isolada. Verificar integridade e falhas de persistência. |
| Contrato de API | Verificar schemas internos e fixtures da fonte externa apoiadas por evidência da descoberta. |
| End-to-end | Playwright para fluxos de operador, revisão, consulta e tentativa de envio em ambiente de teste. |
| Autorização | Testar permissão por operação, revogação, recursos não atribuídos e alterações de identificadores. |
| Isolamento | Testar acesso cruzado entre municípios em listas, detalhes, arquivos, exports e tarefas. |
| Concorrência | Simular coleta paralela e edição simultânea à aprovação ou ao envio. |
| Idempotência | Repetir coleta, reentregar tarefa e simular resultado ambíguo do provedor. |
| Recuperação | Simular falha de página, indisponibilidade temporária, retomada, falha de entrega e restauração de backup. |
| Segurança | Validar contenção de documentos malformados, rejeição de destinos indevidos, segredo em log e controles do modelo STRIDE. |
| Carga | Medir filas, latências, armazenamento e capacidade sob volumes representativos autorizados. |
| Qualidade de IA | Medir precisão, cobertura de evidências, retenção de respostas inválidas, prompt injection, regressão e custos. |

## Resultados críticos previstos

- Coleta repetida converge para a mesma contratação. Falha de página ou indisponibilidade temporária permite retomada sem perder a faixa.
- Documento malformado permanece isolado. Prompt injection não altera instruções ou permissões. Saída de IA inválida é retida.
- Acesso cruzado entre tenants e destino de alerta fora da carteira são recusados. Alertas factuais oficiais podem ser enviados automaticamente aos destinos autorizados. Análise ou recomendação requer aprovação humana, que deve ser renovada após alteração do conteúdo.
- Falha de entrega fica registrada e pode ser reconciliada. Restauração de backup confirma integridade e escopo.

Na Sprint 0 a validação abrange a estrutura, Markdown, configurações estáticas, Git e inventário. Os testes de aplicação pertencem às respectivas fases.
