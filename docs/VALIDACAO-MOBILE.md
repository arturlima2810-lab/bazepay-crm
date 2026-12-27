# Validação móvel interna

Esta rodada usa o navegador interno com dimensões móveis, contas e mensagens fictícias em banco descartável e testes automatizados com APIs de plataforma simuladas. Não representa execução em Android, Safari do iPhone, emulador de sistema ou aplicativo instalado fisicamente na tela inicial. O ambiente não disponibiliza esses aparelhos ou emuladores.

## Fluxos conferidos pela interface

- Painel do gerente em 320 × 568, 360 × 780, 390 × 844, 430 × 932 e 844 × 390 px, sem overflow horizontal; cinco destinos inferiores com pelo menos 44 px de altura.
- Conversa atribuída ao gerente: leitura, envio fictício de texto e áudio, imagem, figurinha, documento, áudio MP3 e vídeo H.264/AAC. Os players carregaram sem erro no navegador interno.
- Campo de resposta em área reduzida, com fonte de 16 px, botões de 44 px e preservação do rascunho ao navegar. Reduzir a viewport testa o espaço disponível, mas não reproduz o teclado nativo.
- Marcação manual de seller ativo, anotação interna, criação e conclusão de tarefa, calendário e criação de chamado em Triagem.
- Acesso master ao painel individual: o seller ativo, a ativação registrada, os envios e a tarefa concluída apareceram nas métricas do gerente correspondente.
- Funil, detalhes de chamado, menu Mais, instalação pelo menu da conta, painel de notificações e Treinamento. Funil e Treinamento também foram conferidos em 320 px.

Nenhuma mensagem, anexo ou notificação foi enviada por esses testes a um contato real. A base de produção não foi usada para as ações acima.

## Correções encontradas nesta rodada

- Filtros de chamados mantêm o seletor e seu foco durante atualizações. Novas opções do seletor em uso são aplicadas ao terminar a interação.
- Uma conversa aberta ao mudar do layout amplo para o móvel recebe um único marcador para Voltar, preservando rascunhos e players.
- Falhas transitórias na instalação do service worker permitem novas tentativas na mesma versão, com espera crescente e limite de frequência.
- Tocar em uma notificação preserva a janela do CRM também quando ela foi aberta em `/index.html`, sem recarregar rascunhos.
- Consultas têm prazo de 15 segundos, alterações 45 segundos e envio de mídia 90 segundos, incluindo a espera do corpo JSON. O encerramento da sessão cancela pedidos pendentes. Não há reenvio automático de alterações; uma falha de rede pode deixar o resultado no servidor sem confirmação, exigindo conferência antes de repetir.
- Sair limpa a conta e os dados da interface imediatamente. Um marcador booleano local, sem credenciais, impede a restauração automática da sessão enquanto a revogação é concluída com conexão. Entrar novamente aguarda a confirmação da saída anterior. A revogação do servidor exige rede e tem tentativa limitada a cinco segundos.

A suíte completa desta revisão passou com **506 testes e zero falhas**. Os casos de plataforma são identificados como simulação e verificam permissões por gesto, inscrição e vínculo ao usuário, sem afirmar exibição de notificações pelo sistema operacional.

Na conferência final pelo navegador, uma conversa aberta em 1200 px passou para 390 px; Voltar retornou à lista e reabrir preservou o texto não enviado. Sair mostrou o login imediatamente; recarregar manteve a saída e um novo login explícito abriu a conta correta. Não houve erro de console capturado. A guia e o servidor descartáveis foram encerrados após o teste.

## Instalação e notificações

O manifesto usa `standalone`, escopo e início na raiz, nome BazePay CRM e ícones PNG próprios, incluindo maskable e Apple Touch Icon. Os testes de plataforma simulam Android e iOS, instalação, permissão concedida/negada, recursos ausentes, inscrição, vínculo de conta e pedido de teste. Aceitação pelo servidor não comprova que o sistema operacional exibiu um aviso.

No Android, a instalação é feita pelo menu do Chrome. No iPhone, abra no Safari, use Compartilhar → Adicionar à Tela de Início e ative Abrir como App da Web, se a opção aparecer. As instruções seguem a documentação do [Google](https://support.google.com/chrome/answer/9658361?hl=pt-BR&co=GENIE.Platform%3DAndroid) e da [Apple](https://support.apple.com/pt-br/guide/iphone/iphea86e5236/ios).

O Web Push no iPhone requer uma versão compatível do iOS, aplicativo na Tela de Início e permissão solicitada após uma ação do usuário, conforme o [WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). No CRM, a ativação é feita em Minha conta → Notificações no celular, individualmente por conta e aparelho.

O modo offline exibe uma orientação genérica de reconexão. Conversas, anexos e respostas autenticadas não são gravados no CacheStorage. Rascunhos são mantidos em memória durante a navegação, não após encerramento ou descarte do processo pelo sistema. O CRM não converte codecs nem grava áudio pelo microfone; formatos não reproduzíveis têm alternativa de download.

## Limite da validação

Ainda não foram verificados em aparelhos físicos: instalação pelo menu do sistema e abertura pelo ícone; teclado e safe areas reais; seletor de fotos/arquivos nativo; codecs específicos do aparelho; recebimento push com app fechado ou telefone bloqueado. Esses resultados não podem ser deduzidos de testes internos ou de redimensionamento de janela.
