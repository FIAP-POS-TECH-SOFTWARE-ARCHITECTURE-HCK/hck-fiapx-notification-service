import { GetCommand, PutCommand, UpdateCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { ItemHistorico, RegistroNotificacoes, ResultadoReserva } from "../portas";

export type OpcoesRegistro = {
	/** Depois deste tempo em `ENVIANDO`, a reserva é considerada travada e outro consumidor pode reenviar. */
	travaMs: number;
	/** Tempo de vida do item de idempotência (atributo de TTL `expiraEm`). */
	retencaoDias: number;
	agora: () => Date;
};

const OPCOES_PADRAO: OpcoesRegistro = { travaMs: 5 * 60_000, retencaoDias: 30, agora: () => new Date() };

const chaveEvento = (eventoId: string) => ({ pk: `EVENTO#${eventoId}`, sk: "EVENTO" });

const eCondicaoFalhou = (erro: unknown): boolean => (erro as Error)?.name === "ConditionalCheckFailedException";

/**
 * Idempotência e histórico na tabela `hck-fiapx-notificacoes-<env>` (PK `pk`, SK `sk`).
 * Item do evento: `EVENTO#<eventoId>` / `EVENTO`. Histórico: `USUARIO#<usuarioId>` / `<ocorridoEm>#<eventoId>`.
 */
export class RegistroNotificacoesDynamo implements RegistroNotificacoes {
	private readonly opcoes: OpcoesRegistro;

	constructor(
		private readonly dynamo: DynamoDBDocumentClient,
		private readonly tabela: string,
		opcoes: Partial<OpcoesRegistro> = {},
	) {
		this.opcoes = { ...OPCOES_PADRAO, ...opcoes };
	}

	async reservar(eventoId: string): Promise<ResultadoReserva> {
		const agora = this.opcoes.agora();
		const limiteTrava = new Date(agora.getTime() - this.opcoes.travaMs).toISOString();
		try {
			await this.dynamo.send(
				new PutCommand({
					TableName: this.tabela,
					Item: {
						...chaveEvento(eventoId),
						status: "ENVIANDO",
						reservadoEm: agora.toISOString(),
						expiraEm: Math.floor(agora.getTime() / 1000) + this.opcoes.retencaoDias * 86_400,
					},
					// Livre, falhou antes ou ficou travado em ENVIANDO: só um put condicional vence.
					ConditionExpression: "attribute_not_exists(pk) OR #status = :falha OR (#status = :enviando AND reservadoEm < :limite)",
					ExpressionAttributeNames: { "#status": "status" },
					ExpressionAttributeValues: { ":falha": "FALHA_ENVIO", ":enviando": "ENVIANDO", ":limite": limiteTrava },
				}),
			);
			return "RESERVADO";
		} catch (erro) {
			if (!eCondicaoFalhou(erro)) throw erro;
		}
		const { Item } = await this.dynamo.send(
			new GetCommand({ TableName: this.tabela, Key: chaveEvento(eventoId), ConsistentRead: true }),
		);
		return Item?.status === "ENVIADO" ? "JA_ENVIADO" : "EM_ANDAMENTO";
	}

	async marcarEnviado(eventoId: string, messageId: string): Promise<void> {
		await this.dynamo.send(
			new UpdateCommand({
				TableName: this.tabela,
				Key: chaveEvento(eventoId),
				UpdateExpression: "SET #status = :status, enviadoEm = :agora, messageIdSmtp = :messageId REMOVE erro",
				ExpressionAttributeNames: { "#status": "status" },
				ExpressionAttributeValues: { ":status": "ENVIADO", ":agora": this.opcoes.agora().toISOString(), ":messageId": messageId },
			}),
		);
	}

	async marcarFalha(eventoId: string, erro: string): Promise<void> {
		await this.dynamo.send(
			new UpdateCommand({
				TableName: this.tabela,
				Key: chaveEvento(eventoId),
				UpdateExpression: "SET #status = :status, falhouEm = :agora, erro = :erro",
				ExpressionAttributeNames: { "#status": "status" },
				ExpressionAttributeValues: { ":status": "FALHA_ENVIO", ":agora": this.opcoes.agora().toISOString(), ":erro": erro },
			}),
		);
	}

	async registrarHistorico(usuarioId: string, item: ItemHistorico): Promise<void> {
		await this.dynamo.send(
			new PutCommand({
				TableName: this.tabela,
				Item: {
					pk: `USUARIO#${usuarioId}`,
					sk: `${item.ocorridoEm}#${item.eventoId}`,
					eventoId: item.eventoId,
					tipo: item.tipo,
					videoId: item.videoId,
					status: item.status,
				},
			}),
		);
	}
}
