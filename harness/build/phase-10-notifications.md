# Sprint 10 — Notificações

**Status** — PROPOSED. Roteiro preliminar sujeito à autorização da fase.

## Objetivo

Entregar conteúdo aprovado e rastrear tentativas.

## Escopo

Telegram, WhatsApp oficial conforme autorização, histórico e retentativas.

## Fora do escopo

Disparos sem aprovação e canais não autorizados.

## Pré-requisitos

Provedores, destinatários, ambiente de teste e política de envio aprovados.

## Entregáveis

Adaptadores autorizados, entregas e reconciliação.

## Critérios de aceite

Envio sem aprovação é bloqueado e resultado ambíguo é reconciliado antes de nova tentativa.

## Riscos

Duplicidade, entrega ao destino errado e sucesso remoto sem registro local.

## Dependências

Sprint 9, ADR-0004 e ADR-0005.

## Testes previstos

Falha de entrega, reprocessamento, mudança de versão e resposta ambígua.

## Condições de bloqueio

Credenciais, canal oficial ou destinatários não autorizados.
