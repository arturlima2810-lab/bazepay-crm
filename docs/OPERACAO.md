# Operação

## Antes de liberar a equipe

- Publicar somente o código; nunca incluir `.env`, QR Code, banco ou sessão do WhatsApp no Git.
- Usar HTTPS e o `APP_ORIGIN` correto; conferir `/healthz` e testar o login.
- Criar o primeiro administrador pelo terminal. Entregar senhas iniciais dos gerentes por canal privado e pedir que alterem a senha ao entrar.
- Vincular um WhatsApp com autorização do titular. Conferir no celular a lista de dispositivos vinculados.
- Testar recebimento e uma resposta com destinatário autorizado. Conferir a conversa após reiniciar o serviço.
- Testar um gerente tentando abrir uma conversa de outro gerente: o servidor deve recusar.

## Persistência e backup

SQLite usa WAL. Mantenha um único processo do CRM e um volume local persistente. Não executar duas instâncias sobre os mesmos arquivos, nem colocar a base em pasta de sincronização ou compartilhamento de rede.

```sh
npm run backup -- /pasta-privada/crm-2026-12-24.sqlite
```

O comando usa a API de backup SQLite e exige destino novo. Guarde cópia fora do servidor, em armazenamento privado. O backup inclui contatos, mensagens, usuários e dados administrativos; não compartilhar como um arquivo comum.

Para restaurar, pare o serviço, preserve uma cópia da base atual, restaure o backup no caminho `CRM_DB_PATH` e remova somente os arquivos WAL/SHM pertencentes à base substituída. Corrija as permissões e reinicie. Ensaiar a restauração em outro diretório antes de usar em produção.

Os bancos de autenticação dos dispositivos em `WA_AUTH_DIR` também são sensíveis. Para copiá-los, pare o processo antes ou use a API de backup SQLite para cada arquivo. O backup de contatos não substitui esse backup de sessões. Se uma sessão for perdida, o titular pode conectar novamente pelo QR; uma restauração antiga pode exigir novo pareamento.

## Conexão do WhatsApp

- **QR disponível:** o titular deve escanear o código dentro do CRM autenticado. O QR expira e é atualizado.
- **Conectando:** aguardar a atualização. Não criar repetidamente canais para o mesmo número.
- **Conectado:** o estado vem do socket real. Isso não garante que toda mensagem enviada já tenha sido entregue.
- **Desconectado/erro:** conferir internet, dispositivos do celular e a mensagem no CRM. Alguns erros exigem gerar outro QR.
- **Envio desconhecido:** a comunicação caiu após iniciar o envio. Verificar a conversa no celular antes de enviar novamente; a aplicação não repete automaticamente uma mensagem com resultado incerto.

O recibo de entrega do protocolo do WhatsApp pode acontecer antes de o aplicativo concluir sua gravação. Este MVP não promete entrega exatamente uma vez de ponta a ponta. A aplicação deduplica IDs de mensagens conhecidos e mantém a intenção de envio, mas a validação com um número real continua obrigatória.

## Limites desta primeira versão

- Atendimento individual por texto, notas internas, funil, tarefas e administração de gerentes/canais.
- Sem grupos, envio de anexos, campanhas ou importação completa do histórico.
- Sem consulta a TPV, saldo ou dados do backend financeiro.
- Instância única com SQLite; crescimento de tráfego exige medir uso e, se necessário, migrar dados para banco e trabalhadores separados.
- Baileys é uma integração não oficial por dispositivo vinculado. Não equivale a homologação na WhatsApp Business Platform.

## Limpeza

A antiga demonstração não possuía banco: os dados eram gerados no JavaScript. A versão operacional começa sem aqueles registros e não importa o `localStorage` antigo. Não existe uma ação pública de apagar toda a base. Qualquer limpeza futura de dados reais deve identificar a instalação, fazer backup consistente e combinar a retenção antes da exclusão.
