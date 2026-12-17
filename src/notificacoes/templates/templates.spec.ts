import { escaparHtml } from "./escapar";
import { FORMATOS_ACEITOS, templateVideoFalhou, type CodigoFalha } from "./video-falhou";
import { templateVideoProcessado } from "./video-processado";

const LINK = "http://fiapx.local/videos";

const falha = (codigo: CodigoFalha, extra: Partial<Parameters<typeof templateVideoFalhou>[0]> = {}) =>
	templateVideoFalhou({
		nome: "Maria Souza",
		nomeArquivo: "férias.mp4",
		codigo,
		motivo: "O arquivo enviado não contém um stream de vídeo reconhecível.",
		link: LINK,
		...extra,
	});

describe("escaparHtml", () => {
	it("escapa os caracteres especiais do HTML", () => {
		expect(escaparHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
	});
});

describe("templateVideoFalhou", () => {
	it("tem o assunto exato", () => {
		expect(falha("FORMATO_INVALIDO").assunto).toBe('Não conseguimos processar o vídeo "férias.mp4"');
	});

	it("escapa nome de arquivo, nome e motivo no HTML e mantém o texto literal", () => {
		const mensagem = falha("ERRO_FFMPEG", {
			nomeArquivo: "<script>alert(1)</script>.mp4",
			nome: "<b>Ana</b>",
			motivo: 'falhou em "<img src=x onerror=alert(1)>"',
		});

		expect(mensagem.html).not.toContain("<script>");
		expect(mensagem.html).not.toContain("<img");
		expect(mensagem.html).not.toContain("<b>Ana</b>");
		expect(mensagem.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;.mp4");
		expect(mensagem.html).toContain("&lt;b&gt;Ana&lt;/b&gt;");
		expect(mensagem.texto).toContain('"<script>alert(1)</script>.mp4"');
		expect(mensagem.assunto).toBe('Não conseguimos processar o vídeo "<script>alert(1)</script>.mp4"');
	});

	it("traz o link no texto e no HTML", () => {
		const mensagem = falha("FORMATO_INVALIDO");
		expect(mensagem.texto).toContain(LINK);
		expect(mensagem.html).toContain(`<a href="${LINK}">${LINK}</a>`);
	});

	it.each<CodigoFalha>(["FORMATO_INVALIDO", "SEM_FRAMES"])("%s: explica o motivo e sugere os formatos aceitos", (codigo) => {
		const mensagem = falha(codigo);
		expect(mensagem.texto).toContain("Motivo: O arquivo enviado não contém um stream de vídeo reconhecível.");
		expect(mensagem.texto).toContain(`formatos aceitos: ${FORMATOS_ACEITOS.join(", ")}`);
		expect(mensagem.html).toContain("formatos aceitos");
	});

	it.each<CodigoFalha>(["ERRO_FFMPEG", "VIDEO_MUITO_LONGO"])("%s: explica o motivo sem sugerir formato", (codigo) => {
		const mensagem = falha(codigo, { motivo: "O vídeo tem 2000 s; o máximo aceito é 1800 s." });
		expect(mensagem.texto).toContain("Motivo: O vídeo tem 2000 s; o máximo aceito é 1800 s.");
		expect(mensagem.texto).not.toContain("formatos aceitos");
	});

	it("ESGOTOU_TENTATIVAS: diz que foi problema do sistema e que dá para tentar de novo", () => {
		const mensagem = falha("ESGOTOU_TENTATIVAS", { motivo: "detalhe interno" });
		expect(mensagem.texto).toContain("problema no nosso sistema");
		expect(mensagem.texto).toContain("enviá-lo de novo");
		expect(mensagem.texto).not.toContain("detalhe interno");
		expect(mensagem.texto).not.toContain("formatos aceitos");
	});

	it("cumprimenta pelo nome", () => {
		expect(falha("SEM_FRAMES").texto.startsWith("Olá, Maria Souza!")).toBe(true);
	});
});

describe("templateVideoProcessado", () => {
	const sucesso = (quantidadeFrames: number) =>
		templateVideoProcessado({ nome: "Maria", nomeArquivo: "aula <1>.mp4", quantidadeFrames, link: LINK });

	it("tem o assunto exato e o link nos dois formatos", () => {
		const mensagem = sucesso(62);
		expect(mensagem.assunto).toBe('Seus frames de "aula <1>.mp4" estão prontos');
		expect(mensagem.texto).toContain("62 frames");
		expect(mensagem.texto).toContain(LINK);
		expect(mensagem.html).toContain(`href="${LINK}"`);
		expect(mensagem.html).toContain("aula &lt;1&gt;.mp4");
		expect(mensagem.html).not.toContain("aula <1>");
	});

	it("usa o singular com 1 frame", () => {
		expect(sucesso(1).texto).toContain("extraímos 1 frame.");
	});
});
