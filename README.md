# BazePay CRM de gerentes

CRM com backend próprio e conexão de WhatsApp por QR Code ou código de vinculação pelo número. A aplicação inicia vazia, sem os gerentes, contatos, conversas, respostas automáticas ou números financeiros da antiga demonstração.

O código da operação está separado do backend de pagamentos BazePay. Este projeto não apaga nem acessa transações, saldos ou cadastros da plataforma financeira.

## Fluxo de uso

1. O gerente abre `/cadastro`, informa nome e e-mail e define a própria senha. O cadastro fica disponível depois da criação do primeiro administrador.
2. A solicitação fica **aguardando aprovação**, sem sessão ou acesso ao painel e ao WhatsApp.
3. O administrador abre **Equipe → Solicitações de acesso** e libera individualmente o gerente.
4. Depois da liberação, o gerente entra com sua senha e usa seu canal próprio de WhatsApp. O administrador também pode cadastrar gerentes e canais pela área **Equipe**.
5. Abre **Conectar WhatsApp**. No celular: **WhatsApp → Dispositivos conectados → Conectar dispositivo**.
6. O titular lê o QR ou solicita o código em **Pelo número** e o digita no WhatsApp. O CRM acompanha o estado real da conexão. Novas mensagens individuais passam a alimentar contatos, conversas e funil; grupos ficam em Conversas. O gerente atende suas conversas; o administrador acompanha a equipe.

O endereço de cadastro pode ser compartilhado com os gerentes da operação. Cada nova solicitação começa pendente, sem contatos, mensagens ou tarefas dos demais usuários; não recebe permissão administrativa. A liberação exige uma ação de administrador. Após aprovada, a conta usa a agenda para criar os próprios compromissos e concluir as tarefas atribuídas. A conexão exige a confirmação do titular no próprio WhatsApp.

## Organização do painel master

O administrador entra no **Painel master** (aba **Admin** no celular), com atalhos para solicitações, pessoas ativas, conexões WhatsApp e tarefas. **Equipe** separa **Solicitações**, **Pessoas** e **WhatsApp**; as ações existentes de aprovação, criação, pausa e conexão continuam disponíveis nas seções correspondentes. Os resultados por responsável oferecem acesso ao dashboard e às conversas daquela pessoa.

Em **Conversas**, o master escolhe um responsável antes de visualizar qualquer atendimento. Trocar de pessoa fecha a conversa anterior e apresenta somente o trabalho atribuído à nova seleção. Os números mostram o nome do dono do WhatsApp. Transferir uma conversa muda o responsável pelo atendimento, preservando o dono do número, o identificador da conversa e seu histórico. O gerente continua limitado à própria operação; códigos e controles de conexão seguem as permissões do canal.

Para interromper novos cadastros, configure `CRM_REGISTRATION_ENABLED=false`; os acessos existentes continuam sujeitos às permissões e ao controle de ativação do administrador.

## Administradores master

O papel `admin`, apresentado como **Administrador master**, acompanha toda a operação e libera os cadastros de gerentes. O cadastro público nunca atribui esse papel.

Para provisionar administradores autorizados, o operador pode configurar `CRM_ADMIN_PROVISIONING` no ambiente privado do servidor. O JSON contém um `batchId` único, uma lista `admins` com `email`, `tokenHash` SHA-256 e `expiresAt`, e, opcionalmente, `renames` com `email` e `name`. Para contas novas, use `requireNew:true` em cada entrada: uma colisão com e-mail já cadastrado cancela todo o lote, sem promover a conta existente. Promover uma conta existente exige identificar e autorizar seu titular antes. Os tokens devem ser gerados com 32 bytes aleatórios; somente seus hashes entram na configuração. Nunca incluir os dados reais, tokens ou links em Git, logs ou exemplos públicos.

Cada lote é aplicado uma única vez, em transação. Uma conta existente recebe o papel administrativo preservando sua senha, identificadores, conversas e canais. Uma conta nova fica inativa até o titular abrir seu link privado `/#admin-invite=TOKEN`, informar o nome e definir uma senha. A ativação é individual, expira em até sete dias e não inicia uma sessão automaticamente. O titular entra depois pela tela de login. Se o e-mail já tinha conta, o link informa que deve usar sua senha existente e não permite substituí-la.

Para promover somente contas existentes já reconhecidas na operação, use `requireNew:false` e `approvedExistingOnly:true`: uma conta encontrada precisa estar ativa, aprovada e com a ativação inicial concluída. Cadastros pendentes ou pausados cancelam todo o lote; um e-mail ainda não cadastrado recebe o convite normal de primeiro acesso.

Links de ativação permitem definir o primeiro acesso: entregar cada um somente ao titular correspondente. Um lote aplicado não reativa contas nem troca senhas ao reiniciar o servidor. Renomear uma conta não desvincula seu WhatsApp.

