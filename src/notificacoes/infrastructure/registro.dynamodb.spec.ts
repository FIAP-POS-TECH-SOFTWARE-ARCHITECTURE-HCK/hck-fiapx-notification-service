import { GetCommand, PutCommand, UpdateCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { RegistroNotificacoesDynamo } from "./registro.dynamodb";

const AGORA = new Date("2026-12-12T18:00:00.000Z");
const TABELA = "hck-fiapx-notificacoes-local";

const condicaoFalhou = () => Object.assign(new Error("The conditional request failed"), { name: "ConditionalCheckFailedException" });

function dynamoFalso(respostas: unknown[] = []) {
	const comandos: unknown[] = [];
	const send = jest.fn(async (comando: unknown) => {
		comandos.push(comando);
		const resposta = respostas.shift();
		if (resposta instanceof Error) throw resposta;
		return resposta ?? {};
	});
	return { cliente: { send } as unknown as DynamoDBDocumentClient, comandos };
}

const criar = (dynamo: DynamoDBDocumentClient) => new RegistroNotificacoesDynamo(dynamo, TABELA, { agora: () => AGORA });

describe("RegistroNotificacoesDynamo", () => {
	describe("reservar", () => {
		it("grava ENVIANDO com put condicional e TTL de 30 dias", async () => {
			const { cliente, comandos } = dynamoFalso();

			await expect(criar(cliente).reservar("ev-1")).resolves.toBe("RESERVADO");

			const put = comandos[0] as PutCommand;
			expect(put).toBeInstanceOf(PutCommand);
			expect(put.input.TableName).toBe(TABELA);
			expect(put.input.Item).toEqual({
				pk: "EVENTO#ev-1",
				sk: "EVENTO",
				status: "ENVIANDO",
				reservadoEm: AGORA.toISOString(),
				expiraEm: Math.floor(AGORA.getTime() / 1000) + 30 * 86_400,
			});
			expect(put.input.ConditionExpression).toContain("attribute_not_exists(pk)");
			expect(put.input.ExpressionAttributeValues).toEqual({
				":falha": "FALHA_ENVIO",
				":enviando": "ENVIANDO",
				":limite": "2026-12-12T17:55:00.000Z",
			});
		});

		it("condição falhou e o item está ENVIADO: JA_ENVIADO (leitura consistente)", async () => {
			const { cliente, comandos } = dynamoFalso([condicaoFalhou(), { Item: { status: "ENVIADO" } }]);

			await expect(criar(cliente).reservar("ev-1")).resolves.toBe("JA_ENVIADO");

			const get = comandos[1] as GetCommand;
			expect(get).toBeInstanceOf(GetCommand);
			expect(get.input).toEqual({ TableName: TABELA, Key: { pk: "EVENTO#ev-1", sk: "EVENTO" }, ConsistentRead: true });
		});

		it("condição falhou e o item está ENVIANDO recente: EM_ANDAMENTO", async () => {
			const { cliente } = dynamoFalso([condicaoFalhou(), { Item: { status: "ENVIANDO" } }]);
			await expect(criar(cliente).reservar("ev-1")).resolves.toBe("EM_ANDAMENTO");
		});

		it("condição falhou e o item sumiu (TTL): EM_ANDAMENTO, para a reentrega tentar de novo", async () => {
			const { cliente } = dynamoFalso([condicaoFalhou(), {}]);
			await expect(criar(cliente).reservar("ev-1")).resolves.toBe("EM_ANDAMENTO");
		});

		it("outros erros do DynamoDB são repassados", async () => {
			const { cliente } = dynamoFalso([new Error("ProvisionedThroughputExceeded")]);
			await expect(criar(cliente).reservar("ev-1")).rejects.toThrow("ProvisionedThroughputExceeded");
		});

		it("usa trava de 5 minutos por padrão", async () => {
			const { cliente, comandos } = dynamoFalso();
			await new RegistroNotificacoesDynamo(cliente, TABELA).reservar("ev-1");
			const { ":limite": limite } = (comandos[0] as PutCommand).input.ExpressionAttributeValues as Record<string, string>;
			const diferenca = Date.now() - new Date(limite).getTime();
			expect(diferenca).toBeGreaterThanOrEqual(5 * 60_000);
			expect(diferenca).toBeLessThan(5 * 60_000 + 5_000);
		});
	});

	it("marcarEnviado grava status, data e id da mensagem SMTP", async () => {
		const { cliente, comandos } = dynamoFalso();

		await criar(cliente).marcarEnviado("ev-1", "<abc@fiapx.local>");

		const update = comandos[0] as UpdateCommand;
		expect(update).toBeInstanceOf(UpdateCommand);
		expect(update.input.Key).toEqual({ pk: "EVENTO#ev-1", sk: "EVENTO" });
		expect(update.input.UpdateExpression).toContain("REMOVE erro");
		expect(update.input.ExpressionAttributeValues).toEqual({
			":status": "ENVIADO",
			":agora": AGORA.toISOString(),
			":messageId": "<abc@fiapx.local>",
		});
	});

	it("marcarFalha grava FALHA_ENVIO com o erro", async () => {
		const { cliente, comandos } = dynamoFalso();

		await criar(cliente).marcarFalha("ev-1", "connect ECONNREFUSED");

		const update = comandos[0] as UpdateCommand;
		expect(update.input.ExpressionAttributeValues).toEqual({
			":status": "FALHA_ENVIO",
			":agora": AGORA.toISOString(),
			":erro": "connect ECONNREFUSED",
		});
	});

	it("registrarHistorico grava por usuário, ordenado pela data do evento", async () => {
		const { cliente, comandos } = dynamoFalso();

		await criar(cliente).registrarHistorico("us-1", {
			eventoId: "ev-1",
			tipo: "VideoFalhou",
			videoId: "vi-1",
			ocorridoEm: "2026-12-12T18:00:09.000Z",
			status: "ENVIADO",
		});

		expect((comandos[0] as PutCommand).input).toEqual({
			TableName: TABELA,
			Item: {
				pk: "USUARIO#us-1",
				sk: "2026-12-12T18:00:09.000Z#ev-1",
				eventoId: "ev-1",
				tipo: "VideoFalhou",
				videoId: "vi-1",
				status: "ENVIADO",
			},
		});
	});
});
