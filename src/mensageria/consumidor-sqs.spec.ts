import { ChangeMessageVisibilityCommand, DeleteMessageCommand, ReceiveMessageCommand, type SQSClient } from "@aws-sdk/client-sqs";
import { obterCorrelacaoId } from "../common/logging/correlacao";
import { ConsumidorSqs } from "./consumidor-sqs";

const FILA = "http://localhost:4566/000000000000/hck-fiapx-video-eventos-local";

type MensagemFalsa = {
	MessageId: string;
	ReceiptHandle: string;
	Body: string;
	MessageAttributes?: Record<string, { StringValue: string }>;
};

/** SQS falso: entrega cada lote uma vez e depois fica vazio (com espera curta, como o long polling). */
function sqsFalso(lotes: MensagemFalsa[][]) {
	const comandos: unknown[] = [];
	const send = jest.fn(async (comando: unknown, opcoes?: { abortSignal?: AbortSignal }) => {
		comandos.push(comando);
		if (comando instanceof ReceiveMessageCommand) {
			const lote = lotes.shift();
			if (lote) return { Messages: lote };
			await new Promise((resolve, reject) => {
				const t = setTimeout(resolve, 20);
				opcoes?.abortSignal?.addEventListener("abort", () => (clearTimeout(t), reject(new Error("abortado"))));
			});
			return {};
		}
		return {};
	});
	return { cliente: { send } as unknown as SQSClient, comandos };
}

const mensagem = (id: string, corpo: unknown, correlacaoId?: string): MensagemFalsa => ({
	MessageId: id,
	ReceiptHandle: `rh-${id}`,
	Body: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
	MessageAttributes: correlacaoId ? { correlacaoId: { StringValue: correlacaoId } } : undefined,
});

const apagados = (comandos: unknown[]) =>
	comandos.filter((c): c is DeleteMessageCommand => c instanceof DeleteMessageCommand).map((c) => c.input.ReceiptHandle);

const esperarAte = async (condicao: () => boolean) => {
	for (let i = 0; i < 200 && !condicao(); i++) await new Promise((r) => setTimeout(r, 5));
};

describe("ConsumidorSqs", () => {
	it("entrega corpo e atributos ao handler e apaga só quando o handler resolve", async () => {
		const { cliente, comandos } = sqsFalso([[mensagem("1", { a: 1 }, "corr-1"), mensagem("2", { a: 2 })]]);
		const consumidor = new ConsumidorSqs(cliente);
		const recebidos: unknown[] = [];
		const handler = jest.fn(async (corpo: unknown, atributos: Record<string, string>) => {
			recebidos.push({ corpo, atributos, correlacao: obterCorrelacaoId() });
			if ((corpo as { a: number }).a === 2) throw new Error("falha no handler");
		});

		consumidor.iniciar(FILA, handler, { concorrencia: 2, visibilidadeSegundos: 60 });
		await esperarAte(() => handler.mock.calls.length === 2);
		await consumidor.parar();

		expect(recebidos).toContainEqual({ corpo: { a: 1 }, atributos: { correlacaoId: "corr-1" }, correlacao: "corr-1" });
		expect(apagados(comandos)).toEqual(["rh-1"]);
		const recebimento = comandos.find((c) => c instanceof ReceiveMessageCommand) as ReceiveMessageCommand;
		expect(recebimento.input).toMatchObject({ QueueUrl: FILA, MaxNumberOfMessages: 2, VisibilityTimeout: 60, WaitTimeSeconds: 20 });
	});

	it("corpo que não é JSON não chega ao handler e não é apagado (vai para a DLQ pelo redrive)", async () => {
		const { cliente, comandos } = sqsFalso([[mensagem("1", "{nao-json")]]);
		const consumidor = new ConsumidorSqs(cliente);
		const handler = jest.fn();

		consumidor.iniciar(FILA, handler, { concorrencia: 1, visibilidadeSegundos: 30 });
		await esperarAte(() => comandos.length >= 2);
		await consumidor.parar();

		expect(handler).not.toHaveBeenCalled();
		expect(apagados(comandos)).toEqual([]);
	});

	it("processa no máximo `concorrencia` mensagens ao mesmo tempo (lote do SQS limitado a 10)", async () => {
		const lote = Array.from({ length: 3 }, (_, i) => mensagem(String(i), { i }));
		const { cliente, comandos } = sqsFalso([lote]);
		const consumidor = new ConsumidorSqs(cliente);
		let emAndamento = 0;
		let maximo = 0;
		const handler = jest.fn(async () => {
			maximo = Math.max(maximo, ++emAndamento);
			await new Promise((r) => setTimeout(r, 10));
			emAndamento--;
		});

		consumidor.iniciar(FILA, handler, { concorrencia: 20, visibilidadeSegundos: 30 });
		await esperarAte(() => handler.mock.calls.length === 3);
		await consumidor.parar();

		expect(maximo).toBe(3);
		expect((comandos[0] as ReceiveMessageCommand).input.MaxNumberOfMessages).toBe(10);
		expect(comandos.some((c) => c instanceof ChangeMessageVisibilityCommand)).toBe(false);
	});

	it("erro no recebimento não derruba o laço: tenta de novo depois de esperar", async () => {
		const { cliente } = sqsFalso([]);
		const send = (cliente as unknown as { send: jest.Mock }).send;
		const original = send.getMockImplementation()!;
		send.mockImplementationOnce(async () => {
			throw new Error("rede");
		});
		send.mockImplementation(original);
		const consumidor = new ConsumidorSqs(cliente, { esperaAposErroMs: 1 });

		consumidor.iniciar(FILA, jest.fn(), { concorrencia: 1, visibilidadeSegundos: 30 });
		await esperarAte(() => send.mock.calls.length >= 3);
		await consumidor.parar();

		expect(send.mock.calls.length).toBeGreaterThanOrEqual(3);
	});

	it("parar() interrompe o long polling e iniciar de novo é ignorado enquanto ativo", async () => {
		const { cliente } = sqsFalso([]);
		const consumidor = new ConsumidorSqs(cliente);
		const send = (cliente as unknown as { send: jest.Mock }).send;

		consumidor.iniciar(FILA, jest.fn(), { concorrencia: 1, visibilidadeSegundos: 30 });
		consumidor.iniciar(FILA, jest.fn(), { concorrencia: 1, visibilidadeSegundos: 30 });
		await consumidor.parar();
		const chamadas = send.mock.calls.length;
		await new Promise((r) => setTimeout(r, 50));

		expect(send.mock.calls.length).toBe(chamadas);
		await consumidor.parar();
	});
});