Um lote rejeitado não aplica alterações parciais. Se já houver administrador ativo e aprovado e o rollback estiver concluído, a operação existente continua disponível; o log informa somente o motivo seguro, índices e contagens para corrigir o lote. Sem administrador utilizável, a inicialização é bloqueada.

As sessões ficam no servidor e podem ser restauradas depois de reiniciar. Desconectar deliberadamente exige vincular novamente. Conversas individuais e grupos ficam disponíveis em **Conversas**, com a identificação dos participantes nas mensagens de grupo. Tipos de mensagem ainda não suportados são identificados na conversa, sem conteúdos inventados.

Em **Equipe → Conectar WhatsApp**, o responsável pode escolher **QR Code** ou **Pelo número**. Pelo número, informa DDI e DDD, solicita o código e o digita no próprio WhatsApp em **Dispositivos conectados → Conectar dispositivo → Conectar com número de telefone**. O código de oito caracteres aparece no CRM; não é enviado por SMS. É possível alternar entre o CRM e o WhatsApp no mesmo celular. A janela local de exibição é limitada; após expirar, uma nova solicitação precisa ser feita pelo usuário. O provedor pode recusar ou expirar o código antes desse prazo. Solicitar ou consultar uma conexão já vinculada preserva sua sessão.

O atendimento usa uma conexão de eventos autenticada para atualizar mensagens, anexos e recibos assim que o servidor recebe alterações. A consulta a cada dez segundos permanece como alternativa durante falhas na conexão de eventos.

## Dashboard por responsável

O gerente vê sua identificação, seus números de WhatsApp e os indicadores da própria operação. O administrador master pode consultar a visão geral e selecionar um responsável para analisar seus contatos, funil, conversas aguardando resposta e tarefas. Os dados são os registros reais do CRM; não representam uma integração financeira.

O master administra a equipe, os acessos e todos os canais sem precisar conectar um WhatsApp próprio. A área **Conexões da equipe** identifica o responsável e o estado real de cada número. Para o gerente, a orientação de conexão se refere somente aos seus números de atendimento; a conexão é necessária para receber e enviar mensagens por aquele canal.

Conversas e contatos são atribuídos ao responsável atual pelo atendimento; tarefas usam o responsável da tarefa e números de WhatsApp usam o titular do canal. Transferir uma conversa muda o responsável pelos seus indicadores. Contatos são contados uma vez por identificador no recorte; grupos ficam separados dos indicadores comerciais. As permissões de leitura e alteração continuam validadas pelo servidor.

## Histórico das conversas

As mensagens recebidas e enviadas ficam salvas no banco do CRM e continuam disponíveis após recarregar ou reiniciar o serviço. **Carregar mensagens anteriores** abre páginas já salvas. **Buscar anteriores no WhatsApp** solicita um lote anterior de uma conversa conhecida. Em **Equipe → Sincronizar histórico**, o CRM solicita histórico para as conversas recentes já identificadas.

O celular deve estar conectado. O WhatsApp decide quais mensagens antigas disponibiliza: uma solicitação aceita não significa que todo o histórico foi recuperado. Sessões já vinculadas não recebem necessariamente a sincronização completa do primeiro pareamento. Novos pareamentos podem fornecer mais histórico, conforme a disponibilidade do aplicativo. Não é necessário desvincular uma sessão ativa para usar a busca incremental.

Ao restaurar uma sessão pareada, o CRM solicita uma sincronização limitada usando mensagens realmente conhecidas e consulta os grupos dos quais aquele número participa. Um grupo pode aparecer antes de suas mensagens antigas: a descoberta do grupo não cria conversas falsas, mensagens, datas ou avisos não lidos. **Sincronizar histórico** e **Buscar anteriores no WhatsApp** continuam disponíveis para novos lotes fornecidos pelo celular.

Os grupos mostram o assunto informado pelo WhatsApp e o remetente de cada mensagem. Eles ficam fora dos indicadores e das etapas comerciais do funil. Um recibo individual de participante não é apresentado como confirmação de leitura por todo o grupo. A integração não entra ou sai de grupos automaticamente e não reconstrói arquivos ou trechos ausentes do histórico.

As mensagens importadas mantêm a data original, não viram novas mensagens não lidas e são deduplicadas por ID do WhatsApp. Arquivos antigos ficam com **Carregar arquivo** e só são baixados quando solicitados, para preservar espaço. Falhas de disponibilidade não são substituídas por conteúdo reconstruído.

## Fotos, áudios e outros anexos

