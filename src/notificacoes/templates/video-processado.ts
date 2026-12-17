import { montarMensagem, type Mensagem } from "./mensagem";

export type DadosVideoProcessado = { nome: string; nomeArquivo: string; quantidadeFrames: number; link: string };

export function templateVideoProcessado({ nome, nomeArquivo, quantidadeFrames, link }: DadosVideoProcessado): Mensagem {
	const frames = quantidadeFrames === 1 ? "1 frame" : `${quantidadeFrames} frames`;
	const paragrafos = [
		`O processamento do vídeo "${nomeArquivo}" terminou: extraímos ${frames}.`,
		"O arquivo .zip com as imagens já está disponível para download.",
	];
	return montarMensagem(`Seus frames de "${nomeArquivo}" estão prontos`, nome, paragrafos, link);
}
