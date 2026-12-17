import { GenericContainer, StartedTestContainer, Wait } from "testcontainers";

export const IMAGEM_MAILPIT = "axllent/mailpit:v1.35.1";
const PORTA_SMTP = 1025;
const PORTA_API = 8025;

export type MensagemMailpit = { ID: string; To: { Address: string }[]; Subject: string };

export interface MailpitIniciado {
	container: StartedTestContainer;
	smtp: { host: string; porta: number };
	/** Mensagens recebidas (mais recentes primeiro). */
	mensagens(): Promise<MensagemMailpit[]>;
	/** Mensagens recebidas por um destinatário. */
	mensagensPara(email: string): Promise<MensagemMailpit[]>;
	/** Corpo completo (texto e HTML) de uma mensagem. */
	ler(id: string): Promise<{ Text: string; HTML: string; Subject: string }>;
	limpar(): Promise<void>;
}

/** Sobe um Mailpit descartável (SMTP 1025 e API 8025). */
export async function iniciarMailpit(): Promise<MailpitIniciado> {
	const container = await new GenericContainer(IMAGEM_MAILPIT)
		.withExposedPorts(PORTA_SMTP, PORTA_API)
		.withWaitStrategy(Wait.forHttp("/livez", PORTA_API).forStatusCode(200))
		.withStartupTimeout(60_000)
		.start();
	const api = `http://${container.getHost()}:${container.getMappedPort(PORTA_API)}/api/v1`;

	const mensagens = async (): Promise<MensagemMailpit[]> => {
		const resposta = await fetch(`${api}/messages?limit=500`);
		return ((await resposta.json()) as { messages: MensagemMailpit[] }).messages;
	};

	return {
		container,
		smtp: { host: container.getHost(), porta: container.getMappedPort(PORTA_SMTP) },
		mensagens,
		mensagensPara: async (email) => (await mensagens()).filter((m) => m.To.some((para) => para.Address === email)),
		ler: async (id) => (await fetch(`${api}/message/${id}`)).json() as Promise<{ Text: string; HTML: string; Subject: string }>,
		limpar: async () => {
			await fetch(`${api}/messages`, { method: "DELETE" });
		},
	};
}
