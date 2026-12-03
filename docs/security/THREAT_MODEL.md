# Modelo de ameaças STRIDE

Avaliação qualitativa **PROPOSED**. Impacto considera exposição, efeito na integridade e interrupção. Probabilidade estima a exposição no desenho inicial. Risco residual presume implementação e eficácia das mitigações, a confirmar por testes.

## Ativos, atores e pontos de entrada

- Ativos protegidos incluem carteira, atribuições, credenciais, sessões, dados pessoais, documentos, análises, regras, aprovações, entregas e auditoria.
- Atores incluem operadores, administradores, revisores, destinatários, serviços externos, contas comprometidas e agentes maliciosos.
- Pontos de entrada incluem sessão web, operações de API, filtros e identificadores, URLs e arquivos, workers e filas, respostas de IA e provedores, pipelines e dependências.
- Fronteiras incluem navegador, borda HTTPS, aplicação e processos internos, persistência privada e sistemas externos. Operações de administradores e municípios distintos também cruzam limites de autorização.

```mermaid
flowchart LR
    B["Navegador ou operador"] --> Edge["Borda HTTPS"]
    subgraph App["Fronteira da aplicação"]
        API["API e autorização"]
        W["Workers com permissões limitadas"]
        Q["Quarentena documental"]
    end
    subgraph Private["Fronteira da persistência privada"]
        Db["PostgreSQL"]
        Redis["Redis"]
        S3["Objetos protegidos"]
    end
    subgraph Ext["Fronteira externa"]
        PNCP["PNCP"]
        IA["Provedor de IA"]
        Canal["Canais de entrega"]
    end
    Edge --> API
    API --> Db
    API --> Redis
    Redis --> W
    W --> Db
    W --> PNCP
    PNCP --> Q
    Q --> W
    W --> S3
    W --> IA
    W --> Canal
```

## Cenários

S = Spoofing (falsificação de identidade), T = Tampering (adulteração), R = Repudiation (repúdio), I = Information Disclosure (divulgação de informações), D = Denial of Service (negação de serviço) e E = Elevation of Privilege (elevação de privilégio).

| ID | Ameaça | STRIDE | Impacto | Probabilidade | Mitigação proposta | Risco residual estimado |
| --- | --- | --- | --- | --- | --- | --- |
| AM-01 | Acesso a município não autorizado | I/E | Alto | Alta | Validar atribuição no serviço, no download, no relatório e na tarefa assíncrona. Testar dois municípios. | Médio — novas superfícies podem omitir validação. |
| AM-02 | Manipulação de identificadores em requisições | T/I/E | Alto | Alta | Autorizar a ação sobre o recurso resolvido e comparar escopo de todos os vínculos. | Médio — relações indiretas exigem cobertura. |
| AM-03 | Vazamento de credenciais | I/S | Crítico | Média | Injetar segredos por ambiente, impedir versionamento, redigir logs e ensaiar rotação. | Médio — exposição por operadores ainda é possível. |
| AM-04 | PDF malicioso | T/D/E | Crítico | Média | Quarentena, validação, verificação de malware e parser isolado com recursos limitados. | Médio — parser pode ter falhas desconhecidas. |
| AM-05 | Prompt injection em edital | T/I/E | Alto | Alta | Isolar instruções, tratar documento como dado, remover ferramentas, validar resposta e revisar evidências. | Médio — evidência ou resumo pode ser enviesado. |
| AM-06 | Download por URL maliciosa | I/E | Crítico | Média | Allowlist de origens aprovadas, controle de saída, validação de resolução e destinos após redirecionamento. | Médio — mudanças de origem exigem revisão. |
| AM-07 | Envio a destinatário indevido ou análise sem aprovação | T/R/E | Alto | Média | Revalidar o tenant da carteira e o destinatário no envio. Permitir alerta automático apenas para evento factual oficial. Exigir aprovação da versão e do destino para análise ou recomendação. | Baixo — requer cobertura da concorrência. |
| AM-08 | Duplicação de mensagens | T/R | Alto | Média | Persistir identidade por destino, reservar atomicamente e reconciliar estados ambíguos. | Médio — depende dos recursos disponíveis no canal. |
| AM-09 | Alteração indevida de análises | T/R | Alto | Média | Versionar mudanças, autorizar edição por recurso e auditar identidade e conteúdo. | Baixo — conta autorizada comprometida ainda pode editar. |
| AM-10 | Manipulação de regras jurídicas | T/R/E | Alto | Média | Separar papéis, revisar fontes e versões, auditar vigência e validar publicação da regra. | Médio — revisão humana pode errar. |
| AM-11 | Comprometimento de conta privilegiada | S/E | Crítico | Média | MFA, privilégio mínimo, revogação de sessões e revisão de ações administrativas. | Médio — comprometimento do dispositivo permanece possível. |
| AM-12 | Indisponibilidade do PNCP | D | Alto | Alta | Limitar retentativas, preservar checkpoints, reconciliar janelas e alertar por atraso. | Médio — recuperação depende da fonte. |
| AM-13 | Exposição do PostgreSQL ou Redis | I/E/T | Crítico | Média | Redes privadas, autenticação, configuração revisada e acesso mínimo por processo. | Baixo — erro de implantação permanece possível. |
| AM-14 | Dependência comprometida | T/E | Crítico | Média | Inventário, seleção de origem, versões revisadas e análise de dependências e imagens. | Médio — ameaça anterior à detecção continua possível. |
| AM-15 | Vazamento de dados em logs | I | Alto | Média | Campos estruturados permitidos, redação de dados sensíveis, retenção e auditoria de acesso. | Médio — novos eventos podem incluir campos indevidos. |
| AM-16 | Exposição de dados pessoais a provedores de IA | I | Alto | Média | Minimização, aprovação de provedor e finalidade, filtros e registro de transferências autorizadas. | Médio — documentos podem conter dados difíceis de detectar. |
| AM-17 | Alteração de conteúdo após aprovação | T/R | Alto | Média | Fixar versão, hash e destino, invalidar decisão e coordenar mudanças com o estado de entrega. | Baixo — depende da verificação transacional. |
| AM-18 | Reutilização de aprovação anterior | T/R/E | Alto | Média | Verificar escopo, versão, destino e vigência. Impedir uso fora da intenção aprovada. | Baixo — múltiplas tentativas exigem reconciliação. |

Reavalie ameaças ao confirmar a fonte, introduzir novas entradas ou mudar a infraestrutura. Associe responsáveis e evidências de validação antes do aceite de cada controle.
