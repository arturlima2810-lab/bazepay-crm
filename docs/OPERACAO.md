# Operação

## Antes de liberar a equipe

- Publicar somente o código; nunca incluir `.env`, QR Code, banco ou sessão do WhatsApp no Git.
- Usar HTTPS e o `APP_ORIGIN` correto; conferir `/healthz` e testar o login.
- Criar o primeiro administrador pelo fluxo privado de configuração ou pelo terminal. Compartilhar o endereço HTTPS `/cadastro` com os gerentes para cada um definir a própria senha; nunca pedir que enviem a senha.
- Vincular um WhatsApp com autorização do titular. Conferir no celular a lista de dispositivos vinculados.
- Testar recebimento e uma resposta com destinatário autorizado. Conferir a conversa após reiniciar o serviço.
- Testar foto, áudio, figurinha, vídeo e documento, incluindo download, envio explícito e visualização depois de recarregar.
- Conferir atualização imediata, histórico por lote e falha de download sem interromper as próximas mensagens.
- Testar um gerente tentando abrir uma conversa de outro gerente: o servidor deve recusar.

## Cadastro e primeiro acesso dos gerentes

O link de cadastro é o endereço HTTPS da operação seguido de `/cadastro`. Cada gerente informa nome e e-mail e define a senha; a solicitação fica pendente, sem sessão ou acesso ao painel. O administrador abre **Equipe → Solicitações de acesso**, confere o solicitante e usa **Liberar acesso**. Só depois o gerente entra com a senha que criou e pode conectar seu canal próprio em **WhatsApp → Dispositivos conectados → Conectar dispositivo**. A conta tem perfil de gerente, sem acesso aos dados dos demais; a administração continua acompanhando a equipe.

Na **Agenda**, o gerente cria os compromissos da sua rotina e conclui as tarefas atribuídas a ele. Não há tarefas ou histórico de demonstração inseridos no cadastro. Para avisos de novas mensagens, cada aparelho precisa ativar as notificações e conceder a permissão no próprio sistema.

O cadastro público só fica disponível depois do primeiro administrador. Pode ser fechado com `CRM_REGISTRATION_ENABLED=false`. Reabrir o formulário não aprova solicitações: a liberação continua sendo individual pelo administrador. Limites de cadastro reduzem abuso; se houver recusa temporária, aguarde o prazo informado. Contas existentes continuam com seu estado atual e podem ser pausadas pela administração; a regra de aprovação se aplica às novas solicitações.

A prévia de compartilhamento usa o B tridimensional original da BazePay. Para compartilhar o cadastro com a nova imagem, use também o link `/cadastro?v=b2`. Os metadados e a imagem são públicos, mas as APIs do CRM continuam exigindo autenticação. Cartões antigos podem permanecer na memória do aplicativo que recebeu o link.

## Validação no celular

Abra a URL HTTPS no celular. Teste navegação inferior, conversa em tela inteira, botão Voltar, rolagem do histórico, anexo sem envio, áudio e formulário com teclado aberto. Verifique retrato e paisagem. No Android, instale pelo botão/menu do navegador. No iPhone/iPad, use Safari → Compartilhar → Adicionar à Tela de Início. Confirme o ícone, a abertura em janela própria e o acesso após fechar e reabrir.

A sessão instalada pode ser separada da sessão do navegador; entre com a conta já cadastrada. Não compartilhe senhas no teste. Ao ficar sem rede, a aplicação deve mostrar o aviso/tela sem conexão e não fingir um envio concluído. Ao voltar a ter rede e abrir o aplicativo, as conversas devem atualizar normalmente.

O cache da instalação contém somente arquivos públicos do aplicativo e a página sem conexão. API, contatos, conversas, QR, sessão e arquivos recebidos não são guardados pelo service worker. Não testar dados de outro gerente em um aparelho compartilhado sem encerrar a sessão.

Na conferência técnica de uma publicação, `GET /api/version` deve retornar somente `version`, com 64 caracteres hexadecimais, sem cookie e com `Cache-Control: no-store`. Esse valor deve ser igual à meta `crm-app-version` servida em `/`, `/cadastro` e `/index.html`. A versão muda quando algum arquivo público da interface muda; alterações em contatos, sessões ou configurações privadas não alteram esse identificador.

