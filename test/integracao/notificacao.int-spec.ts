import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { GetQueueAttributesCommand, SQSClient } from "@aws-sdk/client-sqs";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { StartedTestContainer } from "testcontainers";
import { criarClienteAws } from "../../src/common/aws/criar-cliente-aws";
import { EnviarNotificacaoUseCase, NotificacaoEmAndamento } from "../../src/notificacoes/enviar-notificacao.use-case";
import { EnviadorSmtp } from "../../src/notificacoes/infrastructure/enviador.smtp";
import { RegistroNotificacoesDynamo } from "../../src/notificacoes/infrastructure/registro.dynamodb";
import { criarNotificacaoService } from "../../src/notificacoes/notificacao.module";
import type { NotificacaoService } from "../../src/notificacoes/notificacao.service";
import { criarRecursosAws, type RecursosAws } from "../helpers/aws-recursos";
import { iniciarMailpit, type MailpitIniciado } from "../helpers/mailpit";
import { configurarAmbienteAws, iniciarMiniStack } from "../helpers/ministack";
import { ProxyTcp } from "../helpers/proxy-tcp";

type Envelope = {
	eventoId: string;
	tipo: string;
	ocorridoEm: string;
	correlacaoId: string;
	payload: Record<string, unknown> & { usuarioId: string; email?: string };
};

const exemplo = (nome: string): Envelope =>
	JSON.parse(readFileSync(join(__dirname, "..", "..", "contratos", "exemplos", `${nome}.json`), "utf8")) as Envelope;

/** Envelope de VideoFalhou com ids e e-mail únicos, para cada teste contar só os seus e-mails. */
const novoVideoFalhou = (): Envelope => {
	const envelope = exemplo("VideoFalhou");
	envelope.eventoId = randomUUID();
	envelope.payload.usuarioId = randomUUID();
	envelope.payload.email = `usuario-${envelope.eventoId.slice(0, 8)}@exemplo.com`;
	return envelope;
};

const ASSUNTO = 'Não conseguimos processar o vídeo "férias na praia.mp4"';

const esperarAte = async <T>(obter: () => Promise<T>, condicao: (valor: T) => boolean, limiteMs = 10_000): Promise<T> => {
	const fim = Date.now() + limiteMs;
	let valor = await obter();
	while (!condicao(valor)) {
		if (Date.now() > fim) throw new Error(`condição não atingida em ${limiteMs} ms: ${JSON.stringify(valor)}`);
		await new Promise((r) => setTimeout(r, 250));
		valor = await obter();
	}
	return valor;
};

