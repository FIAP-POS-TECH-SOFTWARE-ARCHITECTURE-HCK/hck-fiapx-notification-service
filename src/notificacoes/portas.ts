export type Email = { para: string; assunto: string; texto: string; html: string };

export interface EnviadorEmail {
	enviar(email: Email): Promise<{ messageId: string }>;
}

/**
 * `RESERVADO`: este consumidor pode enviar. `JA_ENVIADO`: o e-mail já saiu.
 * `EM_ANDAMENTO`: outro consumidor está enviando o mesmo evento agora.
 */
export type ResultadoReserva = "RESERVADO" | "JA_ENVIADO" | "EM_ANDAMENTO";

export type TipoNotificacao = "VideoFalhou" | "VideoProcessado";

/** Histórico por usuário. Não guarda e-mail nem nome. */
export type ItemHistorico = {
	eventoId: string;
	tipo: TipoNotificacao;
	videoId: string;
	ocorridoEm: string;
	status: "ENVIADO";
};

export interface RegistroNotificacoes {
	reservar(eventoId: string): Promise<ResultadoReserva>;
	marcarEnviado(eventoId: string, messageId: string): Promise<void>;
	marcarFalha(eventoId: string, erro: string): Promise<void>;
	registrarHistorico(usuarioId: string, item: ItemHistorico): Promise<void>;
}