A atualização da interface é automática enquanto o aplicativo está aberto e conectado. Ela aguarda as operações em andamento antes de trocar a página e não pede clique ou confirmação. O arquivo servido em `/sw.js` contém a mesma versão pública, substituída pelo servidor a partir do código bruto; nenhum dado privado participa desse processo.

## Avisos com o aplicativo fechado

Ative em **Minha conta → Notificações no celular**, no próprio aparelho autorizado. Se o recurso ainda estiver em preparação, aguarde sua atualização automática com conexão à internet. No iPhone/iPad compatível, abra o CRM pelo ícone adicionado à Tela de Início antes de pedir a permissão. Se o sistema negou a permissão, ajuste as configurações do navegador/aplicativo; repetir o pedido pelo CRM não remove o bloqueio.

Solicite o teste pelo botão do painel e depois feche o CRM e envie uma mensagem de outro número autorizado ao WhatsApp conectado. Confirme o aviso, o toque abrindo o aplicativo e a conversa acessível somente após autenticação. A confirmação de envio do teste indica aceitação pelo serviço de push, não comprova exibição no celular. Verifique também desativação, logout e ausência de alertas para histórico importado ou mensagens enviadas.

Os avisos são genéricos, sem clientes ou conteúdo das conversas na tela bloqueada. Só o responsável atribuído recebe o aviso. O servidor permanece conectado ao WhatsApp e entrega ao serviço de push; o sistema operacional controla a apresentação, som e restrições de bateria/Foco. Não prometer entrega imediata se o aparelho estiver sem rede ou tiver o navegador/aplicativo interrompido pelo sistema.

## Persistência e backup dos dados

SQLite usa WAL. Mantenha um único processo do CRM e um volume local persistente. Não executar duas instâncias sobre os mesmos arquivos, nem colocar a base em pasta de sincronização ou compartilhamento de rede.

```sh
npm run backup -- /pasta-privada/crm-2026-12-24.sqlite
```

O comando usa a API de backup SQLite e exige destino novo. Guarde cópia fora do servidor, em armazenamento privado. O backup inclui contatos, mensagens, usuários e dados administrativos; não compartilhar como um arquivo comum.

Os anexos ficam separados em `CRM_MEDIA_DIR` (padrão `media` ao lado do banco). Depois do backup SQLite, copie também essa pasta para o mesmo conjunto de backup privado. Os arquivos de mídia são imutáveis e não são apagados automaticamente; restaurar apenas o banco não restaura os arquivos. Preserve ambos e verifique uma foto, um áudio e um documento após ensaiar a restauração.

Para restaurar, pare o serviço, preserve uma cópia da base atual, restaure o backup no caminho `CRM_DB_PATH` e remova somente os arquivos WAL/SHM pertencentes à base substituída. Corrija as permissões e reinicie. Ensaiar a restauração em outro diretório antes de usar em produção.

Os bancos de autenticação dos dispositivos em `WA_AUTH_DIR` também são sensíveis. Para copiá-los, pare o processo antes ou use a API de backup SQLite para cada arquivo. O backup de contatos não substitui esse backup de sessões. Se uma sessão for perdida, o titular pode conectar novamente pelo QR; uma restauração antiga pode exigir novo pareamento.

Inclua também o arquivo privado das chaves de Web Push no conjunto reservado de backup. Restaurar inscrições do SQLite sem as chaves correspondentes pode exigir que os aparelhos ativem novamente os avisos. Nunca publicar esse arquivo nem as URLs/chaves das inscrições.

## Administração e separação de atendimentos

O master abre a aba **Admin** no celular ou **Painel master** no computador. Os quatro atalhos mostram solicitações pendentes, pessoas ativas, números conectados e tarefas pendentes da operação. A fila de atenção destaca cadastros a liberar, tarefas vencidas e falhas reais de canais; um canal opcional vazio de administrador não exige conexão.

Em **Equipe**, use **Solicitações** para liberar novos gerentes, **Pessoas** para consultar os acessos e pausar ou reativar gerentes aprovados, e **WhatsApp** para conferir números e conexões. As permissões de administrador master não dependem de um WhatsApp próprio. A interface não oferece pausa ou promoção de contas master.