describe("Notificação por e-mail (MiniStack + Mailpit)", () => {
	let ministack: StartedTestContainer;
	let mailpit: MailpitIniciado;
	let proxy: ProxyTcp;
	let recursos: RecursosAws;
	let servico: NotificacaoService;
	let sns: SNSClient;
	let sqs: SQSClient;
	let dynamo: DynamoDBDocumentClient;

	const publicar = (envelope: unknown, tipo = "VideoFalhou") =>
		sns.send(
			new PublishCommand({
				TopicArn: recursos.topicos.eventos,
				Message: JSON.stringify(envelope),
				MessageAttributes: {
					tipo: { DataType: "String", StringValue: tipo },
					origem: { DataType: "String", StringValue: "processor" },
					correlacaoId: { DataType: "String", StringValue: randomUUID() },
				},
			}),
		);

	const mensagensNaFila = async (url: string): Promise<number> => {
		const { Attributes } = await sqs.send(
			new GetQueueAttributesCommand({
				QueueUrl: url,
				AttributeNames: ["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible"],
			}),
		);
		return Number(Attributes?.ApproximateNumberOfMessages ?? 0) + Number(Attributes?.ApproximateNumberOfMessagesNotVisible ?? 0);
	};

	const itemEvento = async (eventoId: string) =>
		(
			await dynamo.send(
				new GetCommand({
					TableName: recursos.tabelaNotificacoes,
					Key: { pk: `EVENTO#${eventoId}`, sk: "EVENTO" },
					ConsistentRead: true,
				}),
			)
		).Item;

	const filaVazia = () =>
		esperarAte(
			() => mensagensNaFila(recursos.filas.notificacao),
			(n) => n === 0,
		);

	beforeAll(async () => {
		const [iniciado, mailpitIniciado] = await Promise.all([iniciarMiniStack(), iniciarMailpit()]);
		ministack = iniciado.container;
		mailpit = mailpitIniciado;
		configurarAmbienteAws(iniciado.endpoint);
		recursos = await criarRecursosAws("local");
		proxy = new ProxyTcp(mailpit.smtp.host, mailpit.smtp.porta);
		await proxy.ligar();

		sns = criarClienteAws(SNSClient);
		sqs = criarClienteAws(SQSClient);
		dynamo = DynamoDBDocumentClient.from(criarClienteAws(DynamoDBClient));

		servico = criarNotificacaoService({
			...process.env,
			SQS_NOTIFICACAO_URL: recursos.filas.notificacao,
			DYNAMODB_TABELA_NOTIFICACOES: recursos.tabelaNotificacoes,
			WEB_URL: "http://localhost:3000",
			SMTP_HOST: "127.0.0.1",
			SMTP_PORT: String(proxy.porta),
			NOTIFICAR_SUCESSO: "false",
			VISIBILIDADE_SEGUNDOS: "3",
		});
		servico.onApplicationBootstrap();
	});

	afterAll(async () => {
		await servico?.beforeApplicationShutdown();
		await proxy?.desligar();
		await mailpit?.container.stop();
		await ministack?.stop();
	});

	it("VideoFalhou publicado no tópico vira 1 e-mail com o assunto exato e histórico sem e-mail", async () => {
		const envelope = novoVideoFalhou();

		await publicar(envelope);

		const [mensagem] = await esperarAte(
			() => mailpit.mensagensPara(envelope.payload.email!),
			(lista) => lista.length === 1,
		);
		expect(mensagem.Subject).toBe(ASSUNTO);
		const corpo = await mailpit.ler(mensagem.ID);
		expect(corpo.Text).toContain("Motivo: O arquivo enviado não contém um stream de vídeo reconhecível.");
		expect(corpo.Text).toContain("http://localhost:3000/videos");

		const item = await esperarAte(
			() => itemEvento(envelope.eventoId),
			(i) => i?.status === "ENVIADO",
		);
		expect(item?.messageIdSmtp).toEqual(expect.any(String));
		expect(typeof item?.expiraEm).toBe("number");

		const { Item: historico } = await dynamo.send(
			new GetCommand({
				TableName: recursos.tabelaNotificacoes,
				Key: { pk: `USUARIO#${envelope.payload.usuarioId}`, sk: `${envelope.ocorridoEm}#${envelope.eventoId}` },
			}),
		);
		expect(historico).toMatchObject({ tipo: "VideoFalhou", videoId: envelope.payload.videoId, status: "ENVIADO" });
		expect(JSON.stringify(historico)).not.toContain(envelope.payload.email!);
		expect(JSON.stringify(historico)).not.toContain("Maria Souza");
		await filaVazia();
	});

	it("o mesmo evento publicado de novo não gera um segundo e-mail", async () => {
		const envelope = novoVideoFalhou();
		await publicar(envelope);
		await esperarAte(
			() => mailpit.mensagensPara(envelope.payload.email!),
			(lista) => lista.length === 1,
		);
		await filaVazia();

		await publicar(envelope);
		await esperarAte(
			() => mensagensNaFila(recursos.filas.notificacao),
			(n) => n > 0,
			3_000,
		).catch(() => undefined);
		await filaVazia();

		expect(await mailpit.mensagensPara(envelope.payload.email!)).toHaveLength(1);
		expect(await mensagensNaFila(recursos.filas.notificacaoDlq)).toBe(0);
	});

	it("duas execuções concorrentes com o mesmo envelope enviam 1 e-mail só", async () => {
		const envelope = novoVideoFalhou();
		const caso = () =>
			new EnviarNotificacaoUseCase(
				new RegistroNotificacoesDynamo(DynamoDBDocumentClient.from(criarClienteAws(DynamoDBClient)), recursos.tabelaNotificacoes),
				EnviadorSmtp.criar({ host: mailpit.smtp.host, porta: mailpit.smtp.porta, remetente: "nao-responda@fiapx.local" }),
				{ notificarSucesso: false, webUrl: "http://localhost:3000" },
			);

		const resultados = await Promise.allSettled([caso().executar(envelope as never), caso().executar(envelope as never)]);

		const enviados = resultados.filter((r) => r.status === "fulfilled" && r.value === "ENVIADO");
		const outros = resultados.filter((r) => !(r.status === "fulfilled" && r.value === "ENVIADO"));
		expect(enviados).toHaveLength(1);
		expect(outros).toHaveLength(1);
		const [outro] = outros;
		if (outro.status === "rejected") expect(outro.reason).toBeInstanceOf(NotificacaoEmAndamento);
		else expect(outro.value).toBe("IGNORADO");

		await new Promise((r) => setTimeout(r, 1_000));
		expect(await mailpit.mensagensPara(envelope.payload.email!)).toHaveLength(1);
	});

	it("SMTP fora do ar: a mensagem volta para a fila, o item fica FALHA_ENVIO e, quando o SMTP volta, sai 1 e-mail", async () => {
		const envelope = novoVideoFalhou();
		await proxy.desligar();
		try {
			await publicar(envelope);

			const item = await esperarAte(
				() => itemEvento(envelope.eventoId),
				(i) => i?.status === "FALHA_ENVIO",
			);
			expect(item?.erro).toEqual(expect.any(String));
			expect(item?.erro).not.toContain(envelope.payload.email!);
			expect(await mensagensNaFila(recursos.filas.notificacao)).toBe(1);
			expect(await mailpit.mensagensPara(envelope.payload.email!)).toHaveLength(0);
		} finally {
			await proxy.ligar();
		}

		await esperarAte(
			() => mailpit.mensagensPara(envelope.payload.email!),
			(lista) => lista.length === 1,
			15_000,
		);
		await esperarAte(
			() => itemEvento(envelope.eventoId),
			(i) => i?.status === "ENVIADO",
		);
		await filaVazia();
		expect(await mailpit.mensagensPara(envelope.payload.email!)).toHaveLength(1);
		expect(await mensagensNaFila(recursos.filas.notificacaoDlq)).toBe(0);
	});

	it("envelope sem e-mail é apagado da fila sem enviar nada e sem ir para a DLQ", async () => {
		const envelope = novoVideoFalhou();
		delete envelope.payload.email;
		const antes = (await mailpit.mensagens()).length;

		await publicar(envelope);
		await esperarAte(
			() => mensagensNaFila(recursos.filas.notificacao),
			(n) => n > 0,
			3_000,
		).catch(() => undefined);
		await filaVazia();

		expect((await mailpit.mensagens()).length).toBe(antes);
		expect(await itemEvento(envelope.eventoId)).toBeUndefined();
		expect(await mensagensNaFila(recursos.filas.notificacaoDlq)).toBe(0);
	});
});
