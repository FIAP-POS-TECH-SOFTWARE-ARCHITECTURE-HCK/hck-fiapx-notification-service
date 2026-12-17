import { montarMensagem, type Mensagem } from "./mensagem";

export type CodigoFalha = "FORMATO_INVALIDO" | "SEM_FRAMES" | "ERRO_FFMPEG" | "VIDEO_MUITO_LONGO" | "ESGOTOU_TENTATIVAS";

export type DadosVideoFalhou = { nome: string; nomeArquivo: string; codigo: CodigoFalha; motivo: string; link: string };

/** Formatos aceitos no envio (os mesmos validados pela API de vídeos). */
export const FORMATOS_ACEITOS = ["mp4", "avi", "mov", "mkv", "wmv", "flv", "webm"];

const CODIGOS_COM_SUGESTAO_DE_FORMATO = new Set<CodigoFalha>(["FORMATO_INVALIDO", "SEM_FRAMES"]);

export function templateVideoFalhou({ nome, nomeArquivo, codigo, motivo, link }: DadosVideoFalhou): Mensagem {
	const paragrafos = [`Não conseguimos processar o vídeo "${nomeArquivo}".`];
	if (codigo === "ESGOTOU_TENTATIVAS") {
		paragrafos.push(
			"Tivemos um problema no nosso sistema e o processamento não foi concluído. Não foi nada no seu arquivo: você pode enviá-lo de novo.",
		);
	} else {
		paragrafos.push(`Motivo: ${motivo}`);
	}
	if (CODIGOS_COM_SUGESTAO_DE_FORMATO.has(codigo)) {
		paragrafos.push(`Confira o arquivo e envie de novo num dos formatos aceitos: ${FORMATOS_ACEITOS.join(", ")}.`);
	}
	return montarMensagem(`Não conseguimos processar o vídeo "${nomeArquivo}"`, nome, paragrafos, link);
}
