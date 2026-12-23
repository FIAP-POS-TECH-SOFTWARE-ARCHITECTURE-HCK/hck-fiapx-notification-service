import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	descreverErro,
	EnviarNotificacaoUseCase,
	NotificacaoEmAndamento,
	type EnvelopeNotificacao,
} from "./enviar-notificacao.use-case";
import { notificacoes } from "../common/metrics/metricas-notificacao";
import type { Email, EnviadorEmail, ItemHistorico, RegistroNotificacoes, ResultadoReserva } from "./portas";

const exemplo = (nome: string): EnvelopeNotificacao =>
	JSON.parse(readFileSync(join(__dirname, "..", "..", "contratos", "exemplos", `${nome}.json`), "utf8")) as EnvelopeNotificacao;

class RegistroFalso implements RegistroNotificacoes {
	reserva: ResultadoReserva = "RESERVADO";
	chamadas: string[] = [];
	historico: { usuarioId: string; item: ItemHistorico }[] = [];
	falhas: { eventoId: string; erro: string }[] = [];
	enviados: { eventoId: string; messageId: string }[] = [];

	async reservar(eventoId: string): Promise<ResultadoReserva> {
		this.chamadas.push(`reservar:${eventoId}`);
		return this.reserva;
	}
	async marcarEnviado(eventoId: string, messageId: string): Promise<void> {
		this.chamadas.push("marcarEnviado");
		this.enviados.push({ eventoId, messageId });
	}
	async marcarFalha(eventoId: string, erro: string): Promise<void> {
		this.chamadas.push("marcarFalha");
		this.falhas.push({ eventoId, erro });
	}
	async registrarHistorico(usuarioId: string, item: ItemHistorico): Promise<void> {
		this.chamadas.push("registrarHistorico");
		this.historico.push({ usuarioId, item });
	}
}

class EnviadorFalso implements EnviadorEmail {
	enviados: Email[] = [];
	erro?: Error;
	async enviar(email: Email): Promise<{ messageId: string }> {
		if (this.erro) throw this.erro;
		this.enviados.push(email);
		return { messageId: `<msg-${this.enviados.length}@fiapx.local>` };
	}
}

const montar = (config: Partial<{ notificarSucesso: boolean; webUrl: string }> = {}) => {
	const registro = new RegistroFalso();
	const enviador = new EnviadorFalso();
	const caso = new EnviarNotificacaoUseCase(registro, enviador, {
		notificarSucesso: false,
		webUrl: "http://fiapx.local",
		...config,
	});
	return { registro, enviador, caso };
};

describe("EnviarNotificacaoUseCase", () => {
	it("VideoFalhou: reserva, envia, marca enviado e grava histórico sem e-mail nem nome", async () => {
		const { registro, enviador, caso } = montar();
		const envelope = exemplo("VideoFalhou");

		await expect(caso.executar(envelope)).resolves.toBe("ENVIADO");

		expect(registro.chamadas).toEqual([`reservar:${envelope.eventoId}`, "marcarEnviado", "registrarHistorico"]);
		expect(enviador.enviados).toHaveLength(1);
		expect(enviador.enviados[0].para).toBe("maria@exemplo.com");
		expect(enviador.enviados[0].assunto).toBe('Não conseguimos processar o vídeo "férias na praia.mp4"');
		expect(enviador.enviados[0].texto).toContain("http://fiapx.local/videos");
		expect(registro.enviados).toEqual([{ eventoId: envelope.eventoId, messageId: "<msg-1@fiapx.local>" }]);
		expect(registro.historico).toEqual([
			{
				usuarioId: envelope.payload.usuarioId,
				item: {
					eventoId: envelope.eventoId,
					tipo: "VideoFalhou",
					videoId: envelope.payload.videoId,
					ocorridoEm: envelope.ocorridoEm,
					status: "ENVIADO",
				},
			},
		]);
		const historico = JSON.stringify(registro.historico);
		expect(historico).not.toContain("maria@exemplo.com");
		expect(historico).not.toContain("Maria Souza");
	});

	it("JA_ENVIADO: não envia de novo, só regrava o histórico (idempotente)", async () => {
		const { registro, enviador, caso } = montar();
		registro.reserva = "JA_ENVIADO";

		await expect(caso.executar(exemplo("VideoFalhou"))).resolves.toBe("IGNORADO");

		expect(enviador.enviados).toHaveLength(0);
		expect(registro.enviados).toHaveLength(0);
		expect(registro.historico).toHaveLength(1);
	});

	it("EM_ANDAMENTO: lança para a mensagem voltar à fila, sem enviar", async () => {
		const { registro, enviador, caso } = montar();
		registro.reserva = "EM_ANDAMENTO";

		await expect(caso.executar(exemplo("VideoFalhou"))).rejects.toBeInstanceOf(NotificacaoEmAndamento);
		expect(enviador.enviados).toHaveLength(0);
		expect(registro.historico).toHaveLength(0);
	});

	it("falha no envio: marca a falha sem o endereço de e-mail e repassa o erro", async () => {
		const { registro, enviador, caso } = montar();
		const erro = new Error("550 maria@exemplo.com: Recipient address rejected");
		enviador.erro = erro;
		const envelope = exemplo("VideoFalhou");

		await expect(caso.executar(envelope)).rejects.toBe(erro);

		expect(registro.falhas).toEqual([{ eventoId: envelope.eventoId, erro: "550 <email>: Recipient address rejected" }]);
		expect(registro.enviados).toHaveLength(0);
		expect(registro.historico).toHaveLength(0);
	});

	it("VideoProcessado com o aviso de sucesso desligado: IGNORADO sem reservar", async () => {
		const { registro, enviador, caso } = montar({ notificarSucesso: false });

		await expect(caso.executar(exemplo("VideoProcessado"))).resolves.toBe("IGNORADO");

		expect(registro.chamadas).toHaveLength(0);
		expect(enviador.enviados).toHaveLength(0);
	});

	it("VideoProcessado com o aviso de sucesso ligado: envia o e-mail de frames prontos", async () => {
		const { registro, enviador, caso } = montar({ notificarSucesso: true, webUrl: "https://fiapx.exemplo.com///" });

		await expect(caso.executar(exemplo("VideoProcessado"))).resolves.toBe("ENVIADO");

		expect(enviador.enviados[0].assunto).toBe('Seus frames de "férias na praia.mp4" estão prontos');
		expect(enviador.enviados[0].texto).toContain("62 frames");
		expect(enviador.enviados[0].texto).toContain("https://fiapx.exemplo.com/videos");
		expect(registro.historico[0].item.tipo).toBe("VideoProcessado");
	});
});

