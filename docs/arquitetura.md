# Arquitetura do hck-fiapx-notification-service

Parte do FIAP X. A visão do sistema inteiro (containers, fluxos, ADRs) está na [visão geral da arquitetura](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/visao-geral.md).

## Responsabilidade

Avisar o usuário por e-mail do resultado do processamento: sempre quando o vídeo falha e, se ligado, quando o zip fica pronto. Uma queda do SMTP não afeta o resto do sistema.

## Entradas

| Origem | O quê |
| --- | --- |
| SQS `hck-fiapx-notificacao-<env>` | `VideoFalhou` e `VideoProcessado` do tópico de eventos (filtro por `tipo`), com e-mail, nome e nome do arquivo no payload |

## Saídas

| Destino | O quê |
| --- | --- |
| SMTP (Mailpit do namespace) | e-mail em texto e HTML, em português, com o motivo da falha e o link para "Meus vídeos" |
| DynamoDB `hck-fiapx-notificacoes-<env>` | reserva do evento (`EVENTO#<eventoId>`) e histórico por usuário, sem e-mail nem nome, com TTL de 30 dias |

## Decisões locais

- **Exatamente um e-mail por evento:** put condicional no DynamoDB reserva o `eventoId` antes do envio. A reserva expira se o consumidor morrer no meio (5 min em `ENVIANDO`) ou se o envio anterior falhou.
- **Falha de SMTP reentrega:** o evento fica `FALHA_ENVIO` e a mensagem não é apagada; depois de 3 entregas vai para a DLQ, que alimenta alerta.
- **Evento fora do contrato** é logado e descartado, porque reentregar não resolve.
- **Tudo que vem do evento é escapado** no HTML; os logs mostram só `eventoId`, `videoId` e `tipo`, e endereços de e-mail são retirados das mensagens de erro do SMTP.
- `NOTIFICAR_SUCESSO` liga o e-mail de zip pronto (ligado nos manifestos).

ADRs relacionadas: [0011 Mailpit](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/adr/0011-mailpit-para-e-mail.md), [0010 PostgreSQL, Redis e DynamoDB](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/adr/0010-postgres-redis-e-dynamodb.md), [0008 idempotência](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/adr/0008-heartbeat-e-idempotencia.md).
