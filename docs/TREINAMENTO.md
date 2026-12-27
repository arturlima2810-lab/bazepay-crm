# Treinamento no celular

Entre no CRM e abra **Mais → Treinamento**. No computador, use **Treinamento** no menu lateral. A área está disponível para gerentes e administradores master.

Escolha uma aula e toque no play. Os vídeos são verticais, com narração em português e exemplos didáticos de uso do CRM. Os exemplos não reproduzem dados reais de clientes e assistir às aulas não altera contatos, etapas ou tarefas.

| Aula | O que ensina |
| --- | --- |
| Rotina | Encontrar os atendimentos e organizar o trabalho pelo painel. |
| WhatsApp | Acessar a conexão e vincular o número pelo celular. |
| Conversas | Abrir e acompanhar os atendimentos atribuídos. |
| Seller ativo | Registrar manualmente a ativação do seller na conversa. |
| Agenda | Organizar retornos e acompanhar tarefas. |
| Resultados | Entender os indicadores reais da própria operação. |

Use os controles nativos para pausar, ajustar o volume, ativar **legendas em português** ou entrar em tela cheia. Abaixo do vídeo ficam o **Passo a passo**, a opção **Ler a transcrição** e o botão **Próxima aula**. A duração exibida vem do arquivo final de cada vídeo.

As atualizações normais do CRM preservam a reprodução da mesma aula. Trocar de aula ou sair da área pausa o vídeo anterior. Sair da conta, trocar de usuário ou mudar o papel de acesso reinicia a seleção. O CRM não registra conclusão ou porcentagem assistida; o botão Próxima aula apenas seleciona o próximo tema.

## Arquivos e acesso

O catálogo público está em `/training/lessons.js` e contém somente descrições didáticas, caminhos dos arquivos, durações, passos, transcrições e hashes de integridade. Ele não contém dados pessoais de clientes ou credenciais.

Vídeos, capas e legendas são servidos em `/api/training/` para sessões autenticadas, com acesso ativo, aprovado e configurado. Um endereço de arquivo não substitui o login. A leitura dos vídeos admite intervalos de bytes para os controles de reprodução; esses arquivos não fazem parte do cache offline do aplicativo.

Os arquivos atuais usam nomes como `rotina-v1.mp4`, `rotina-v1.jpg` e `rotina-v1.vtt`. Uma revisão futura deve manter vídeo, capa, legendas, transcrição, duração e hashes coerentes, publicando o catálogo somente depois dos arquivos completos. Para introduzir `v2`, é necessário atualizar também a lista de arquivos permitidos no servidor e os testes correspondentes; apenas mudar o link no catálogo não libera uma nova versão.

Antes de publicar novos arquivos, execute `node --test tests/training-assets.test.mjs` e os testes de frontend e backend de treinamento. A verificação nativa confere os seis temas, os hashes, a estrutura MP4 com metadados antes da mídia, as faixas de áudio e vídeo, as capas e os horários das legendas. Ela não substitui assistir às aulas e conferir a clareza do conteúdo.
