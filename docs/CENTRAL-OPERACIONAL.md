# Central operacional BazePay

Para os grupos atendidos por todos os gerentes, use o modelo descrito em [ATENDIMENTO-COMPARTILHADO.md](ATENDIMENTO-COMPARTILHADO.md). A responsabilidade passa a ser do atendimento, e não de uma carteira individual. A organização antiga permanece disponível para os grupos que ainda não foram vinculados à equipe; conversas privadas e demais tipos de grupo preservam as permissões anteriores.

## Primeiro uso pelo master

1. Abra **Operação → Grupos**. Grupos descobertos começam como **Não classificado**, sem vínculo comercial presumido. O mesmo identificador de grupo tem uma ficha, mesmo quando vários números o acompanham. As conversas de cada número continuam preservadas.
2. Em **Organizar grupo**, escolha Seller, Interno, Parceiro ou Fornecedor. Para Seller, selecione o contato individual correspondente. Defina responsável, substituto e prioridade. Transferir o responsável atualiza a atribuição das conversas vinculadas, sem transferir a propriedade dos números ou desconectá-los. Alterações ficam no histórico.
3. Em **Expediente e SLA**, confirme dias, horário, feriados, região de horário da operação e números adicionais da equipe. Identidades LID já conhecidas podem ser mantidas. Os números reconhecidos precisam corresponder às identidades recebidas do WhatsApp; não se deduz a equipe pelo nome exibido.
4. Confirme os limites de SLA: até 5 minutos normal, acima de 5 atenção, a partir de 10 atrasado, a partir de 15 crítico e acima de 30 alerta ao administrador. Os valores são configuráveis e precisam ser crescentes. O relógio conta somente o expediente configurado.

O substituto acompanha a ficha autorizada; essa indicação, sozinha, não libera conversas de outro responsável. O master pode transferir a responsabilidade para ele quando necessário. Remover uma pessoa da equipe também preserva e transfere seus vínculos operacionais conforme o substituto escolhido.

## Monitoramento e decisões

**Monitoramento** apresenta seller, grupo, responsável, prioridade, mensagem relevante, início da espera, tempo útil, última interação, chamados vinculados e cobertura. A primeira mensagem pendente inicia a espera. Complementos não reiniciam o relógio. Uma resposta confirmada da equipe registra primeira resposta; resolver o atendimento é uma decisão separada.

**Marcar resolvido** e **Sem necessidade de resposta** exigem justificativa e registram autor e data. A decisão se aplica à mensagem e ao atendimento correspondentes; resolver um atendimento antigo não fecha uma solicitação posterior. Reações, notas internas, mensagens repetidas e histórico importado não criam novos atendimentos medidos.

Medição não configurada, identidade desconhecida, desconexão ou sincronização incompleta aparecem como cobertura parcial. Os indicadores refletem os registros disponíveis e não comprovam a importação integral do WhatsApp. Conversas individuais, grupos de sellers e grupos internos permanecem separados.

## Chamados e evidências

Na conversa ou no monitoramento, **Abrir chamado** usa a mensagem autorizada como origem. Seller vinculado, grupo, responsável e horário vêm do servidor. O protocolo não duplica quando o mesmo pedido é repetido. Após transferência da conversa, o autor conserva o chamado e as evidências já compartilhadas, sem receber novo acesso à conversa.

Categorias: Problemas técnicos, Pagamentos, Saques, Integrações, API e webhooks, Cadastro e aprovação, Financeiro, Compliance e Outros. Prioridades: Baixa, Normal, Alta, Urgente e Crítica. O fluxo passa por Aberto, Em triagem, Encaminhado ao responsável, Em desenvolvimento, Aguardando terceiro, Aguardando seller, Em validação, Resolvido e Encerrado. Resolução é obrigatória ao finalizar. Reaberturas, alterações e comentários ficam auditados.