Novas mensagens podem trazer fotos, áudios, vídeos, documentos e figurinhas. Os arquivos ficam no disco privado do CRM; a leitura exige login e permissão sobre a conversa, inclusive para download. Áudios e vídeos têm controles de reprodução e opção de baixar o arquivo. A consulta periódica preserva os players existentes durante o atendimento.

Para enviar, abra uma conversa, clique em **Anexar**, selecione o arquivo e confira a prévia antes de **Enviar anexo**. O CRM não converte codecs: imagens JPEG/PNG/WebP, áudios, vídeos e figurinhas WebP precisam estar em formato compatível com o WhatsApp e o navegador. Outros formatos podem ser enviados como documento. Não há gravação pelo microfone nesta versão.

O limite é 25 MiB por arquivo, 16 MiB para áudio e 1 MiB para figurinha. A reserva local padrão para os anexos é 500 MiB; ao atingir o limite, a aplicação informa a falta de espaço e preserva os dados existentes. Mensagens de visualização única não são arquivadas. As mídias anteriores à atualização, registradas somente como aviso, precisam ser reenviadas para aparecer no CRM.

## Celular e instalação na tela de início

O CRM pode ser usado no navegador do celular e instalado como aplicativo web, com ícone e janela própria. Abra o endereço HTTPS publicado. No Android, use **Instalar aplicativo** quando o navegador oferecer essa opção, ou o menu do Chrome. No iPhone/iPad, abra no Safari e use **Compartilhar → Adicionar à Tela de Início**. O aplicativo instalado usa o mesmo servidor e as mesmas permissões; o aparelho pode solicitar login novamente.

As telas móveis incluem navegação inferior, conversa em tela inteira, retorno para a lista, formulários com rolagem, anexos e controles de mídia. O layout acompanha a área visível e as áreas seguras do aparelho. Validar também em um aparelho físico após a instalação, especialmente teclado, seletor de arquivos e reprodução de codecs do dispositivo.

