# Restrições vigentes

A Sprint 0 entregou a fundação estática. A Sprint 1 recebeu autorização explícita para incorporação da governança, descoberta documental e consultas GET públicas pontuais do PNCP. O aceite formal da Sprint 0 continua pendente. Use apenas fontes oficiais e amostras públicas, sem dados da carteira, credenciais, arquivos baixados ou publicação no PNCP.

Código de aplicação, dependências, contêineres, bancos, migrações, integrações operacionais, notificações, pipelines executáveis e deploy exigem fase própria. A autorização da Sprint 1 cobre sua execução. O aceite dessa entrega e a autorização de qualquer fase posterior são decisões separadas.

A Sprint 2 foi autorizada em 2026-12-02 para infraestrutura de desenvolvimento, versões, redes, volumes e pipeline inicial. Use dados sintéticos e arquivos de segredo por ambiente. Alterações no sistema operacional do host, serviços pagos, infraestrutura externa e implantação exigem autorização específica. O schema e os papéis da aplicação pertencem à Sprint 3.

Em 2026-12-02, o Product Owner aprovou a Sprint 2 e autorizou um MVP demonstrável com consultas reais à API pública do PNCP, banco local e painel. O recorte usa dados públicos e porta de loopback. A aplicação de produção, a autenticação e a automação de coleta seguem o roadmap.

O Product Owner autorizou a Sprint 3 com PostgreSQL compartilhado, isolamento pelo tenant do grupo e validação em banco separado. A migração e os testes desta entrega usam amostras sintéticas em banco descartável.

Preserve trabalho preexistente. Alterações destrutivas, commits, publicação e merge dependem de autorização explícita. Mantenha código, dados, segredos e infraestrutura independentes do NAAP RADAR. Registre lacunas e evite transferir dados reais para serviços externos sem autorização.
