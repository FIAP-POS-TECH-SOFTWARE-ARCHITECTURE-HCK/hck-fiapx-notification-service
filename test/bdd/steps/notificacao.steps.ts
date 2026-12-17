import { defineFeature, loadFeature } from "jest-cucumber";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ConsumidorNotificacao } from "../../../src/notificacoes/consumidor-notificacao";
import { EnviarNotificacaoUseCase } from "../../../src/notificacoes/enviar-notificacao.use-case";
import type { Email, EnviadorEmail, ItemHistorico, RegistroNotificacoes, ResultadoReserva } from "../../../src/notificacoes/portas";

const funcionalidade = loadFeature(join(__dirname, "..", "features", "notificacao.feature"));

type Envelope = { eventoId: string; tipo: string; payload: Record<string, unknown> };

const exemplo = (nome: string): Envelope =>
	JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "contratos", "exemplos", `${nome}.json`), "utf8")) as Envelope;

/** Registro em memória com a mesma regra do DynamoDB: só um envio por evento. */
class RegistroEmMemoria implements RegistroNotificacoes {
	readonly status = new Map<string, string>();
	readonly historico = new Map<string, ItemHistorico[]>();

	async reservar(eventoId: string): Promise<ResultadoReserva> {
		const atual = this.status.get(eventoId);
		if (atual === "ENVIADO") return "JA_ENVIADO";
		if (atual === "ENVIANDO") return "EM_ANDAMENTO";
		this.status.set(eventoId, "ENVIANDO");
		return "RESERVADO";
	}
	async marcarEnviado(eventoId: string): Promise<void> {
		this.status.set(eventoId, "ENVIADO");
	}
	async marcarFalha(eventoId: string): Promise<void> {
		this.status.set(eventoId, "FALHA_ENVIO");
	}
	async registrarHistorico(usuarioId: string, item: ItemHistorico): Promise<void> {
		const itens = (this.historico.get(usuarioId) ?? []).filter((i) => i.eventoId !== item.eventoId);
		this.historico.set(usuarioId, [...itens, item]);
	}
}

class CaixaDeEntrada implements EnviadorEmail {
	readonly emails: Email[] = [];
	async enviar(email: Email): Promise<{ messageId: string }> {
		this.emails.push(email);
		return { messageId: randomUUID() };
	}
}

class Mundo {
	registro = new RegistroEmMemoria();
	caixa = new CaixaDeEntrada();
	notificarSucesso = false;
	ultimoEvento?: Envelope;

	async receber(envelope: Envelope): Promise<void> {
		this.ultimoEvento = envelope;
		const caso = new EnviarNotificacaoUseCase(this.registro, this.caixa, {
			notificarSucesso: this.notificarSucesso,
			webUrl: "http://localhost:3000",
		});
		await new ConsumidorNotificacao(caso).tratar(envelope);
	}
}

defineFeature(funcionalidade, (cenario) => {
	let mundo: Mundo;

	beforeEach(() => {
		mundo = new Mundo();
	});

	const avisoDeSucessoDesligado = (given: (texto: string, passo: () => void) => void) =>
		given("que o aviso de sucesso está desligado", () => {
			mundo.notificarSucesso = false;
		});

	const chegaFalha = (passo: (texto: RegExp, fn: (nome: string, codigo: string) => Promise<void>) => void) =>
		passo(/^chega o evento de falha do vídeo "(.*)" com o código "(.*)"$/, async (nomeArquivo, codigo) => {
			const envelope = exemplo("VideoFalhou");
			envelope.eventoId = randomUUID();
			Object.assign(envelope.payload, { nomeArquivo, codigo });
			await mundo.receber(envelope);
		});

	const recebeUmEmail = (passo: (texto: RegExp, fn: (assunto: string) => void) => void) =>
		passo(/^o usuário recebe 1 e-mail com o assunto "(.*)"$/, (assunto) => {
			expect(mundo.caixa.emails).toHaveLength(1);
			expect(mundo.caixa.emails[0].para).toBe("maria@exemplo.com");
			expect(mundo.caixa.emails[0].assunto).toBe(assunto.replace(/\\"/g, '"'));
		});

	cenario("Usuário é avisado quando o vídeo falha", ({ given, when, then, and }) => {
		avisoDeSucessoDesligado(given);
		chegaFalha(when);
		recebeUmEmail(then);

		and("o e-mail sugere enviar o vídeo de novo num dos formatos aceitos", () => {
			expect(mundo.caixa.emails[0].texto).toContain("formatos aceitos: mp4");
		});

		and("o histórico do usuário registra o aviso sem o endereço de e-mail", () => {
			const usuarioId = mundo.ultimoEvento!.payload.usuarioId as string;
			const historico = mundo.registro.historico.get(usuarioId) ?? [];
			expect(historico).toHaveLength(1);
			expect(historico[0]).toMatchObject({ tipo: "VideoFalhou", status: "ENVIADO" });
			expect(JSON.stringify(historico)).not.toContain("maria@exemplo.com");
		});
	});

	cenario("Aviso não se repete", ({ given, when, and, then }) => {
		avisoDeSucessoDesligado(given);
		chegaFalha(when);

		and("o mesmo evento chega de novo", async () => {
			await mundo.receber(mundo.ultimoEvento!);
		});

		recebeUmEmail(then);
	});

	cenario("Sucesso só avisa quando ligado", ({ given, when, then, but }) => {
		avisoDeSucessoDesligado(given);

		when(/^chega o evento de sucesso do vídeo "(.*)" com (\d+) frames$/, async (nomeArquivo: string, frames: string) => {
			const envelope = exemplo("VideoProcessado");
			envelope.eventoId = randomUUID();
			Object.assign(envelope.payload, { nomeArquivo, quantidadeFrames: Number(frames) });
			await mundo.receber(envelope);
		});

		then("o usuário não recebe e-mail", () => {
			expect(mundo.caixa.emails).toHaveLength(0);
		});

		but("quando o aviso de sucesso é ligado e o evento chega de novo", async () => {
			mundo.notificarSucesso = true;
			await mundo.receber(mundo.ultimoEvento!);
		});

		recebeUmEmail(then);
	});
});
