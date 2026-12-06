# Identidade visual e desempenho

A base está em `frontend/mvp/styles.css`. Login usa a marca e a paleta ameixa, malva e dourado. Gestão, perfil, consulta de licitações e administração temporária usam a mesma navegação lateral, tipografia do sistema, tratamentos de foco e componentes de feedback. As telas React compartilham os componentes de abertura e indicadores.

## Padrões de interação

- Mostre o retorno junto à ação e passe o foco para a mensagem quando a submissão falhar. Preserve os campos que podem ser corrigidos e limpe a senha após tentativa.
- Informe o motivo de uma lista vazia e a ação seguinte. Uma lista vazia, um filtro local sem correspondência e uma indisponibilidade da fonte exigem mensagens distintas.
- Use botões nativos para ações, links para destinos e rótulos nos controles. O menu móvel aceita Tab e Escape. Os painéis carregam da mesma origem.
- Os padrões se inspiram no tratamento de validação, foco e feedback usado pelo [GOV.UK Design System](https://design-system.service.gov.uk/components/error-summary/).

## Verificação e metas

A tabela de licitações renderiza a página corrente de até dez registros. O bundle React é carregado nos painéis que o utilizam. O artefato desta revisão tem 304.565 bytes antes da compressão HTTP. A medição de experiência de campo (LCP, INP e CLS) e o teste com volume representativo são pendentes. Use como referências iniciais os indicadores de desempenho recomendados pelo [Google Core Web Vitals](https://developers.google.com/search/docs/appearance/core-web-vitals). Separe o tempo de renderização do portal do tempo de resposta externa do PNCP.

Na homologação, confira fluxo por teclado, foco após erro, estados de recuperação e viewport estreito. O [relatório de auditoria](AUDITORIA_MVP.md) registra as checagens executadas.
