import { escaparHtml } from "./escapar";

export type Mensagem = { assunto: string; texto: string; html: string };

/**
 * Monta texto e HTML a partir dos mesmos parágrafos. Tudo que entra aqui é texto puro:
 * o HTML é sempre escapado, então nome de arquivo ou motivo vindos do evento não viram marcação.
 */
export function montarMensagem(assunto: string, nome: string, paragrafos: string[], link: string): Mensagem {
	const saudacao = `Olá, ${nome}!`;
	const chamada = "Acompanhe seus vídeos em:";
	const despedida = "Equipe FIAP X";

	const texto = [saudacao, ...paragrafos, `${chamada} ${link}`, despedida].join("\n\n") + "\n";

	const blocos = [saudacao, ...paragrafos].map((paragrafo) => `<p>${escaparHtml(paragrafo)}</p>`);
	const linkHtml = escaparHtml(link);
	const html = [
		"<!DOCTYPE html>",
		`<html lang="pt-BR"><head><meta charset="utf-8"><title>${escaparHtml(assunto)}</title></head>`,
		'<body style="font-family: Arial, sans-serif; color: #222;">',
		...blocos,
		`<p>${escaparHtml(chamada)} <a href="${linkHtml}">${linkHtml}</a></p>`,
		`<p>${escaparHtml(despedida)}</p>`,
		"</body></html>",
	].join("\n");

	return { assunto, texto, html };
}
