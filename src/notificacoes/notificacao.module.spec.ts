import { criarNotificacaoService } from "./notificacao.module";
import { NotificacaoService } from "./notificacao.service";

const ENV = {
	SQS_NOTIFICACAO_URL: "http://localhost:4566/000000000000/hck-fiapx-notificacao-local",
	DYNAMODB_TABELA_NOTIFICACOES: "hck-fiapx-notificacoes-local",
	WEB_URL: "http://localhost:3000",
};

describe("criarNotificacaoService", () => {
	it("monta o serviço com a configuração do ambiente", () => {
		expect(criarNotificacaoService({ ...ENV, SMTP_PORT: "2525", NOTIFICAR_SUCESSO: "true" })).toBeInstanceOf(NotificacaoService);
	});

	it.each(["SQS_NOTIFICACAO_URL", "DYNAMODB_TABELA_NOTIFICACOES", "WEB_URL"])("falha cedo sem %s", (nome) => {
		expect(() => criarNotificacaoService({ ...ENV, [nome]: undefined })).toThrow(`${nome} não definido`);
	});
});

describe("NotificacaoService", () => {
	it("inicia a fila com o handler e as opções, e no desligamento para e chama o encerramento", async () => {
		const fila = { iniciar: jest.fn(), parar: jest.fn().mockResolvedValue(undefined) };
		const tratar = jest.fn();
		const aoParar = jest.fn();
		const opcoes = { concorrencia: 5, visibilidadeSegundos: 60 };
		const servico = new NotificacaoService(fila, { tratar } as never, "url-fila", opcoes, aoParar);

		servico.onApplicationBootstrap();
		expect(fila.iniciar).toHaveBeenCalledWith("url-fila", tratar, opcoes);

		await servico.beforeApplicationShutdown();
		expect(fila.parar).toHaveBeenCalled();
		expect(aoParar).toHaveBeenCalled();
	});

	it("encerramento padrão não faz nada além de parar a fila", async () => {
		const fila = { iniciar: jest.fn(), parar: jest.fn().mockResolvedValue(undefined) };
		const servico = new NotificacaoService(fila, { tratar: jest.fn() } as never, "url", { concorrencia: 1, visibilidadeSegundos: 1 });
		await expect(servico.beforeApplicationShutdown()).resolves.toBeUndefined();
	});
});
