import { Counter } from "prom-client";
import { registroMetricas } from "./metricas";

export type ResultadoMetrica = "enviado" | "ignorado" | "falha_envio" | "em_andamento" | "invalido";

export const notificacoes = new Counter({
	name: "fiapx_notificacoes_total",
	help: "Eventos tratados pelo serviço de notificação, por tipo e resultado",
	labelNames: ["tipo", "resultado"] as const,
	registers: [registroMetricas],
});

/** Conta um evento tratado. Tipo fora do contrato vira "desconhecido" para não abrir label arbitrária. */
export function contarNotificacao(tipo: string | undefined, resultado: ResultadoMetrica): void {
	const tipoMetrica = tipo === "VideoFalhou" || tipo === "VideoProcessado" ? tipo : "desconhecido";
	notificacoes.inc({ tipo: tipoMetrica, resultado });
}
