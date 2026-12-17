import { BeforeApplicationShutdown, OnApplicationBootstrap } from "@nestjs/common";
import type { ConsumidorSqs, OpcoesConsumidor } from "../mensageria/consumidor-sqs";
import type { ConsumidorNotificacao } from "./consumidor-notificacao";

/** Liga o consumidor da fila quando a aplicação sobe e, no SIGTERM, para de buscar e espera os envios em andamento. */
export class NotificacaoService implements OnApplicationBootstrap, BeforeApplicationShutdown {
	constructor(
		private readonly fila: Pick<ConsumidorSqs, "iniciar" | "parar">,
		private readonly consumidor: ConsumidorNotificacao,
		private readonly filaUrl: string,
		private readonly opcoes: OpcoesConsumidor,
		private readonly aoParar: () => void = () => undefined,
	) {}

	onApplicationBootstrap(): void {
		this.fila.iniciar(this.filaUrl, this.consumidor.tratar, this.opcoes);
	}

	async beforeApplicationShutdown(): Promise<void> {
		await this.fila.parar();
		this.aoParar();
	}
}
