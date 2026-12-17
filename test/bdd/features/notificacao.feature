# language: pt
Funcionalidade: Aviso por e-mail do resultado do processamento
  Como usuário que enviou um vídeo
  Quero receber um e-mail quando o processamento terminar
  Para saber se preciso enviar o vídeo de novo ou baixar os frames

  Cenário: Usuário é avisado quando o vídeo falha
    Dado que o aviso de sucesso está desligado
    Quando chega o evento de falha do vídeo "férias na praia.mp4" com o código "FORMATO_INVALIDO"
    Então o usuário recebe 1 e-mail com o assunto "Não conseguimos processar o vídeo \"férias na praia.mp4\""
    E o e-mail sugere enviar o vídeo de novo num dos formatos aceitos
    E o histórico do usuário registra o aviso sem o endereço de e-mail

  Cenário: Aviso não se repete
    Dado que o aviso de sucesso está desligado
    Quando chega o evento de falha do vídeo "aula.mp4" com o código "ERRO_FFMPEG"
    E o mesmo evento chega de novo
    Então o usuário recebe 1 e-mail com o assunto "Não conseguimos processar o vídeo \"aula.mp4\""

  Cenário: Sucesso só avisa quando ligado
    Dado que o aviso de sucesso está desligado
    Quando chega o evento de sucesso do vídeo "palestra.mp4" com 62 frames
    Então o usuário não recebe e-mail
    Mas quando o aviso de sucesso é ligado e o evento chega de novo
    Então o usuário recebe 1 e-mail com o assunto "Seus frames de \"palestra.mp4\" estão prontos"
