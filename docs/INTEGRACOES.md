# Integrações do BazePay CRM

## Onde configurar

No computador, abra **Conexões → Integrações**. No celular, abra **Mais → Conexões → Integrações**. A barra inferior mantém quatro áreas fixas: **Admin** (ou **Painel**, para o gerente), **Conversas**, **Funil** e **Agenda**. **Mais** reúne **Equipe**, **Conexões** e **Chamados**.

Somente administradores master ativos, aprovados e com acesso configurado podem gerenciar integrações. Gerentes usam **Conexões → WhatsApp** para os próprios números; não têm acesso às chaves ou às configurações da API. **Equipe** mantém as seções **Solicitações** e **Pessoas**, incluindo os dashboards individuais.

Em **Nova integração**, informe o nome da aplicação, escolha **Toda a equipe** ou um responsável e marque somente as permissões necessárias. O webhook é opcional: cadastrar uma integração não envia eventos para um destino que não foi informado e ativado.

## Chaves e disponibilidade

A chave da API vale por **90 dias**. Ela é exibida integralmente somente ao criar a integração ou usar **Renovar chave**. O segredo de assinatura do webhook também aparece somente na criação ou na renovação do próprio segredo. Copie cada credencial para o servidor do sistema que vai integrar; não publique em sites, código cliente, URLs, capturas de tela ou repositórios. A lista mostra apenas o prefixo da chave, sua validade e a situação do acesso.

- **Renovar chave** invalida imediatamente a chave anterior e inicia uma nova validade de 90 dias. Não altera o segredo do webhook.
- **Renovar segredo do webhook** invalida o segredo anterior para as próximas entregas e cancela entregas pendentes da configuração anterior. Não altera a chave da API.
- **Desativar** revoga o uso da API e do webhook da integração e cancela suas entregas pendentes. Uma requisição que já tenha chegado ao sistema destinatário não pode ser desfeita.
- A integração fica indisponível se a chave expirar ou se o administrador que a criou deixar de estar ativo, aprovado, configurado e com papel de administrador. Quando há um responsável específico, ele também precisa continuar ativo, aprovado, configurado e não removido.
- Outros masters autorizados podem gerenciar a integração, mas isso não troca automaticamente o administrador ao qual ela foi vinculada na criação.

Há um limite de **20 integrações** cadastradas. Os limites de requisições são de **120 por minuto por chave** e **600 por minuto por endereço de origem**. Ao receber `429`, aguarde antes de repetir.

## API para sistemas externos

Endereço base:

```text
https://bazepay-crm-gerentes-ohpd.onrender.com/api/integrations/v1
```

Envie a chave no cabeçalho, usando uma credencial real somente no servidor autorizado:

```http
Authorization: Bearer SUA_CHAVE
Accept: application/json
```

Esta API usa a chave de integração, sem depender do cookie de login do painel. Não é uma API pública para acesso anônimo nem uma configuração de CORS para aplicações de terceiros no navegador. Uma requisição com `Origin` diferente do CRM é recusada. Operações de escrita exigem `Content-Type: application/json`.

| Operação | Permissão | Dados e escopo |
| --- | --- | --- |
| `GET /contacts` | `contacts:read` | Contatos com conversa vinculada; ID, nome, telefone, tipo, etapa e data de cadastro. Em um recorte individual, considera as conversas atualmente atribuídas ao responsável. Grupos não recebem telefone fictício. |
| `GET /conversations` | `conversations:read` | IDs, contato, canal, responsável atual, não lidas e datas das últimas mensagens. Não retorna texto ou anexos. |
| `GET /tasks` | `tasks:read` | Tarefas e seus responsáveis, títulos, prazos e conclusão. |
| `GET /tickets` | `tickets:read` | Protocolo, IDs, status, prioridade, departamento e datas. No recorte individual, considera quem abriu o chamado; não retorna descrição ou comentários. |
| `GET /managers` | Qualquer permissão cadastrada | IDs e nomes de pessoas aprovadas e não removidas, limitados ao recorte da integração. Não retorna e-mails ou credenciais. |
| `POST /tasks` | `tasks:write` | Cria uma tarefa para um responsável autorizado, com identificador idempotente. |

As permissões de consulta não concedem escrita. A única escrita disponível nesta versão da API externa é **criar tarefas**; ela não envia mensagens de WhatsApp, aprova pessoas ou altera etapas comerciais.

### Paginação

As consultas retornam:

```json
{"items": [], "nextCursor": null}
```

O padrão é 50 itens por página; `limit` aceita de 1 a **100**. Se `nextCursor` não for `null`, use seu valor na próxima consulta ao mesmo recurso e mantenha os mesmos filtros de acesso:

```http
GET /api/integrations/v1/contacts?limit=50&cursor=ID_DA_PROXIMA_PAGINA
```

