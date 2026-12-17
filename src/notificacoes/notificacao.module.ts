import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { SQSClient } from "@aws-sdk/client-sqs";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { Module } from "@nestjs/common";
import { criarClienteAws } from "../common/aws/criar-cliente-aws";
import { ConsumidorSqs } from "../mensageria/consumidor-sqs";
import { ConsumidorNotificacao } from "./consumidor-notificacao";
import { EnviarNotificacaoUseCase } from "./enviar-notificacao.use-case";
import { EnviadorSmtp } from "./infrastructure/enviador.smtp";
import { RegistroNotificacoesDynamo } from "./infrastructure/registro.dynamodb";
import { NotificacaoService } from "./notificacao.service";

const numero = (valor: string | undefined, padrao: number): number => {
	const convertido = Number(valor);
	return valor && Number.isFinite(convertido) ? convertido : padrao;
};

const obrigatoria = (env: NodeJS.ProcessEnv, nome: string): string => {
	const valor = env[nome];
	if (!valor) throw new Error(`${nome} não definido`);
	return valor;
};

/** Monta o serviço com tudo vindo do ambiente. Configuração faltando derruba a subida (falha cedo). */
export function criarNotificacaoService(env: NodeJS.ProcessEnv = process.env): NotificacaoService {
	const filaUrl = obrigatoria(env, "SQS_NOTIFICACAO_URL");
	const tabela = obrigatoria(env, "DYNAMODB_TABELA_NOTIFICACOES");
	const webUrl = obrigatoria(env, "WEB_URL");
	const enviador = EnviadorSmtp.criar({
		host: env.SMTP_HOST ?? "localhost",
		porta: numero(env.SMTP_PORT, 1025),
		remetente: env.EMAIL_REMETENTE ?? "nao-responda@fiapx.local",
	});
	const registro = new RegistroNotificacoesDynamo(DynamoDBDocumentClient.from(criarClienteAws(DynamoDBClient)), tabela);
	const caso = new EnviarNotificacaoUseCase(registro, enviador, { notificarSucesso: env.NOTIFICAR_SUCESSO === "true", webUrl });
	return new NotificacaoService(
		new ConsumidorSqs(criarClienteAws(SQSClient)),
		new ConsumidorNotificacao(caso),
		filaUrl,
		{ concorrencia: numero(env.CONCORRENCIA_NOTIFICACAO, 5), visibilidadeSegundos: numero(env.VISIBILIDADE_SEGUNDOS, 60) },
		() => enviador.fechar(),
	);
}

@Module({
	providers: [{ provide: NotificacaoService, useFactory: () => criarNotificacaoService() }],
})
export class NotificacaoModule {}
