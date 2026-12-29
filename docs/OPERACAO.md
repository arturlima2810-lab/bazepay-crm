# Operação

## Central operacional ampliada

O modelo de fila única e equipe **Suporte BazePay** está em [ATENDIMENTO-COMPARTILHADO.md](ATENDIMENTO-COMPARTILHADO.md). Configure a equipe e vincule os grupos de sellers antes de iniciar o atendimento compartilhado. Não é necessário reconectar ou transferir a propriedade dos números.

Para grupos vinculados a sellers, expediente e SLA, nove etapas de chamados, evidências, desenvolvimento, alertas e relatórios, consulte [CENTRAL-OPERACIONAL.md](CENTRAL-OPERACIONAL.md). As definições anteriores de status e prioridade de chamados também permanecem nos campos legados da API para compatibilidade; o novo fluxo usa os campos `workflowStatus` e `workflowPriority`.

## Antes de liberar a equipe

- Publicar somente o código; nunca incluir `.env`, QR Code, banco ou sessão do WhatsApp no Git.
- Usar HTTPS e o `APP_ORIGIN` correto; conferir `/healthz` e testar o login.
- Criar o primeiro administrador pelo fluxo privado de configuração ou pelo terminal. Compartilhar o endereço HTTPS `/cadastro` com os gerentes para cada um definir a própria senha; nunca pedir que enviem a senha.
- Vincular um WhatsApp com autorização do titular. Conferir no celular a lista de dispositivos vinculados.
- Testar recebimento e uma resposta com destinatário autorizado. Conferir a conversa após reiniciar o serviço.
- Testar foto, áudio, figurinha, vídeo e documento, incluindo download, envio explícito e visualização depois de recarregar.
- Conferir atualização imediata, histórico por lote e falha de download sem interromper as próximas mensagens.
- Testar um gerente tentando abrir uma conversa de outro gerente: o servidor deve recusar.
- Conferir um chamado do próprio gerente e a recusa ao chamado de outro gerente; testar encaminhamento, resolução e reabertura por comentário novo do autor.
- Ensaiar remoção e restauração com contas descartáveis: os atendimentos, números e tarefas pendentes devem mudar de responsável sem apagar o histórico ou desconectar os números transferidos.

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

O comando usa a API de backup SQLite e exige destino novo. Guarde cópia fora do servidor, em armazenamento privado. O backup inclui contatos, mensagens, usuários, chamados e seus eventos, registros de origem e crédito de etapas, além dos demais dados administrativos; não compartilhar como um arquivo comum.

Os anexos ficam separados em `CRM_MEDIA_DIR` (padrão `media` ao lado do banco). Depois do backup SQLite, copie também essa pasta para o mesmo conjunto de backup privado. Os arquivos de mídia são imutáveis e não são apagados automaticamente; restaurar apenas o banco não restaura os arquivos. Preserve ambos e verifique uma foto, um áudio e um documento após ensaiar a restauração.

Para restaurar, pare o serviço, preserve uma cópia da base atual, restaure o backup no caminho `CRM_DB_PATH` e remova somente os arquivos WAL/SHM pertencentes à base substituída. Corrija as permissões e reinicie. Ensaiar a restauração em outro diretório antes de usar em produção.

Os bancos de autenticação dos dispositivos em `WA_AUTH_DIR` também são sensíveis. Para copiá-los, pare o processo antes ou use a API de backup SQLite para cada arquivo. O backup de contatos não substitui esse backup de sessões. Se uma sessão for perdida, o titular pode conectar novamente pelo QR; uma restauração antiga pode exigir novo pareamento.

Inclua também o arquivo privado das chaves de Web Push no conjunto reservado de backup. Restaurar inscrições do SQLite sem as chaves correspondentes pode exigir que os aparelhos ativem novamente os avisos. Nunca publicar esse arquivo nem as URLs/chaves das inscrições.

## Administração e separação de atendimentos

O master abre a aba **Admin** no celular ou **Painel master** no computador. Essa tela apresenta somente a **Visão geral** global, sem seletor de pessoa ou perfil individual. O resumo do topo contém **Contatos**, **Sellers ativos**, **Mensagens recebidas** e **Envios confirmados**. **Atendimentos** mostra a distribuição real entre **Novo**, **Em conversa**, **Aguardando resposta** e **Inativo**.

