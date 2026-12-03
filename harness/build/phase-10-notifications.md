# Sprint 10 — Notificações

**Status** — PROPOSED. Roteiro preliminar sujeito à autorização da fase.

## Objetivo

Entregar alertas factuais e mensagens de análise autorizadas aos responsáveis, com registro de tentativas.

## Escopo

Slack, e-mail e WhatsApp oficial, com isolamento por tenant, histórico e retentativas.

## Fora do escopo

Disparos a destinos não autorizados e envio de análise ou recomendação sem aprovação humana.

## Pré-requisitos

Provedores, destinatários, ambiente de teste e política de envio aprovados.

## Entregáveis

Adaptadores autorizados, entregas e reconciliação.

## Critérios de aceite

Alerta factual oficial pode sair automaticamente para o destino autorizado no mesmo tenant. Mensagem com análise ou recomendação exige aprovação da versão e do destino. Resultados ambíguos são reconciliados antes de nova tentativa.

## Riscos

Duplicidade, entrega ao destino errado e sucesso remoto sem registro local.

## Dependências

Carteiras e monitoramento. A trilha de análises depende da Sprint 9. As decisões de implementação devem alinhar ADR-0004 e ADR-0005 aos [requisitos do produto](../../docs/requirements/PRODUCT_REQUIREMENTS.md).

## Testes previstos

Alerta automático válido, destino de outro tenant, análise sem aprovação, falha de entrega, reprocessamento, mudança de versão e resposta ambígua.

## Condições de bloqueio

Credenciais, canal oficial ou destinatários não autorizados.