A entrada e o cadastro usam os arquivos originais de marca e as fontes públicas do [site da BazePay](https://bazepay.com.br/). As fontes locais e suas licenças OFL estão em `brand/fonts`; a apresentação da entrada não depende de autenticação Google.

As funções do CRM dependem de conexão com a internet. A tela sem conexão informa a indisponibilidade e permite tentar novamente. O service worker guarda somente recursos públicos: não cria cópias offline de conversas, contatos, mídias, QR Code, credenciais ou respostas da API.

A versão pública da interface fica disponível em `GET /api/version` e na meta `crm-app-version` do HTML. Ela é calculada uma vez na inicialização com SHA-256 dos scripts, HTML, manifest, página offline e arquivos públicos de marca, ícones e fontes. O valor é reproduzível para os mesmos arquivos e não inclui banco, sessões, variáveis privadas ou dados de clientes. O endpoint e as páginas HTML usam `Cache-Control: no-store`, permitindo ao aplicativo identificar uma publicação nova.

Com conexão e o aplicativo aberto, novas versões são verificadas e aplicadas automaticamente. A troca da interface aguarda as operações em andamento terminarem, sem botão ou confirmação de atualização. O service worker recebe a mesma versão pública no arquivo servido, mantendo seu endereço estável em `/sw.js`.

## Compartilhamento do link

A página publica metadados Open Graph com a imagem original de compartilhamento da BazePay, incluindo o B tridimensional. A imagem JPEG fica disponível sem login; nenhum contato, conversa ou dado de usuário faz parte da prévia. O cadastro também pode ser compartilhado com `/cadastro?v=b2` para distinguir o novo link. Prévias já enviadas ou guardadas por outros aplicativos podem continuar exibindo a imagem anterior. Referências: [Open Graph](https://ogp.me/) e [imagens de compartilhamento da Meta](https://developers.facebook.com/documentation/sharing/webmasters/images).

## Notificações no celular

No aplicativo, abra **Minha conta → Notificações no celular** e toque em **Ativar notificações**. Quando o recurso estiver em preparação, aguarde a atualização automática com conexão à internet. Autorize o pedido do próprio navegador/sistema. No iPhone/iPad, use o aplicativo adicionado à Tela de Início em um sistema compatível com Web Push (iOS/iPadOS 16.4 ou posterior). A permissão exige um toque do usuário; o CRM não a concede automaticamente. Referência: [Web Push no iOS e iPadOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/).

O servidor envia um aviso genérico quando uma nova mensagem chega para o responsável pela conversa, mesmo quando o CRM não está aberto. Nome, telefone e conteúdo da mensagem não vão para a tela bloqueada. Histórico importado, mensagens repetidas e mensagens enviadas pela equipe não geram esse aviso. Ao tocar na notificação, o aplicativo abre; o acesso aos dados continua exigindo login.

O painel informa o estado **neste aparelho**, permite desativar os avisos e solicitar uma notificação de teste. A aceitação pelo serviço de push não confirma que o sistema exibiu o alerta: conexão, permissões, Foco/Não Perturbe, economia de bateria e encerramento forçado do navegador podem afetar a entrega. A validação final exige testar no celular autorizado, com o aplicativo fechado.

As inscrições e a fila de envio persistem no SQLite. As chaves privadas de envio são criadas uma vez no armazenamento privado do servidor e devem fazer parte do backup reservado; nunca vão ao Git, ao pacote de código ou à interface. Sair da conta no aparelho, pausar o usuário ou trocar sua senha revoga as inscrições correspondentes.

## Executar localmente

Requer Node.js 24 ou superior, um processo por instalação e armazenamento persistente.

```sh
npm ci --ignore-scripts
cp .env.example .env
npm run admin -- --email seu-email@empresa.com --name "Seu nome"
npm start
```

A criação do primeiro administrador pede senha no terminal com entrada oculta. Não há senha padrão, cadastro administrativo público ou credencial incluída no código. Abra `http://localhost:3000`. A URL configurada em `APP_ORIGIN` deve corresponder exatamente à URL aberta no navegador.

```sh
npm test
node --check app.js
```

Os testes usam bancos descartáveis e o adaptador de WhatsApp simulado. Não enviam mensagens reais nem vinculam contas.

## Hospedagem

GitHub Pages serve somente arquivos estáticos. O endereço antigo redireciona para [o CRM operacional](https://bazepay-crm-gerentes-ohpd.onrender.com/), que serve a interface e a API no mesmo domínio.

A publicação no Render é manual: após os testes do GitHub passarem, publicar o último commit de `main` pelo painel ou MCP e confirmar o deploy como `live`. O gatilho automático está desligado porque esta conexão não recebeu os eventos de atualização do repositório.

`render.yaml` prepara um serviço Node com disco de 1 GB, uma instância e publicação manual após os testes. Antes de aplicar, confirmar o workspace e os custos. O orçamento inicial de referência é US$ 7/mês de computação + US$ 0,25/mês do disco, sujeito a cobranças adicionais de uso e ao plano da conta. Fontes: [planos](https://render.com/docs/compute-plans), [preços](https://render.com/pricing.md), [discos](https://render.com/docs/disks).

No Render, a aplicação usa automaticamente sua URL HTTPS fornecida pela plataforma. Para domínio próprio, preencher `APP_ORIGIN` com a URL definitiva. O primeiro administrador pode criar seu acesso pelo link privado `/#setup=TOKEN`, usando o segredo `CRM_SETUP_TOKEN` configurado no ambiente. O token é removido do endereço assim que a página abre e deixa de permitir novos administradores depois do primeiro cadastro. Nunca compartilhar esse link publicamente. A criação pelo Shell continua disponível como alternativa. Fazer um teste real de QR, recebimento e resposta com um número e destinatário autorizados antes de liberar a equipe.

O Dockerfile é uma alternativa para servidor próprio. Monte um volume persistente em `/var/data`, com permissão para o usuário `node` (UID 1000), e configure `APP_ORIGIN`. O serviço precisa de HTTPS por proxy reverso em produção. Não usar um filesystem efêmero: ele perderia o banco e as sessões a cada redeploy.

## Dados e operação

- Banco: `CRM_DB_PATH`, padrão `./var/crm.sqlite`.
- Sessões dos dispositivos: `WA_AUTH_DIR`, padrão `./var/whatsapp`.
- Anexos: `CRM_MEDIA_DIR`, padrão `media` ao lado do banco; no Render, `/var/data/media`.
- Reserva de anexos: `CRM_MEDIA_QUOTA_BYTES`, padrão `524288000` (500 MiB), dentro do disco já contratado.
- `var/`, backups, `.env`, bancos e credenciais são ignorados pelo Git e pelo build Docker.
- Autorização é validada no servidor; alterar o navegador não permite assumir o papel de outro gerente.
- Todas as mensagens de saída exigem ação do usuário. Não há robô de resposta nem campanha automática.
- O painel não apresenta TPV como se houvesse integração financeira; volume declarado de um lead é um dado comercial distinto.
- A atualização da interface ocorre por consulta periódica. A conexão do WhatsApp permanece no processo do servidor.

Baileys implementa o protocolo de dispositivos vinculados e não é a API oficial da Meta. Mudanças do WhatsApp podem exigir atualização, reconexão ou impedir um número de conectar. Não há garantia contra restrição da conta. Um desafio de passkey não suportado deve ser exibido como erro, sem contornar a proteção. Referências: [projeto Baileys](https://github.com/WhiskeySockets/Baileys), [documentação](https://baileys.wiki).

Para backup, recuperação e limites da primeira versão, leia [Operação](docs/OPERACAO.md).
