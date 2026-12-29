# Atendimento compartilhado — Suporte BazePay

## Modelo de acesso

A equipe **Suporte BazePay** acompanha os grupos de sellers que o master vincular a ela. A autorização é consultada no servidor em cada operação. Ser dono do número conectado ou ter sido o responsável antigo pela conversa não substitui a participação atual na equipe para acessar um grupo compartilhado. A remoção da equipe retira esse acesso, preservando os registros e a propriedade da conexão.

Conversas privadas e grupos internos, de parceiros e fornecedores continuam nas regras anteriores. Compartilhar um grupo de seller não compartilha conversas privadas desse contato nem concede acesso administrativo. Integrações externas existentes não ganham automaticamente o alcance completo da equipe.

O master gerencia os integrantes e pode vincular vários grupos de sellers em uma operação. Os vínculos antigos de responsáveis e fontes permanecem registrados; eles deixam de determinar a fila e a produtividade dos grupos compartilhados.

## Fila e responsabilidade

A fila tem Todos os atendimentos, Aguardando atendimento, Meus atendimentos, Em atendimento pela equipe, Aguardando solução interna, Aguardando seller, Finalizados e Críticos. O atendimento tem identidade própria, separada do grupo e das conversas de cada número.

**Assumir atendimento** registra a pessoa e o horário. Dois pedidos concorrentes não podem assumir o mesmo atendimento. Enviar uma resposta pelo CRM assume o atendimento disponível e reserva o envio antes de chamar o WhatsApp. Outro operador não pode responder enquanto ele estiver reservado ou atribuído a outra pessoa.

Transferência e devolução à fila exigem justificativa e ficam no histórico. O master pode intervir de forma explícita. Um envio com resultado incerto exige conferência; o sistema não repete automaticamente uma resposta que pode ter chegado ao WhatsApp.

A primeira resposta não finaliza o atendimento. Ele pode seguir aguardando o seller ou uma solução interna. Resolver registra o resultado. Uma nova solicitação depois da resolução abre outro atendimento quando necessário; reabrir explicitamente mantém a identidade anterior e registra a reabertura.

## Tempos e autoria

Assumir ou mudar o estado não para a espera da primeira resposta. A medição distingue tempo até assumir, primeira resposta, resolução, espera do seller e espera interna, usando o expediente e os feriados configurados. Configuração ausente ou cobertura incompleta aparece como indisponível ou parcial.

Respostas feitas pelo CRM guardam o usuário autenticado e a mensagem exata. Para identificar uma resposta enviada diretamente pelo WhatsApp, o master precisa confirmar uma correspondência única entre a identidade recebida e o integrante. Nome exibido, responsável do grupo e dono do número não comprovam quem respondeu. Sem correspondência confiável, a resposta é registrada com autoria não identificada e não gera produtividade individual.

Disponibilidade é um estado operacional, não uma afirmação de que o celular está online. Redistribuição por indisponibilidade ou fim de expediente depende da política configurada e gera auditoria; não dispara mensagens aos sellers.

## Chamados e desenvolvimento

O chamado mantém autor, seller, grupo, atendimento e responsável pelo acompanhamento. Encaminhar um problema técnico para desenvolvimento não remove o gerente encarregado de acompanhar e retornar ao seller. O desenvolvedor continua recebendo somente o resumo técnico autorizado.

## Migração e validação

A migração é aditiva e precedida por backup consistente em produção. Mensagens, conversas, arquivos, chamados, configurações de SLA e conexões não são recriados. A migração não estima autoria nem gera produtividade retroativa para mensagens sem evidência.

Antes de voltar para um código anterior a esse modelo, avalie também as regras de autorização: um binário antigo desconhece a participação na equipe e suas revogações. Preservar tabelas não basta para reverter com segurança as permissões. Não restaure banco nem faça downgrade sem um procedimento específico.

## Validação desta entrega

A suíte consolidada local passou com **664 testes e zero falhas**. Os quatro cenários HTTP usam a aplicação real, SQLite, dois gerentes e adaptadores de teste: disputa concorrente pelo atendimento com um sucesso e um conflito; SSE com sinal vazio; transferência e acompanhamento do chamado; devolução, resolução, reabertura e nova solicitação; envios simultâneos bloqueados; eco antes da confirmação com autoria corrigida para o usuário real; revogação de downloads e histórico pendentes; API pessoal sem ampliação de escopo; push deduplicado e cancelado após remoção, com transporte somente em memória. Também há testes de backup v2, migração de pendências conhecidas, expediente, indisponibilidade e redistribuição.

O navegador lateral conferiu dois perfis simultâneos, cookies separados por host e o mesmo banco descartável. Bob assumiu e respondeu pelo número de Alice; o CRM manteve Bob como autor. Alice acompanhou a mesma solicitação com envio bloqueado. A transferência posterior para Alice atualizou o responsável e desativou o envio de Bob imediatamente. Foram observadas larguras de 320 e 390 px sem overflow horizontal, além da tela ampla. Nenhum erro foi capturado nos consoles consultados. Entre os dois processos locais, a atualização usou polling; a atualização imediata por SSE foi comprovada no teste HTTP de processo único.

O formulário de alteração consulta a versão atual ao abrir e mantém essa versão até salvar. Uma alteração concorrente posterior continua retornando conflito; o aplicativo não promove silenciosamente a versão nem repete a ação. A espera de uma nova pergunta no mesmo atendimento é exibida separadamente do tempo da primeira resposta já registrado.

Pendências de ativação: o master deve escolher os integrantes e os grupos de sellers que entram na equipe. As identidades para reconhecer respostas externas também exigem confirmação explícita. O QA não utilizou WhatsApp real, envio de push real ou aparelho físico. As guias e os servidores de teste foram encerrados, e o banco temporário foi removido.
