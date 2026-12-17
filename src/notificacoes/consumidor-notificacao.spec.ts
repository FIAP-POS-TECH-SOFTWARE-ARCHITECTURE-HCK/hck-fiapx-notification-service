import { readFileSync } from "node:fs";
import { join } from "node:path";
import { notificacoes } from "../common/metrics/metricas-notificacao";
import { ConsumidorNotificacao } from "./consumidor-notificacao";
import type { EnviarNotificacaoUseCase } from "./enviar-notificacao.use-case";

const exemplo = (nome: string): Record<string, unknown> =>
	JSON.parse(readFileSync(join(__dirname, "..", "..", "contratos", "exemplos", `${nome}.json`), "utf8")) as Record<string, unknown>;

const montar = () => {
	const executar = jest.fn().mockResolvedValue("ENVIADO");
	const consumidor = new ConsumidorNotificacao({ executar } as unknown as EnviarNotificacaoUseCase);
	return { executar, consumidor };
};

describe("ConsumidorNotificacao", () => {
	it.each(["VideoFalhou", "VideoFalhou.esgotou-tentativas", "VideoProcessado"])("%s válido vai para o caso de uso", async (nome) => {
		const { executar, consumidor } = montar();
		const evento = exemplo(nome);

		await consumidor.tratar(evento);

		expect(executar).toHaveBeenCalledWith(evento);
	});

	it("evento sem e-mail é descartado sem lançar (reentregar não resolve)", async () => {
		const { executar, consumidor } = montar();
		const evento = exemplo("VideoFalhou");
		delete (evento.payload as Record<string, unknown>).email;

		await expect(consumidor.tratar(evento)).resolves.toBeUndefined();
		expect(executar).not.toHaveBeenCalled();
	});

	it.each([null, "texto", { qualquer: 1 }])("corpo fora do contrato (%p) é descartado", async (corpo) => {
		const { executar, consumidor } = montar();
		await expect(consumidor.tratar(corpo)).resolves.toBeUndefined();
		expect(executar).not.toHaveBeenCalled();
	});

	it("tipo válido que não gera aviso é ignorado", async () => {
		const { executar, consumidor } = montar();
		await consumidor.tratar(exemplo("ProcessamentoIniciado"));
		expect(executar).not.toHaveBeenCalled();
	});

	it("erro no caso de uso é repassado para a mensagem voltar à fila", async () => {
		const { executar, consumidor } = montar();
		executar.mockRejectedValue(new Error("SMTP fora do ar"));
		await expect(consumidor.tratar(exemplo("VideoFalhou"))).rejects.toThrow("SMTP fora do ar");
	});
});

describe("ConsumidorNotificacao: métricas", () => {
	it("conta o evento inválido pelo tipo informado", async () => {
		notificacoes.reset();
		const { consumidor } = montar();
		const evento = exemplo("VideoFalhou");
		delete (evento.payload as Record<string, unknown>).email;

		await consumidor.tratar(evento);

		const valores = (await notificacoes.get()).values;
		expect(valores).toEqual([expect.objectContaining({ labels: { tipo: "VideoFalhou", resultado: "invalido" }, value: 1 })]);
	});
});