describe("descreverErro", () => {
	it("troca endereços de e-mail e limita o tamanho", () => {
		expect(descreverErro(new Error("RCPT TO:<ana.silva+x@dominio.com.br> recusado"))).toBe("RCPT TO:<<email>> recusado");
		expect(descreverErro(new Error("x".repeat(600)))).toHaveLength(500);
	});

	it("troca vários endereços, separados por vírgula, ponto e vírgula, aspas ou espaço", () => {
		expect(descreverErro(new Error('para ana@a.com, bia@b.com; "caio@c.com" e (duda@d.com)'))).toBe(
			'para <email>, <email>; "<email>" e (<email>)',
		);
	});

	it("não deixa pedaço de endereço quando há mais de um @ seguido", () => {
		expect(descreverErro(new Error("destino ana@dominio@relay.com inválido"))).toBe("destino <email> inválido");
	});

	it("mantém o texto sem @ e o @ solto", () => {
		expect(descreverErro(new Error("conexão recusada @ porta 1025"))).toBe("conexão recusada @ porta 1025");
	});

	it("usa um texto padrão quando o erro não tem mensagem", () => {
		expect(descreverErro(new Error(""))).toBe("falha no envio");
		expect(descreverErro(undefined)).toBe("falha no envio");
	});
});

describe("métricas", () => {
	const valor = async (tipo: string, resultado: string): Promise<number> =>
		(await notificacoes.get()).values.find((v) => v.labels.tipo === tipo && v.labels.resultado === resultado)?.value ?? 0;

	beforeEach(() => notificacoes.reset());

	it("conta enviado, ignorado, em andamento e falha de envio", async () => {
		const enviado = montar();
		await enviado.caso.executar(exemplo("VideoFalhou"));

		const jaEnviado = montar();
		jaEnviado.registro.reserva = "JA_ENVIADO";
		await jaEnviado.caso.executar(exemplo("VideoFalhou"));

		const desligado = montar();
		await desligado.caso.executar(exemplo("VideoProcessado"));

		const andamento = montar();
		andamento.registro.reserva = "EM_ANDAMENTO";
		await andamento.caso.executar(exemplo("VideoFalhou")).catch(() => undefined);

		const falha = montar();
		falha.enviador.erro = new Error("ECONNREFUSED");
		await falha.caso.executar(exemplo("VideoFalhou")).catch(() => undefined);

		expect(await valor("VideoFalhou", "enviado")).toBe(1);
		expect(await valor("VideoFalhou", "ignorado")).toBe(1);
		expect(await valor("VideoProcessado", "ignorado")).toBe(1);
		expect(await valor("VideoFalhou", "em_andamento")).toBe(1);
		expect(await valor("VideoFalhou", "falha_envio")).toBe(1);
	});
});
