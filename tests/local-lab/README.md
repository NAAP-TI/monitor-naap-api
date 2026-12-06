# Laboratório local do NAAP Monitor

O laboratório executa o portal, a API FastAPI e as migrações da aplicação com PostgreSQL próprio. Há dois grupos, carteiras fictícias e um simulador HTTP do PNCP. O Docker Desktop publica o portal e a prévia no loopback do Windows. O banco, a aplicação e o coletor usam a rede interna do projeto `naap-monitor-lab`. Os arquivos deste diretório ficam fora do pacote de deploy do Ubuntu e do Portainer.

## Abrir e entrar

Na raiz do projeto, com o Docker Desktop em modo Linux e PowerShell 7:

```powershell
pwsh -File tests/local-lab/lab.ps1
```

Abra o [portal de testes](http://naap-lab.localhost:8210/) no endereço indicado. Ele usa um hostname separado para a sessão do laboratório. As contas fictícias usam a senha gerada no arquivo `infrastructure/secrets/local-lab/fixture_password`. O comando de início mostra o caminho do arquivo. Um novo início mantém os cadastros e as alterações anteriores.

| Usuário | Cenário |
| --- | --- |
| `teste.admin` | Gestão, criação de grupos, pessoas, municípios e entidades, concessão e revogação de carteiras |
| `teste.aurora` | Contadora com atribuição municipal, duas entidades e uma anotação particular de exemplo |
| `teste.entidade` | Contador do mesmo grupo, com acesso apenas ao Fundo de Educação |
| `teste.vale` | Contadora de outro grupo, com carteira de Vale Piloto |
| `teste.semcarta` | Conta ativa sem atribuições |
| `teste.inativo` | Conta desativada, com login recusado |
| `teste.temporario` | Administração temporária de grupos e usuários, válida por 24 horas após iniciar o laboratório |

A [prévia de liderança](http://naap-fixtures.localhost:8211/#lider/equipe) usa dados em memória e permite alternar os três perfis em **Visualizar como**. Inclui **Minha equipe**, agenda, oportunidades e revisão visual. As mudanças da prévia duram até recarregar a página. O acesso de liderança pelo portal autenticado depende da implementação das permissões desse perfil.

## Percorrer os fluxos

| Fluxo | Como conferir |
| --- | --- |
| Gestão e acessos | Entre como `teste.admin`, abra **Pessoas e acessos** e observe os grupos e estados de conta. Crie novos registros de teste e atribua ou revogue uma carteira. |
| Isolamento | Compare `teste.aurora`, `teste.entidade` e `teste.vale` em **Minhas Carteiras**. Faça logout entre contas ou use sessões separadas do navegador. |
| Anotações e preferências | Em `teste.aurora`, edite a anotação de Aurora Modelo e reabra a carteira. Em **Preferências de avisos**, altere opções e entre novamente para conferir a persistência. |
| Consulta e cache | Em **Consulta de licitações**, use a modalidade Pregão eletrônico com o CNPJ `00000000000101`. O simulador gera 12 resultados em duas páginas na data final selecionada. Abra um resultado para ver a fonte fictícia. Volte à primeira página para confirmar a consulta salva. |
| Resultado vazio | Limpe o CNPJ e escolha UF `SC`. |
| Indisponibilidade | Limpe o CNPJ e escolha UF `RR`. O simulador retorna HTTP 503 na origem e o portal exibe a falha. |
| Coleta | Execute os comandos abaixo e compare `pages_processed`, `new_publications` e `next_page`. |

```powershell
pwsh -File tests/local-lab/lab.ps1 -Action Collect -Group aurora
pwsh -File tests/local-lab/lab.ps1 -Action Collect -Group aurora -Replay
pwsh -File tests/local-lab/lab.ps1 -Action Collect -Group vale
```

O coletor usa a data de exemplo `2026-12-01`. Use `-Day AAAA-MM-DD` para testar outra data. A primeira coleta de Aurora grava 12 publicações, e o replay grava zero se a janela já estiver completa. As preferências são salvas no banco de teste. Slack, e-mail, WhatsApp, agendamento e entrega de avisos ainda estão no roadmap.

```powershell
python tests/local-lab/verify.py
pwsh -File tests/local-lab/lab.ps1 -Action Stop
```

O primeiro comando verifica o cenário inicial pelo HTTP e o segundo para o laboratório preservando o volume. Abra novamente com o comando da seção **Abrir e entrar**.
