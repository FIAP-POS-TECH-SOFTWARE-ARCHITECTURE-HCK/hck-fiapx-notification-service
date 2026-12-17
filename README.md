# hck-fiapx-notification-service

Notificação por e-mail do resultado do processamento.

## Como funciona

O serviço consome a fila `hck-fiapx-notificacao-<env>`, que recebe do tópico de eventos só `VideoFalhou` e `VideoProcessado`. Para cada evento:

1. valida o envelope contra `contratos/` (evento fora do contrato é logado e descartado, porque reentregar não resolve);
2. reserva o evento no DynamoDB com um put condicional: só um consumidor envia, mesmo com entrega duplicada da SQS;
3. monta o e-mail (texto e HTML, com tudo que vem do evento escapado) e envia por SMTP;
4. marca o evento como `ENVIADO` e grava o histórico do usuário, sem e-mail e sem nome.

`VideoFalhou` sempre gera e-mail. `VideoProcessado` só gera quando `NOTIFICAR_SUCESSO=true`.

## Idempotência

Tabela `hck-fiapx-notificacoes-<env>` (PK `pk`, SK `sk`, TTL em `expiraEm`):

| Item      | `pk`                  | `sk`                      | Atributos                                                                                                                  |
| --------- | --------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Evento    | `EVENTO#<eventoId>`   | `EVENTO`                  | `status` (`ENVIANDO`, `ENVIADO`, `FALHA_ENVIO`), `reservadoEm`, `enviadoEm`, `messageIdSmtp`, `erro`, `expiraEm` (30 dias) |
| Histórico | `USUARIO#<usuarioId>` | `<ocorridoEm>#<eventoId>` | `eventoId`, `tipo`, `videoId`, `status`                                                                                    |

A reserva vence quando o item não existe, quando o envio anterior falhou ou quando ficou em `ENVIANDO` por mais de 5 minutos (consumidor que morreu no meio). Se outro consumidor está enviando agora, a mensagem volta para a fila e é conferida de novo depois.

## Falhas

- **SMTP fora do ar:** o evento fica `FALHA_ENVIO` e a mensagem não é apagada. A SQS reentrega e, depois de 3 tentativas, a mensagem vai para a DLQ.
- **Evento inválido** (por exemplo, sem `email`): logado como `notificacao.evento_invalido` e apagado.
- Logs mostram só `eventoId`, `videoId` e `tipo`. Endereços de e-mail são retirados das mensagens de erro do SMTP.

## Configuração

| Variável                         | Padrão                     | Descrição                                           |
| -------------------------------- | -------------------------- | --------------------------------------------------- |
| `SQS_NOTIFICACAO_URL`            | obrigatória                | Fila de notificação                                 |
| `DYNAMODB_TABELA_NOTIFICACOES`   | obrigatória                | Tabela de idempotência e histórico                  |
| `WEB_URL`                        | obrigatória                | Base do link do e-mail (`<WEB_URL>/videos`)         |
| `SMTP_HOST`, `SMTP_PORT`         | `localhost`, `1025`        | Servidor SMTP (Mailpit)                             |
| `EMAIL_REMETENTE`                | `nao-responda@fiapx.local` | Remetente                                           |
| `NOTIFICAR_SUCESSO`              | `false`                    | Envia e-mail também quando o zip fica pronto        |
| `CONCORRENCIA_NOTIFICACAO`       | `5`                        | Mensagens tratadas ao mesmo tempo                   |
| `VISIBILIDADE_SEGUNDOS`          | `60`                       | Visibility timeout de cada recebimento              |
| `AWS_REGION`, `AWS_ENDPOINT_URL` | `us-east-1`, —             | `AWS_ENDPOINT_URL` só no ambiente local (MiniStack) |
| `PORT`                           | `3004`                     | Health e métricas                                   |

## Métricas

Em `/metrics`, além das métricas padrão do processo:

| Métrica                    | Labels                                                                                                                                    | Descrição        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `fiapx_notificacoes_total` | `tipo` (`VideoFalhou`, `VideoProcessado`, `desconhecido`), `resultado` (`enviado`, `ignorado`, `falha_envio`, `em_andamento`, `invalido`) | Eventos tratados |

## Deploy

Manifestos em `k8s/` (Kustomize): 1 réplica em homolog e 2 em prod, requests de 50m de CPU e 96Mi de memória, `ServiceMonitor` para o Prometheus. O SMTP é o Mailpit do próprio namespace (`hck-fiapx-mailpit:1025`).

O CD (`.github/workflows/cd.yml`) publica a imagem no ECR e aplica o overlay do ambiente (`develop` → homolog, `main` → prod). Fila, tabela e URL da web vêm do SSM:

- `/fiapx/<ambiente>/sqs-notificacao-url`
- `/fiapx/<ambiente>/dynamodb-notificacoes`
- `/fiapx/<ambiente>/web-url`

Para ver os e-mails em homolog: `kubectl port-forward svc/hck-fiapx-mailpit 8025 -n homolog` e abrir http://localhost:8025.

## Rodando local

```bash
npm ci
npm run dev:up        # MiniStack, Mailpit e demais dependências
npm run aws:local     # filas, tópicos e tabela no MiniStack
SQS_NOTIFICACAO_URL=http://localhost:4566/000000000000/hck-fiapx-notificacao-local \
DYNAMODB_TABELA_NOTIFICACOES=hck-fiapx-notificacoes-local \
WEB_URL=http://localhost:3000 AWS_ENDPOINT_URL=http://localhost:4566 \
npm run start:dev
```

Os e-mails aparecem no Mailpit em http://localhost:8025.

## Testes

```bash
npm test              # unitários e BDD
npm run test:cov      # com cobertura (mínimo de 80%)
npm run test:integracao  # MiniStack e Mailpit via Testcontainers (precisa de Docker)
```
