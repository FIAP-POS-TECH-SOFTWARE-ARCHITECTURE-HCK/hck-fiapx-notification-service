import { createConnection, createServer, type Server, type Socket } from "node:net";

/**
 * Proxy TCP numa porta local fixa. `desligar()` fecha a porta (conexão recusada, como um SMTP fora do ar)
 * e `ligar()` volta a encaminhar para o destino, na mesma porta.
 */
export class ProxyTcp {
	private servidor?: Server;
	private readonly conexoes = new Set<Socket>();
	porta = 0;

	constructor(
		private readonly hostDestino: string,
		private readonly portaDestino: number,
	) {}

	async ligar(): Promise<void> {
		const servidor = createServer((cliente) => {
			const destino = createConnection(this.portaDestino, this.hostDestino);
			for (const socket of [cliente, destino]) {
				this.conexoes.add(socket);
				socket.on("close", () => this.conexoes.delete(socket));
				socket.on("error", () => socket.destroy());
			}
			cliente.pipe(destino).pipe(cliente);
		});
		await new Promise<void>((resolve) => servidor.listen(this.porta, "127.0.0.1", resolve));
		this.porta = (servidor.address() as { port: number }).port;
		this.servidor = servidor;
	}

	async desligar(): Promise<void> {
		for (const socket of this.conexoes) socket.destroy();
		const servidor = this.servidor;
		this.servidor = undefined;
		if (servidor) await new Promise<void>((resolve) => servidor.close(() => resolve()));
	}
}
