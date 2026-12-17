import { createTransport, type Transporter } from "nodemailer";
import type { Email, EnviadorEmail } from "../portas";

export type ConfiguracaoSmtp = { host: string; porta: number; remetente: string };

/** Envio por SMTP (Mailpit no cluster e no ambiente local). Timeouts curtos para a falha voltar logo para a fila. */
export class EnviadorSmtp implements EnviadorEmail {
	constructor(
		private readonly transporte: Pick<Transporter, "sendMail" | "close">,
		private readonly remetente: string,
	) {}

	static criar({ host, porta, remetente }: ConfiguracaoSmtp): EnviadorSmtp {
		const transporte = createTransport({
			host,
			port: porta,
			secure: false,
			connectionTimeout: 10_000,
			greetingTimeout: 10_000,
			socketTimeout: 20_000,
		});
		return new EnviadorSmtp(transporte, remetente);
	}

	async enviar({ para, assunto, texto, html }: Email): Promise<{ messageId: string }> {
		const info = await this.transporte.sendMail({ from: this.remetente, to: para, subject: assunto, text: texto, html });
		return { messageId: String(info.messageId) };
	}

	fechar(): void {
		this.transporte.close();
	}
}