**Acompanhar** reúne **Aguardando resposta**, **Tarefas atrasadas**, **Acessos pendentes**, **Chamados em aberto** e **Conexões com atenção**. **Equipe e números** resume pessoas ativas, gerentes, administradores e WhatsApps conectados. **Próximas tarefas** e **Atividade recente** ficam abaixo. Os controles de gestão de pessoas e conexões permanecem em **Equipe**; um canal opcional vazio de administrador não exige conexão.

Em **Equipe**, use **Solicitações** para liberar novos gerentes, **Pessoas** para consultar os acessos e pausar ou reativar gerentes aprovados, e **WhatsApp** para conferir números e conexões. As permissões de administrador master não dependem de um WhatsApp próprio. Os controles de pausa e ativação dessa tela se aplicam a gerentes; a remoção reversível tem proteções próprias para administradores.

Ao abrir um perfil individual em **Equipe** no desktop, a navegação lateral se recolhe automaticamente para uma coluna de ícones de 72 px. Use **Expandir navegação** ou **Recolher navegação** no cabeçalho. **Voltar à equipe** ou sair do perfil devolve a largura normal da barra; essa escolha não altera as permissões nem os controles de navegação do celular.

Em **Conversas**, o master escolhe uma pessoa antes de abrir a lista. Buscar, filtrar números e selecionar mensagens mantém esse responsável; trocar a seleção fecha o atendimento anterior. Uma transferência recebida pelo servidor remove a conversa da seleção antiga, preservando mensagens e rascunhos pelos seus identificadores. Se o número pertence a outra pessoa, seu nome aparece no canal, mas o atendimento segue a pessoa que o recebeu. Esse acesso à conversa não concede permissão para gerar QR ou código de conexão do número alheio.

## Identificação em Atividade recente

Uma nova mensagem recebida registra o remetente disponível na mensagem exata, a conversa ou grupo e o canal. Em grupos, cada entrada mantém seu próprio participante; a chegada de uma mensagem de outra pessoa não substitui o remetente anterior. **Abrir conversa** aparece somente quando o atendimento continua autorizado. Ações internas seguem identificadas pelo autor da operação.

Registros antigos sem vínculo com uma mensagem específica mostram **Remetente não identificado** e podem usar os nomes atuais da conversa e do canal. O CRM não consulta a última mensagem para reconstruir um remetente ausente. Esse contexto de identificação não contém texto ou anexo da mensagem.

O servidor filtra as atividades pelo responsável atual pela conversa antes de disponibilizar o contexto; uma transferência remove o acesso do gerente anterior e permite a leitura pelo novo responsável. Administradores continuam vendo a operação inteira. O contexto permanece na API autenticada: a conexão SSE envia somente sinais de atualização e as notificações de celular continuam genéricas, sem incluir nomes ou conteúdo.

## Chamados e encaminhamento interno

Abra **Chamados → Novo chamado** e informe assunto, detalhes e prioridade **Normal**, **Alta** ou **Urgente**. O vínculo com seller é opcional e aceita somente contatos individuais autorizados; grupos não entram nessa seleção. O protocolo é sequencial e persiste após reiniciar o servidor. O gerente vê somente os chamados que criou e pode acrescentar comentários; os administradores master veem todos.

Na **Central de chamados** do master ou em **Meus chamados** do gerente, os quatro resumos são **Abertos**, **Em andamento**, **Aguardando** e **Resolvidos**; selecionar um deles filtra a lista. A busca **Buscar protocolo, assunto, seller ou pessoa** combina com o filtro **Status** e, no master, **Departamento**, **Prioridade** e **Solicitante**. No celular, **Filtros** começa recolhido quando não há departamento, prioridade ou solicitante selecionado; expanda para ajustar as opções. A abertura do painel e os valores são preservados nas atualizações automáticas. **Limpar filtros** volta à listagem completa autorizada. Os cartões identificam protocolo, seller, solicitante, departamento, responsável interno e datas de criação e atualização; chamados resolvidos também exibem a data de resolução.

**Em aberto** é o total de chamados não resolvidos, somando **Aberto**, **Em andamento** e **Aguardando**. O estado **Em andamento** contabiliza somente chamados nesse estado específico. A busca e os filtros não ampliam o acesso aos chamados de outras pessoas.

O administrador abre o chamado e usa **Encaminhamento e resolução**. Os estados são **Aberto**, **Em andamento**, **Aguardando** e **Resolvido**. O departamento inicial é **Triagem**; as sugestões incluem **Suporte ao seller**, **Operações**, **Financeiro** e **Tecnologia**, e o campo permite outro nome. O responsável interno, quando definido, precisa ser um administrador ativo e aprovado. Salve em **Salvar encaminhamento**.