Anexos usam o armazenamento privado existente, com limite de 25 MiB por arquivo e quota compartilhada de mídia. São baixados após autenticação e autorização no chamado. Upload inválido ou repetição conflitante não grava novos arquivos. Evidência de visualização única não pode ser copiada. Não inclua senha, token, dados de cartão ou credenciais em comentários e anexos.

## Desenvolvimento

O master habilita **Acesso de desenvolvimento** numa pessoa aprovada que não tenha números, atendimentos, pendências, grupos ou integrações operacionais sob sua responsabilidade. A alteração encerra sessões existentes; a pessoa entra novamente com sua senha. Não há concessão automática por cadastro público.

O master encaminha um problema com **resumo técnico autorizado**, gravidade, prazo e desenvolvedor. Pode agrupar vários chamados no mesmo problema. O quadro mostra Pendências, Em análise, Em desenvolvimento, Em testes, Aguardando validação e Finalizados. Quantidade de sellers afetados e recorrência vêm dos chamados vinculados, sem números estimados.

O desenvolvedor vê somente problemas atribuídos e seus comentários técnicos. Não recebe conversa completa, telefone do seller, chamado original ou painel master. Pode atualizar o andamento e enviar para validação; a finalização cabe ao administrador. O resumo técnico é uma seleção explícita do master: revise o texto antes de compartilhá-lo.

## Desempenho, histórico e alertas

Os indicadores do master abrem os registros que os compõem. Sellers são únicos no vínculo; grupos e fontes de WhatsApp têm contagens distintas. **Desempenho** e o painel individual mostram carga, respostas, média/mediana de primeira resposta, resolução, SLA, atrasos, chamados, reaberturas e tarefas. A comparação informa volume e pendências de alta complexidade; não cria ranking artificial de produtividade. Tempos sem observações suficientes aparecem indisponíveis.

**Histórico do seller** reúne ficha autorizada, grupos, atendimentos, chamados, tarefas vinculadas, observações e linha do tempo. Gerentes só recebem registros do próprio escopo; observações privadas de outro gerente não são abertas pela simples troca de substituto.

**Alertas** reúne desconexões, sincronização incompleta, espera crítica, prazos vencidos, grupos sem responsável, excesso de pendências e problemas recorrentes. A mesma ocorrência não é duplicada; marcar ciência é individual. Se a condição se resolver e reaparecer, uma nova ocorrência pode ser apresentada. Destinatários e horário silencioso se aplicam à elegibilidade dos avisos internos; não ativam envio por WhatsApp, e-mail ou SMS.

## Relatório executivo

O master configura horário, destinatários internos e dias de expediente. Após o horário escolhido em um dia útil, o servidor registra um relatório interno do dia, com cobertura e horário de geração. A consulta por calendário recupera os relatórios efetivamente gerados; uma prévia atual é identificada como prévia. Não se inventam relatórios de dias em que o serviço não os gerou.

O relatório inclui atendimentos, pendências, sellers sem resposta, problemas resolvidos e críticos, equipe, desenvolvimento e prioridades seguintes. A entrega externa permanece desativada. Os dados continuam protegidos pelo acesso master.

## Banco, backup e rollback

A primeira inicialização desta evolução em produção faz **VACUUM INTO** para criar um backup SQLite consistente, verifica a quantidade de usuários, contatos, conversas, mensagens e chamados e aplica permissão 0600 antes das novas migrações. O arquivo permanece na pasta privada `backups` ao lado do banco. Falha nessa verificação interrompe a inicialização. O marcador de migração é gravado atomicamente com as tabelas complementares.

As extensões são aditivas; os campos legados dos chamados continuam compatíveis. Reverter o código preserva as tabelas complementares e os dados nelas registrados. Esse rollback não desfaz ações dos usuários, transferências ou chamadas externas. O backup SQLite não contém os arquivos de mídia nem substitui o backup privado das sessões e chaves de Web Push: preserve também esse conjunto, conforme **OPERACAO.md**. Não restaure por cima da produção sem procedimento e autorização próprios.
