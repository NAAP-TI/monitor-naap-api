# Requisitos de segurança

Controles **PROPOSED**. A verificação terá como referências OWASP ASVS Nível 2 e OWASP API Security Top 10. Versões aplicáveis e cobertura devem ser registradas nas fases responsáveis. A [matriz](ACCESS_CONTROL.md) e o [modelo de ameaças](THREAT_MODEL.md) orientam critérios por recurso e fronteira.

| Área | Controles planejados | Evidência futura |
| --- | --- | --- |
| Identidade e acesso | RBAC, negação por padrão, autorização por recurso, isolamento, menor privilégio, MFA para contas privilegiadas, sessões com expiração e revogação. | Acesso cruzado, elevação, revogação e operações privilegiadas testados. |
| Entradas e API | Rate limiting por risco, validação de schema, prevenção de SQL injection por consultas parametrizadas, codificação de saída para XSS e proteção CSRF compatível com sessões. | Rejeição de entradas inválidas e testes de proteção em fluxos autenticados. |
| Download e arquivo | Controle de saída e proteção SSRF, validação de origem e destino, limites de arquivo, quarentena, verificação de malware e parser isolado. | Destinos indevidos e arquivos inválidos bloqueados. |
| Ambientes e segredos | Segregação, HTTPS, rede privada para dados e filas, menor privilégio de serviços, segredos injetados e rotacionáveis. | Revisar conectividade, configuração de acesso e resposta a exposição. |
| Auditoria e continuidade | Logs estruturados redigidos, trilhas protegidas, backups de acesso controlado e restauração verificada. | Integridade de logs, permissões específicas e exercício de restauração. |
| Dependências | Revisar origem, manutenção, vulnerabilidades, versões autorizadas e imagens. | Inventário, análise automatizada e registro de achados. |

Ferramentas propostas para fases futuras incluem Gitleaks, Bandit, pip-audit, Semgrep, Trivy e OWASP ZAP, com uso defensivo em ambiente autorizado.

## Governança de IA

- PNCP e documentos oficiais são fontes primárias. A IA é auxiliar e deve referenciar evidências rastreáveis para informações extraídas. Registre ausências como nulas ou não localizadas.
- Use interface independente de provedor e valide resultados por schema antes da revisão. Versione prompts, entradas autorizadas, resultados e referências.
- Execute regras jurídicas em camada determinística independente, com fontes e vigência validadas pelo responsável jurídico.
- Trate editais e demais documentos externos como conteúdo não confiável. A IA opera sem credenciais diretas, sem executar comandos provenientes dos documentos e sem permissão de notificar.
- Vincule aprovação humana à versão e ao conteúdo exatos e ao destino autorizado. Qualquer alteração posterior invalida a aprovação correspondente. Revalide antes do envio.
- Planeje avaliação da qualidade, testes adversariais, medição e limites de custos e validação de privacidade antes de usar dados reais.