No detalhe, **Mensagem inicial** mostra os dados informados na abertura; **Resolução registrada** destaca o fechamento atual, quando houver; **Histórico de acompanhamento** organiza os eventos em linha do tempo com tipo, autor e data. Fechar em **Resolvido** exige preencher a resolução. Se o gerente autor enviar um comentário novo depois disso, o chamado volta a **Aberto**, mantém o departamento e o responsável, e preserva a resolução anterior no histórico. Comentário de administrador não reabre automaticamente. Repetir o mesmo envio após uma falha de rede recupera o resultado já registrado, sem duplicar o comentário ou reabrir novamente um chamado que foi resolvido depois.

O histórico registra nome do autor, data, comentário e cada alteração de status, prioridade, departamento ou responsável. Os eventos existentes e a autoria do chamado não são editados nem apagados. Nome e telefone do seller são um retrato da abertura: uma transferência posterior não concede acesso à conversa a quem conservou o chamado.

Limites por campo: assunto de 160 caracteres, detalhes e resolução de 8.000, comentário de 4.000 e departamento de 80. O acompanhamento funciona sem WhatsApp conectado. Atualizações aparecem no CRM para as pessoas autorizadas; os chamados não enviam mensagens automáticas ao seller.

## Remoção reversível de pessoas

Em **Equipe → Pessoas → Na equipe**, abra **Remover da equipe**. O formulário mostra conversas atribuídas, tarefas pendentes, números e chamados sob responsabilidade interna. Se houver conversas, tarefas pendentes ou números, selecione um substituto ativo e aprovado, gerente ou administrador, diferente da pessoa removida. Uma solicitação pendente também pode ser arquivada em **Solicitações → Remover solicitação**.

A confirmação encerra as sessões e as inscrições de notificações da pessoa e marca o cadastro como removido. Conversas, tarefas pendentes e canais passam ao substituto com os mesmos IDs. Mensagens, anexos, contatos, credenciais do WhatsApp e senha de acesso são preservados; os números transferidos continuam conectados. Tarefas concluídas permanecem no histórico do responsável anterior. Chamados atribuídos passam ao substituto se ele for administrador; se não houver administrador substituto, ficam sem responsável interno. A autoria dos chamados e os créditos já registrados não mudam.

O servidor recusa remover o próprio acesso ou o último administrador ativo. Sem substituto elegível para os itens operacionais, a remoção é recusada sem aplicar transferências parciais. A ação não apaga registros da base.

Para reverter, abra **Equipe → Pessoas → Removidas → Restaurar cadastro**. Um acesso aprovado volta ativo; uma solicitação pendente continua sem acesso até **Liberar acesso**, e um convite administrativo ainda não ativado precisa concluir sua ativação. A senha é mantida, mas sessões antigas não voltam a valer e as transferências não são desfeitas. Restaurar um cadastro que não estava removido não reativa um acesso pausado. Os controles de aprovação e ativação recusam cadastros removidos até a restauração.

## Métricas, origem e funil

Em **Equipe → Pessoas**, o master toca no nome ou em **Ver dashboard**. O perfil abre dentro de **Equipe**, com **Voltar à equipe** para retornar a Pessoas; acessar **Admin** continua mostrando toda a operação. Administradores aprovados sem números ou atendimentos também têm perfil. Em **Removidas**, **Ver histórico de resultados** abre o histórico de uma pessoa arquivada, sem oferecer atendimento por essa conta removida.

O perfil mostra **Contatos**, **Sellers ativos**, **Aguardando resposta** e **Tarefas pendentes** no topo. **Resultados do responsável** mostra **Mensagens recebidas**, **Mensagens enviadas**, **Ativações registradas**, **Novos contatos registrados**, **Origem do canal** e **Chamados enviados**, além do resumo de **Etapas comerciais**. O painel **Atendimento** detalha **Novo**, **Em conversa**, **Aguardando resposta**, **Inativo** e os chamados. Números do responsável, próximas tarefas e atividade recente aparecem abaixo. Para consultar os registros individuais de origem, expanda **Origem dos contatos**, no final da página. Valores zerados refletem a ausência de registros; uma métrica não carregada é apresentada como indisponível.

Mensagens recebidas e envios confirmados seguem o responsável atual pela conversa. Contatos são únicos por identificador no recorte; grupos têm contagem separada. Os números são acumulados dos registros disponíveis, sem uma janela de período inventada. Um envio aceito pelo provedor não confirma entrega ou leitura pelo destinatário. Chamados em aberto e resolvidos seguem seu autor original.

