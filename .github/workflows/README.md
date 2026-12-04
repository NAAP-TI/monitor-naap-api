# Workflows

O [workflow de infraestrutura](infrastructure.yml) valida o Compose em ambiente sintético e verifica saúde, isolamento, autenticação e volumes. Ele usa permissão de leitura do repositório e um projeto Docker distinto por execução. Consulte o [roteiro da Sprint 2](../../harness/build/phase-02-infrastructure.md) para o estado da validação.

O [workflow de CI e entrega](homolog.yml) testa a aplicação no GitHub e publica o pacote dos pushes aprovados da `main`. O [guia da homologação](../../infrastructure/homolog/README.md) descreve a configuração única do serviço de atualização no Ubuntu.
