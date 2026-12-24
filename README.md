# BazePay CRM de gerentes

CRM com backend próprio e conexão de WhatsApp por QR Code. A aplicação inicia vazia, sem os gerentes, contatos, conversas, respostas automáticas ou números financeiros da antiga demonstração.

O código da operação está separado do backend de pagamentos BazePay. Este projeto não apaga nem acessa transações, saldos ou cadastros da plataforma financeira.

## Fluxo de uso

1. Administrador entra com e-mail e senha e cadastra os outros gerentes, se necessário.
2. Cria um canal de WhatsApp atribuído a um gerente ou ao próprio administrador.
3. Abre **Conectar WhatsApp**. No celular: **WhatsApp → Dispositivos conectados → Conectar dispositivo**.
4. O titular lê o QR e o CRM acompanha o estado real da conexão.
5. Novas mensagens individuais passam a alimentar contatos, conversas e funil. O gerente atende suas conversas; o administrador acompanha a equipe.

As sessões ficam no servidor e podem ser restauradas depois de reiniciar. Desconectar deliberadamente exige vincular novamente. O produto não importa todo o histórico antigo automaticamente, não atende grupos e não implementa envio de mídia nesta primeira versão. Tipos de mensagem ainda não suportados são identificados na conversa, sem anexos ou conteúdos inventados.

## Executar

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

`render.yaml` prepara um serviço Node com disco de 1 GB, uma instância e deploy depois dos testes. Antes de aplicar, confirmar o workspace e os custos. O orçamento inicial de referência é US$ 7/mês de computação + US$ 0,25/mês do disco, sujeito a cobranças adicionais de uso e ao plano da conta. Fontes: [planos](https://render.com/docs/compute-plans), [preços](https://render.com/pricing.md), [discos](https://render.com/docs/disks).

No Render, a aplicação usa automaticamente sua URL HTTPS fornecida pela plataforma. Para domínio próprio, preencher `APP_ORIGIN` com a URL definitiva. O primeiro administrador pode criar seu acesso pelo link privado `/#setup=TOKEN`, usando o segredo `CRM_SETUP_TOKEN` configurado no ambiente. O token é removido do endereço assim que a página abre e deixa de permitir novos administradores depois do primeiro cadastro. Nunca compartilhar esse link publicamente. A criação pelo Shell continua disponível como alternativa. Fazer um teste real de QR, recebimento e resposta com um número e destinatário autorizados antes de liberar a equipe.

O Dockerfile é uma alternativa para servidor próprio. Monte um volume persistente em `/var/data`, com permissão para o usuário `node` (UID 1000), e configure `APP_ORIGIN`. O serviço precisa de HTTPS por proxy reverso em produção. Não usar um filesystem efêmero: ele perderia o banco e as sessões a cada redeploy.

## Dados e operação

- Banco: `CRM_DB_PATH`, padrão `./var/crm.sqlite`.
- Sessões dos dispositivos: `WA_AUTH_DIR`, padrão `./var/whatsapp`.
- `var/`, backups, `.env`, bancos e credenciais são ignorados pelo Git e pelo build Docker.
- Autorização é validada no servidor; alterar o navegador não permite assumir o papel de outro gerente.
- Todas as mensagens de saída exigem ação do usuário. Não há robô de resposta nem campanha automática.
- O painel não apresenta TPV como se houvesse integração financeira; volume declarado de um lead é um dado comercial distinto.
- A atualização da interface ocorre por consulta periódica. A conexão do WhatsApp permanece no processo do servidor.

Baileys implementa o protocolo de dispositivos vinculados e não é a API oficial da Meta. Mudanças do WhatsApp podem exigir atualização, reconexão ou impedir um número de conectar. Não há garantia contra restrição da conta. Um desafio de passkey não suportado deve ser exibido como erro, sem contornar a proteção. Referências: [projeto Baileys](https://github.com/WhiskeySockets/Baileys), [documentação](https://baileys.wiki).

Para backup, recuperação e limites da primeira versão, leia [Operação](docs/OPERACAO.md).