O cursor é um ID UUID retornado pelo servidor, não uma data. A paginação não representa uma fotografia imutável: atribuições e registros podem mudar entre consultas.

### Criar tarefa com segurança contra duplicatas

```http
POST /api/integrations/v1/tasks
Authorization: Bearer SUA_CHAVE
Content-Type: application/json
```

```json
{
  "managerId": "11111111-1111-4111-8111-111111111111",
  "title": "Conferir solicitação do seller",
  "dueAt": "2027-01-15T12:00:00.000Z",
  "clientRequestId": "22222222-2222-4222-8222-222222222222"
}
```

Os IDs acima são exemplos. Obtenha o responsável autorizado em `GET /managers`; ele precisa estar disponível. Em uma integração individual, `managerId` pode ser omitido e será o responsável configurado; se informado, deve ser o mesmo. Para **Toda a equipe**, informe o responsável explicitamente.

Gere um UUID novo para cada tarefa pretendida. Se a resposta se perder, repita **o mesmo UUID e os mesmos dados**: a primeira criação responde `201`; uma repetição válida responde `200` com a mesma tarefa. Reutilizar o UUID com dados diferentes responde `409 IDEMPOTENCY_CONFLICT`. O retorno é `{"task": {...}}`.

### Erros

Os erros usam `{"error":{"code":"CODIGO","message":"Descrição"}}`. Os principais casos são `401` para chave inválida ou indisponível, `403` para permissão insuficiente, `400` para dados ou paginação inválidos, `409` para conflito idempotente e `429` para limite de requisições. Trate o erro antes de repetir; não gere outro UUID automaticamente para uma criação cuja resposta foi perdida.

## Webhooks

Cadastre um endereço **HTTPS público na porta 443**, sem credenciais na URL ou fragmento. Destinos locais, privados e especiais são bloqueados; os endereços resolvidos por DNS são conferidos a cada entrega. Redirecionamentos não são seguidos. Selecione os eventos e ative o webhook para começar a receber novas ocorrências.

| Evento | Ocorrência |
| --- | --- |
| `message.received` | Nova mensagem recebida, sem reemitir o histórico importado. |
| `contact.created` | Contato criado. |
| `contact.updated` | Contato atualizado. |
| `task.created` | Tarefa criada. |
| `task.updated` | Tarefa atualizada. |
| `ticket.created` | Chamado criado. |
| `ticket.updated` | Chamado atualizado. |

O corpo tem `id`, `type`, `createdAt` e `data`. Os campos de `data` variam conforme o evento: incluem identificadores e informações de situação, etapa, prioridade ou datas. **Não incluem texto de conversas, anexos, nomes ou telefones de sellers, descrições ou comentários de chamados.** Uma integração individual recebe somente eventos do responsável configurado; o escopo é conferido novamente antes do envio, inclusive após uma transferência.

Os cabeçalhos enviados são:

```text
X-BazePay-Event-Id: ID_DO_EVENTO
X-BazePay-Timestamp: TIMESTAMP_EM_SEGUNDOS
X-BazePay-Signature: sha256=ASSINATURA_HEXADECIMAL
```

A assinatura é HMAC-SHA256, usando o segredo do webhook sobre a sequência UTF-8 `timestamp.corpo_original`. Valide com uma biblioteca estabelecida, preservando os bytes originais do corpo; não serialize novamente o JSON antes da verificação. Confira também a idade do timestamp e deduplique pelo ID do evento. Uma nova tentativa pode ter outro timestamp e outra assinatura, mantendo o ID do evento.

Responda com HTTP `2xx` após aceitar o evento. O CRM faz no máximo **cinco tentativas totais por entrega**, com novas tentativas espaçadas para falhas temporárias. A maioria dos erros HTTP `4xx` encerra a entrega; `408`, `425` e `429` podem ser repetidos. Não há promessa de entrega ilimitada, reprocessamento de todo o passado ou processamento exatamente uma vez pelo destinatário.

Alterar destino, eventos, permissões, responsável ou ativação cancela as entregas pendentes da configuração anterior. A renovação do segredo também cancela essas entregas. Uma chave de API renovada não troca o segredo do webhook.

Em **Entregas do webhook**, acompanhe situação, número de tentativas, HTTP retornado e eventual próxima tentativa. A consulta mostra até 50 registros recentes; o histórico de entregas encerradas tem retenção limitada. Há também limite de 1.000 entregas pendentes/em envio por integração. Falhas não devem ser interpretadas como confirmação de recebimento pelo sistema externo.

## Situação de uso

Este guia descreve o contrato implementado. Nenhum destino real foi configurado e nenhuma chave foi criada em produção para a elaboração desta documentação. Para começar a usar, um master deve criar a integração e o responsável pelo sistema externo deve configurar e validar o destino autorizado. Este documento não comprova uma publicação, um teste em produção ou a entrega de um evento real.