Em **Conversas**, o master escolhe uma pessoa antes de abrir a lista. Buscar, filtrar números e selecionar mensagens mantém esse responsável; trocar a seleção fecha o atendimento anterior. Uma transferência recebida pelo servidor remove a conversa da seleção antiga, preservando mensagens e rascunhos pelos seus identificadores. Se o número pertence a outra pessoa, seu nome aparece no canal, mas o atendimento segue a pessoa que o recebeu. Esse acesso à conversa não concede permissão para gerar QR ou código de conexão do número alheio.

## Conexão do WhatsApp

Em **Equipe → Conectar WhatsApp**, escolha **QR Code** para escanear ou **Pelo número** para informar o número com DDI e DDD. O segundo fluxo mostra um código de oito caracteres no CRM, para digitar em **WhatsApp → Dispositivos conectados → Conectar dispositivo → Conectar com número de telefone**. O titular pode alternar os aplicativos no mesmo celular. Não há envio de SMS. Aguarde a confirmação de conexão no CRM antes de começar o atendimento.

O código fica disponível somente na consulta privada do canal para o responsável ou um administrador master. Não deve ser encaminhado a terceiros. O prazo exibido limita a janela local; o WhatsApp pode expirar ou recusar uma solicitação antes. Ao expirar ou falhar, peça outro código pela interface; as tentativas são limitadas por canal. Sessões já conectadas não precisam gerar código nem ler outro QR. Não use **Desconectar** para alternar métodos numa sessão que já está funcionando.

Conversas individuais e grupos usam a mesma sessão do número responsável. A descoberta de grupos e a sincronização de histórico são leituras do WhatsApp, sem envio automático de mensagens nem novo pareamento. Ao verificar grupos, confira o assunto, o remetente e a data das mensagens. Um grupo descoberto sem mensagens deve permanecer vazio até que o WhatsApp forneça o histórico ou cheguem novas mensagens.

O contador de mensagens importadas descreve os lotes recebidos, não comprova que todo o histórico do aparelho foi recuperado. Arquivos antigos podem exigir **Carregar arquivo** e continuar indisponíveis caso o provedor não os forneça. Use as buscas por lotes sem desconectar uma sessão ativa.

- **QR disponível:** o titular deve escanear o código dentro do CRM autenticado. O QR expira e é atualizado.
- **Conectando:** aguardar a atualização. Não criar repetidamente canais para o mesmo número.
- **Conectado:** o estado vem do socket real. Isso não garante que toda mensagem enviada já tenha sido entregue.
- **Desconectado/erro:** conferir internet, dispositivos do celular e a mensagem no CRM. Alguns erros exigem gerar outro QR.
- **Envio desconhecido:** a comunicação caiu após iniciar o envio. Verificar a conversa no celular antes de enviar novamente; a aplicação não repete automaticamente uma mensagem com resultado incerto.

O recibo de entrega do protocolo do WhatsApp pode acontecer antes de o aplicativo concluir sua gravação. Este MVP não promete entrega exatamente uma vez de ponta a ponta. A aplicação deduplica IDs de mensagens conhecidos e mantém a intenção de envio, mas a validação com um número real continua obrigatória.

## Limites desta primeira versão

- Atendimento individual por texto, fotos, áudios, vídeos, documentos e figurinhas, além de notas internas, funil, tarefas e administração de gerentes/canais.
- Anexos privados: 25 MiB por arquivo, 16 MiB para áudio e 1 MiB para figurinha. Reserva padrão de 500 MiB no disco existente; falta de espaço deve ser resolvida sem apagar dados sem autorização.
- Sem campanhas ou gravação pelo microfone. A importação antiga depende do histórico disponibilizado pelo WhatsApp e ocorre por lotes; não equivale a um backup completo do celular.
- Codecs não são convertidos. Há download como alternativa quando o navegador não reproduz um formato.
- Visualização única não é arquivada. Mídias registradas como aviso antes da atualização precisam ser reenviadas.
- Sem consulta a TPV, saldo ou dados do backend financeiro.
- Instância única com SQLite; crescimento de tráfego exige medir uso e, se necessário, migrar dados para banco e trabalhadores separados.
- Baileys é uma integração não oficial por dispositivo vinculado. Não equivale a homologação na WhatsApp Business Platform.

## Limpeza

A antiga demonstração não possuía banco: os dados eram gerados no JavaScript. A versão operacional começa sem aqueles registros e não importa o `localStorage` antigo. Não existe uma ação pública de apagar toda a base. Qualquer limpeza futura de dados reais deve identificar a instalação, fazer backup consistente e combinar a retenção antes da exclusão.
