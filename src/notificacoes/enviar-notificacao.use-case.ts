import { Logger } from "@nestjs/common";
import { contarNotificacao } from "../common/metrics/metricas-notificacao";
import type { EnviadorEmail, RegistroNotificacoes, TipoNotificacao } from "./portas";
import { templateVideoFalhou, type CodigoFalha } from "./templates/video-falhou";
import { templateVideoProcessado } from "./templates/video-processado";
import type { Mensagem } from "./templates/mensagem";

type DadosUsuario = { videoId: string; usuarioId: string; email: string; nome: string; nomeArquivo: string };

export type EnvelopeNotificacao =
	| { eventoId: string; tipo: "VideoFalhou"; ocorridoEm: string; payload: DadosUsuario & { codigo: CodigoFalha; motivo: string } }
	| { eventoId: string; tipo: "VideoProcessado"; ocorridoEm: string; payload: DadosUsuario & { quantidadeFrames: number } };

export type ConfiguracaoNotificacao = { notificarSucesso: boolean; webUrl: string };

export type ResultadoNotificacao = "ENVIADO" | "IGNORADO";

/** Outro consumidor está enviando o mesmo evento: a mensagem volta para a fila e é conferida de novo depois. */
export class NotificacaoEmAndamento extends Error {
	constructor(eventoId: string) {
		super(`Notificação do evento ${eventoId} em andamento em outro consumidor`);
		this.name = "NotificacaoEmAndamento";
	}
}

const TAMANHO_MAXIMO_ERRO = 500;
const SEPARADORES = new Set(["<", ">", '"', "'", "(", ")", ",", ";", ":"]);
const separador = (c: string): boolean => SEPARADORES.has(c) || c.trim() === "";

/**
 * Troca por `<email>` cada trecho entre separadores que tenha algo antes e depois de um "@". Percorre o texto uma
 * vez só (uma regex aqui teria custo quadrático) e cobre também `ana@dominio@relay.com`, sem sobrar pedaço.
 */
function ocultarEmails(texto: string): string {
	let saida = "";
	let inicio = 0;
	for (let i = 0; i <= texto.length; i++) {
		if (i < texto.length && !separador(texto[i])) continue;
		const trecho = texto.slice(inicio, i);
		const arroba = trecho.indexOf("@");
		saida += arroba > 0 && arroba < trecho.length - 1 ? "<email>" : trecho;
		if (i < texto.length) saida += texto[i];
		inicio = i + 1;
	}
	return saida;
}

/** Texto do erro sem endereços de e-mail (o servidor SMTP costuma repetir o destinatário na mensagem). */
export const descreverErro = (erro: unknown): string =>
	ocultarEmails((erro as Error)?.message || "falha no envio").slice(0, TAMANHO_MAXIMO_ERRO);

/** Tira as barras do fim da URL sem regex (a `/\/+$/` pode ter custo quadrático numa sequência longa de barras). */
function semBarrasNoFim(url: string): string {
	let fim = url.length;
	while (fim > 0 && url[fim - 1] === "/") fim--;
	return url.slice(0, fim);
}

/**
 * Envia um e-mail por evento. A reserva condicional no registro garante que só um consumidor envia,
 * mesmo com a SQS entregando o mesmo evento duas vezes ao mesmo tempo.
 */
export class EnviarNotificacaoUseCase {
	private readonly logger = new Logger(EnviarNotificacaoUseCase.name);

	constructor(
		private readonly registro: RegistroNotificacoes,
		private readonly enviador: EnviadorEmail,
		private readonly config: ConfiguracaoNotificacao,
	) {}

	async executar(envelope: EnvelopeNotificacao): Promise<ResultadoNotificacao> {
		const { eventoId, tipo } = envelope;
		const { videoId } = envelope.payload;

		if (tipo === "VideoProcessado" && !this.config.notificarSucesso) {
			this.logger.log({ evento: "notificacao.ignorada", motivo: "sucesso_desligado", eventoId, videoId, tipo });
			contarNotificacao(tipo, "ignorado");
			return "IGNORADO";
		}

		const reserva = await this.registro.reservar(eventoId);
		if (reserva === "EM_ANDAMENTO") {
			contarNotificacao(tipo, "em_andamento");
			throw new NotificacaoEmAndamento(eventoId);
		}
		if (reserva === "JA_ENVIADO") {
			// Reentrega depois de um envio que não chegou a gravar o histórico: a gravação é idempotente.
			await this.gravarHistorico(envelope);
			this.logger.log({ evento: "notificacao.ignorada", motivo: "ja_enviada", eventoId, videoId, tipo });
			contarNotificacao(tipo, "ignorado");
			return "IGNORADO";
		}

		const mensagem = this.montar(envelope);
		let messageId: string;
		try {
			({ messageId } = await this.enviador.enviar({ para: envelope.payload.email, ...mensagem }));
		} catch (erro) {
			const descricao = descreverErro(erro);
			await this.registro.marcarFalha(eventoId, descricao);
			this.logger.warn({ evento: "notificacao.falha_envio", eventoId, videoId, tipo, erro: descricao });
			contarNotificacao(tipo, "falha_envio");
			throw erro;
		}

		await this.registro.marcarEnviado(eventoId, messageId);
		await this.gravarHistorico(envelope);
		this.logger.log({ evento: "notificacao.enviada", eventoId, videoId, tipo });
		contarNotificacao(tipo, "enviado");
		return "ENVIADO";
	}

	private montar(envelope: EnvelopeNotificacao): Mensagem {
		const link = `${semBarrasNoFim(this.config.webUrl)}/videos`;
		const { nome, nomeArquivo } = envelope.payload;
		if (envelope.tipo === "VideoFalhou") {
			const { codigo, motivo } = envelope.payload;
			return templateVideoFalhou({ nome, nomeArquivo, codigo, motivo, link });
		}
		return templateVideoProcessado({ nome, nomeArquivo, quantidadeFrames: envelope.payload.quantidadeFrames, link });
	}

	private gravarHistorico(envelope: EnvelopeNotificacao): Promise<void> {
		const tipo: TipoNotificacao = envelope.tipo;
		return this.registro.registrarHistorico(envelope.payload.usuarioId, {
			eventoId: envelope.eventoId,
			tipo,
			videoId: envelope.payload.videoId,
			ocorridoEm: envelope.ocorridoEm,
			status: "ENVIADO",
		});
	}
}
