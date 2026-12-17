import { contarNotificacao, notificacoes } from "./metricas-notificacao";

const valor = async (tipo: string, resultado: string): Promise<number> =>
	(await notificacoes.get()).values.find((v) => v.labels.tipo === tipo && v.labels.resultado === resultado)?.value ?? 0;

describe("contarNotificacao", () => {
	beforeEach(() => notificacoes.reset());

	it("conta por tipo e resultado", async () => {
		contarNotificacao("VideoFalhou", "enviado");
		contarNotificacao("VideoFalhou", "enviado");
		contarNotificacao("VideoProcessado", "ignorado");

		expect(await valor("VideoFalhou", "enviado")).toBe(2);
		expect(await valor("VideoProcessado", "ignorado")).toBe(1);
	});

	it.each([undefined, "QualquerCoisa"])("tipo fora do contrato (%p) vira desconhecido", async (tipo) => {
		contarNotificacao(tipo, "invalido");
		expect(await valor("desconhecido", "invalido")).toBe(1);
	});
});