**Novo contato registrado** indica origem registrada desde o início da medição. **Origem do canal** (`baseline`) registra o responsável observado no canal para dados já existentes, metadados e histórico importado. A data é a do registro dessa observação: não confirma autoria histórica da captação e não reconstrói uma atribuição anterior. Transferir a conversa ou o número preserva a origem registrada.

**Ativações registradas** conta contatos distintos com transição registrada para **Seller ativo**. O crédito pertence ao responsável pela conversa naquele momento; o evento também guarda quem realizou a edição. Esse crédito permanece depois de transferências e remoções da equipe. Um contato já ativo antes da medição não gera um crédito retroativo. Na seção **Removidas**, **Ver histórico de resultados** permite consultar os registros disponíveis de uma pessoa removida.

O **Funil** abre em **Atendimento automático**, com estas regras aplicadas pelo servidor:

- **Novo:** ainda não há envio confirmado da equipe, mesmo que já exista mensagem recebida.
- **Em conversa:** a última atividade útil é um envio confirmado da equipe.
- **Aguardando resposta:** já existe atendimento confirmado e a última atividade útil veio do contato.
- **Inativo:** sete dias ou mais sem atividade útil, com prioridade sobre as demais classificações. Sem mensagens úteis, considera a data de cadastro do contato. O operador pode ajustar o prazo com `CRM_INACTIVE_DAYS`.

Falhas e envios com resultado desconhecido não contam como envio confirmado. Grupos não são classificados nesse funil. A visualização **Etapa comercial** mantém **Lead novo**, **Em conversa**, **Onboarding**, **Seller ativo** e **Perdido**. A primeira resposta nova confirmada pode avançar **Lead novo → Em conversa**; mensagens históricas, recibos antigos e a simples abertura do painel não geram esse avanço. Uma mudança comercial manual posterior é preservada. As demais etapas exigem registro explícito.

O funil e os créditos não consultam transações nem comprovam TPV, venda, saldo ou receita. O volume mensal informado no contato continua sendo um dado declarado.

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

## Figurinhas e reações recebidas

Figurinhas WebP estáticas e animadas são exibidas na conversa, com abertura e download autenticados. Se o download falhar e houver uma referência válida do arquivo, o gerente pode tentar carregá-lo novamente. Pacotes de figurinhas e formatos incompatíveis exibem um aviso para consulta no WhatsApp do celular; não são tratados como uma imagem WebP.

As reações recebidas aparecem junto da mensagem original. Toque no emoji para consultar os autores. Trocas e remoções atualizam a mesma mensagem, sem aumentar mensagens, não lidas, métricas de atendimento ou notificações. Cada evento permanece restrito ao número, à conversa e ao autor correspondente. Essa exibição não inclui uma ação de enviar reações pelo CRM.

Registros antigos que guardaram somente um aviso genérico, sem referência de mídia ou dados da reação, não permitem recuperar o conteúdo por esse aviso. Um novo lote real do histórico ou o reenvio pode fornecer os dados ausentes. A atualização preserva esses registros; não apaga nem inventa conteúdo. Visualização única continua protegida.

## Limites desta primeira versão

- Atendimento individual por texto, fotos, áudios, vídeos, documentos e figurinhas, além de notas internas, funil, tarefas, chamados internos e administração reversível de pessoas/canais.
- Anexos privados: 25 MiB por arquivo, 16 MiB para áudio e 1 MiB para figurinha. Reserva padrão de 500 MiB no disco existente; falta de espaço deve ser resolvida sem apagar dados sem autorização.
- Sem campanhas ou gravação pelo microfone. A importação antiga depende do histórico disponibilizado pelo WhatsApp e ocorre por lotes; não equivale a um backup completo do celular.
- Codecs não são convertidos. Há download como alternativa quando o navegador não reproduz um formato.
- Visualização única não é arquivada. Mídias registradas como aviso antes da atualização precisam ser reenviadas.
- Sem consulta a TPV, saldo ou dados do backend financeiro.
- Instância única com SQLite; crescimento de tráfego exige medir uso e, se necessário, migrar dados para banco e trabalhadores separados.
- Baileys é uma integração não oficial por dispositivo vinculado. Não equivale a homologação na WhatsApp Business Platform.

## Limpeza

A antiga demonstração não possuía banco: os dados eram gerados no JavaScript. A versão operacional começa sem aqueles registros e não importa o `localStorage` antigo. Não existe uma ação pública de apagar toda a base. Qualquer limpeza futura de dados reais deve identificar a instalação, fazer backup consistente e combinar a retenção antes da exclusão.
