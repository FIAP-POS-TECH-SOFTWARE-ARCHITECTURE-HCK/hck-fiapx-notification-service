import { EnviadorSmtp } from "./enviador.smtp";

describe("EnviadorSmtp", () => {
	it("envia com o remetente configurado e devolve o messageId", async () => {
		const sendMail = jest.fn().mockResolvedValue({ messageId: "<id-1@fiapx.local>" });
		const enviador = new EnviadorSmtp({ sendMail, close: jest.fn() }, "nao-responda@fiapx.local");

		const resultado = await enviador.enviar({ para: "ana@exemplo.com", assunto: "Assunto", texto: "texto", html: "<p>html</p>" });

		expect(resultado).toEqual({ messageId: "<id-1@fiapx.local>" });
		expect(sendMail).toHaveBeenCalledWith({
			from: "nao-responda@fiapx.local",
			to: "ana@exemplo.com",
			subject: "Assunto",
			text: "texto",
			html: "<p>html</p>",
		});
	});

	it("repassa o erro do SMTP", async () => {
		const sendMail = jest.fn().mockRejectedValue(new Error("connect ECONNREFUSED"));
		const enviador = new EnviadorSmtp({ sendMail, close: jest.fn() }, "x@fiapx.local");

		await expect(enviador.enviar({ para: "a@b.com", assunto: "s", texto: "t", html: "h" })).rejects.toThrow("ECONNREFUSED");
	});

	it("criar monta o transporte com host e porta e fechar encerra as conexões", () => {
		const enviador = EnviadorSmtp.criar({ host: "localhost", porta: 1025, remetente: "x@fiapx.local" });
		const transporte = (enviador as unknown as { transporte: { options: Record<string, unknown>; close: () => void } }).transporte;
		expect(transporte.options).toMatchObject({ host: "localhost", port: 1025, secure: false, connectionTimeout: 10_000 });
		const fechar = jest.spyOn(transporte, "close");
		enviador.fechar();
		expect(fechar).toHaveBeenCalled();
	});
});
