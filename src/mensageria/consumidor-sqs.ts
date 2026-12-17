import { DeleteMessageCommand, type Message, ReceiveMessageCommand, type SQSClient } from "@aws-sdk/client-sqs";
import { Logger } from "@nestjs/common";
import { setTimeout as esperar } from "node:timers/promises";
import { executarComCorrelacao, normalizarCorrelacaoId } from "../common/logging/correlacao";

export type AtributosMensagem = Record<string, string>;
export type HandlerMensagem = (corpo: unknown, atributos: AtributosMensagem) => Promise<void>;
export type OpcoesConsumidor = { concorrencia: number; visibilidadeSegundos: number };

const MAXIMO_POR_RECEBIMENTO = 10;
const ESPERA_LONGA_SEGUNDOS = 20;

/**
 * Consome uma fila SQS em long polling. Apaga a mensagem só quando o handler resolve; se ele rejeita
 * (ou o corpo não é JSON), a mensagem volta depois do visibility timeout e, esgotado o redrive, vai para a DLQ.
 */
export class ConsumidorSqs {
	private readonly logger = new Logger(ConsumidorSqs.name);
	private ativo = false;
	private abortador = new AbortController();
	private laco?: Promise<void>;

	constructor(
		private readonly sqs: SQSClient,
		private readonly ajustes: { esperaAposErroMs: number } = { esperaAposErroMs: 5_000 },
	) {}

	iniciar(filaUrl: string, handler: HandlerMensagem, opcoes: OpcoesConsumidor): void {
		if (this.ativo) return;
		this.ativo = true;
		this.abortador = new AbortController();
		this.laco = this.executar(filaUrl, handler, opcoes);
	}

	/** Para de receber e espera as mensagens em andamento (shutdown gracioso). */
	async parar(): Promise<void> {
		this.ativo = false;
		this.abortador.abort();
		await this.laco;
		this.laco = undefined;
	}

	private async executar(filaUrl: string, handler: HandlerMensagem, opcoes: OpcoesConsumidor): Promise<void> {
		while (this.ativo) {
			try {
				const { Messages } = await this.sqs.send(
					new ReceiveMessageCommand({
						QueueUrl: filaUrl,
						MaxNumberOfMessages: Math.min(opcoes.concorrencia, MAXIMO_POR_RECEBIMENTO),
						WaitTimeSeconds: ESPERA_LONGA_SEGUNDOS,
						VisibilityTimeout: opcoes.visibilidadeSegundos,
						MessageAttributeNames: ["All"],
					}),
					{ abortSignal: this.abortador.signal },
				);
				await Promise.all((Messages ?? []).map((mensagem) => this.tratar(filaUrl, mensagem, handler)));
			} catch (erro) {
				if (!this.ativo) break;
				this.logger.error({ evento: "fila.falha_recebimento", erro: (erro as Error).message });
				await esperar(this.ajustes.esperaAposErroMs, undefined, { signal: this.abortador.signal }).catch(() => undefined);
			}
		}
	}

	private async tratar(filaUrl: string, mensagem: Message, handler: HandlerMensagem): Promise<void> {
		let corpo: unknown;
		try {
			corpo = JSON.parse(mensagem.Body ?? "");
		} catch {
			this.logger.error({ evento: "fila.corpo_invalido", mensagemId: mensagem.MessageId });
			return;
		}
		const atributos: AtributosMensagem = {};
		for (const [nome, valor] of Object.entries(mensagem.MessageAttributes ?? {})) {
			if (valor.StringValue !== undefined) atributos[nome] = valor.StringValue;
		}
		try {
			await executarComCorrelacao(normalizarCorrelacaoId(atributos.correlacaoId), () => handler(corpo, atributos));
			await this.sqs.send(new DeleteMessageCommand({ QueueUrl: filaUrl, ReceiptHandle: mensagem.ReceiptHandle }));
		} catch (erro) {
			this.logger.error({ evento: "fila.falha_handler", mensagemId: mensagem.MessageId, erro: (erro as Error).message });
		}
	}
}
