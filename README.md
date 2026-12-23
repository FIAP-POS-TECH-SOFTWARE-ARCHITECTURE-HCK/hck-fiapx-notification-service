# hck-fiapx-notification-service

## O que é

Notificação por e-mail do resultado do processamento.

Responsabilidade, entradas, saídas e decisões locais em [docs/arquitetura.md](docs/arquitetura.md).

### Como funciona

O serviço consome a fila `hck-fiapx-notificacao-<env>`, que recebe do tópico de eventos só `VideoFalhou` e `VideoProcessado`. Para cada evento:

1. valida o envelope contra `contratos/` (evento fora do contrato é logado e descartado, porque reentregar não resolve);
2. reserva o evento no DynamoDB com um put condicional: só um consumidor envia, mesmo com entrega duplicada da SQS;
3. monta o e-mail (texto e HTML, com tudo que vem do evento escapado) e envia por SMTP;
4. marca o evento como `ENVIADO` e grava o histórico do usuário, sem e-mail e sem nome.

`VideoFalhou` sempre gera e-mail. `VideoProcessado` só gera quando `NOTIFICAR_SUCESSO=true`.

### Idempotência

Tabela `hck-fiapx-notificacoes-<env>` (PK `pk`, SK `sk`, TTL em `expiraEm`):

| Item      | `pk`                  | `sk`                      | Atributos                                                                                                                  |
| --------- | --------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Evento    | `EVENTO#<eventoId>`   | `EVENTO`                  | `status` (`ENVIANDO`, `ENVIADO`, `FALHA_ENVIO`), `reservadoEm`, `enviadoEm`, `messageIdSmtp`, `erro`, `expiraEm` (30 dias) |
| Histórico | `USUARIO#<usuarioId>` | `<ocorridoEm>#<eventoId>` | `eventoId`, `tipo`, `videoId`, `status`                                                                                    |

A reserva vence quando o item não existe, quando o envio anterior falhou ou quando ficou em `ENVIANDO` por mais de 5 minutos (consumidor que morreu no meio). Se outro consumidor está enviando agora, a mensagem volta para a fila e é conferida de novo depois.

### Falhas

- **SMTP fora do ar:** o evento fica `FALHA_ENVIO` e a mensagem não é apagada. A SQS reentrega e, depois de 3 tentativas, a mensagem vai para a DLQ.
- **Evento inválido** (por exemplo, sem `email`): logado como `notificacao.evento_invalido` e apagado.
- Logs mostram só `eventoId`, `videoId` e `tipo`. Endereços de e-mail são retirados das mensagens de erro do SMTP.

### Métricas

Em `/metrics`, além das métricas padrão do processo:

| Métrica                    | Labels                                                                                                                                    | Descrição        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `fiapx_notificacoes_total` | `tipo` (`VideoFalhou`, `VideoProcessado`, `desconhecido`), `resultado` (`enviado`, `ignorado`, `falha_envio`, `em_andamento`, `invalido`) | Eventos tratados |

## Como rodar localmente

> Primeira vez no projeto? O [guia de execução](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/docs/guia-de-execucao.md) mostra o passo a passo do zero: clonar os repositórios, rodar
> tudo localmente e subir numa conta do AWS Academy.

**Só este serviço**, com as dependências do `docker-compose.dev.yml`:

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

**O sistema inteiro** (os 4 serviços e a web) sobe com o script da web, com os repositórios clonados lado a lado:

```bash
cd ../hck-fiapx-web
npm run e2e:ambiente            # http://localhost:3000
npm run e2e:ambiente -- --parar
```

## Testes e cobertura

```bash
npm test              # unitários e BDD
npm run test:cov      # com cobertura (mínimo de 80%)
npm run test:integracao  # MiniStack e Mailpit via Testcontainers (precisa de Docker)
```

`npm run sonar:scan` roda a análise no SonarQube e o quality gate "Cobertura 80", com o mesmo script do CI (SonarQube em `SONAR_HOST_URL`, padrão `http://localhost:9000`).

![Análise no SonarQube](docs/evidencias/sonar.png)

## CI/CD

- **CI** (`.github/workflows/ci.yml`, workflow comum da organização) em todo PR: `lint`, `testes`, `integracao`, `qualidade` (SonarQube), `contrato`, `build` e `seguranca` (`npm audit` e Trivy).

Manifestos em `k8s/` (Kustomize): 1 réplica em homolog e 2 em prod, requests de 50m de CPU e 96Mi de memória, `ServiceMonitor` para o Prometheus. O SMTP é o Mailpit do próprio namespace (`hck-fiapx-mailpit:1025`).

O CD (`.github/workflows/cd.yml`) publica a imagem no ECR e aplica o overlay do ambiente (`develop` → homolog, `main` → prod). Fila, tabela e URL da web vêm do SSM:

- `/fiapx/<ambiente>/sqs-notificacao-url`
- `/fiapx/<ambiente>/dynamodb-notificacoes`
- `/fiapx/<ambiente>/web-url`

Para ver os e-mails em homolog: `kubectl port-forward svc/hck-fiapx-mailpit 8025 -n homolog` e abrir http://localhost:8025.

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

## Links

- [Arquitetura deste serviço](docs/arquitetura.md)
- [Visão geral da arquitetura do FIAP X](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/visao-geral.md)
- Organização: [FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK)
