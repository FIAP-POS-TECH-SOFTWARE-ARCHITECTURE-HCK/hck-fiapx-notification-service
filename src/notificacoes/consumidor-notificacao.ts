import { Logger } from "@nestjs/common";
import { contarNotificacao } from "../common/metrics/metricas-notificacao";
import { validarEnvelope } from "../contratos/contratos";
import type { EnviarNotificacaoUseCase, EnvelopeNotificacao } from "./enviar-notificacao.use-case";

const TIPOS_NOTIFICADOS = new Set(["VideoFalhou", "VideoProcessado"]);

const campo = (corpo: unknown, nome: string): string | undefined => {
	const valor = (corpo as Record<string, unknown> | null)?.[nome];
	return typeof valor === "string" ? valor : undefined;
};

/**
 * Handler das mensagens da fila de notificação. Evento fora do contrato é logado e descartado
 * (reentregar não resolve). Erro no envio é repassado para a mensagem voltar à fila.
 */
export class ConsumidorNotificacao {
	private readonly logger = new Logger(ConsumidorNotificacao.name);

	constructor(private readonly caso: EnviarNotificacaoUseCase) {}

	readonly tratar = async (corpo: unknown): Promise<void> => {
		const { valido, erros } = validarEnvelope(corpo);
		if (!valido) {
			this.logger.warn({
				evento: "notificacao.evento_invalido",
				eventoId: campo(corpo, "eventoId"),
				tipo: campo(corpo, "tipo"),
				erros,
			});
			contarNotificacao(campo(corpo, "tipo"), "invalido");
			return;
		}
		const envelope = corpo as EnvelopeNotificacao;
		if (!TIPOS_NOTIFICADOS.has(envelope.tipo)) {
			this.logger.log({ evento: "notificacao.tipo_ignorado", eventoId: envelope.eventoId, tipo: envelope.tipo });
			return;
		}
		await this.caso.executar(envelope);
	};
}
