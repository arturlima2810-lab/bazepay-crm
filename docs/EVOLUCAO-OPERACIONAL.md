# Evolução da central operacional

## Base analisada

O CRM já possui autenticação e aprovação de gerentes, canais por responsável, conversas e arquivos privados, grupos por canal, protocolos e eventos imutáveis de chamados, tarefas, agenda, dashboards, atualização SSE, integração externa e Web Push. Esses contratos serão reaproveitados. As etapas abaixo ampliam essa base, sem substituir o banco ou reenviar mensagens.

Grupos de WhatsApp são atualmente armazenados como contatos e conversas por canal. A gestão operacional terá uma identidade canônica por identificador de grupo, preservando cada conversa, arquivo e vínculo anterior. Mensagens recebidas por números diferentes continuarão armazenadas na origem; a projeção de atendimento deduplicará a mesma mensagem do grupo.

O banco tem restrições para dois perfis, quatro estados de chamados e três prioridades. As extensões de desenvolvimento e fluxo serão aditivas, com tabelas complementares e compatibilidade com os campos legados. O acesso técnico terá autorização explícita e rotas restritas; não receberá permissão administrativa.

## Etapas e critérios de aceite

1. **Grupos e sellers:** classificação e vínculo explícitos, responsável/substituto, transferência auditada, identificação de pendências e deduplicação entre canais. Nenhum grupo descoberto será automaticamente tratado como seller.
2. **Monitoramento:** identificação da equipe, episódios reais, primeira resposta, decisões auditadas, SLA em horário útil, finais de semana/feriados e cobertura de sincronização. Política ainda não configurada ou dados insuficientes deverão aparecer como indisponíveis. Nova mensagem de um atendimento pendente não reinicia sua espera.
3. **Chamados e desenvolvimento:** origem autorizada em mensagem, categoria, prioridade e fluxo ampliados, prazo, evidências privadas e quadro técnico. O administrador selecionará o resumo técnico compartilhado; conversa completa e dados cadastrais não serão liberados ao desenvolvedor.
4. **Gestão:** indicadores clicáveis, comparação de carga e resultados sem ranking artificial, alertas internos deduplicados, histórico autorizado do seller e relatório interno persistente. Nenhum envio externo será ativado por esta entrega.

## Validação e publicação

Cada etapa requer testes de backend, autorização, idempotência, migração, falhas e interface. A validação usa banco descartável e dados explicitamente de teste. A produção permanece na versão anterior até a validação do conjunto. Instalação e notificações em aparelhos físicos não são comprovadas por testes de layout no navegador.

Migrações aditivas não apagam os dados atuais. O rollback do código preserva as tabelas complementares e os campos legados; não reverte ações realizadas por usuários. Antes de publicar, deve ser produzido backup consistente do SQLite e preservado o conjunto de arquivos e sessões no disco persistente. Uma restauração destrutiva exige procedimento e autorização próprios.

## Configuração operacional necessária

O administrador deverá classificar os grupos e vincular seus sellers, confirmar a equipe reconhecida nas mensagens e configurar o expediente, os feriados e os limites de SLA. Essas informações não serão inventadas a partir dos nomes das pessoas ou de grupos antigos. A medição começará com evidências disponíveis e será identificada como parcial quando a sincronização estiver incompleta.

## Resultado da implementação e validação

As quatro etapas foram implementadas em frontend, backend e tabelas complementares. O guia de uso é [CENTRAL-OPERACIONAL.md](CENTRAL-OPERACIONAL.md). A suíte consolidada local passou com **597 testes, zero falhas**. Os testes cobrem migração e backup SQLite/WAL, permissões atuais, deduplicação entre canais, SLA útil, âncora de resolução, chamado originado de mensagem, repetição após transferência, evidências privadas, falhas de quota e auditoria, encaminhamento técnico, alertas e relatório persistente.

Dois fluxos HTTP completos usam a aplicação real e um adaptador WhatsApp falso: múltiplos números no mesmo grupo, envio com eco antes da confirmação, primeira resposta, resolução, chamado, acesso técnico, reabertura do banco e sincronização parcial. A atribuição de um novo número ao responsável canônico também foi conferida na atividade, no bootstrap, nas permissões e na fila de push, sem enviar push real.

O QA no navegador lateral usou somente dados descartáveis. Foram conferidos o master, o gerente e o desenvolvedor, larguras de 320, 390 e 1440 pixels sem overflow horizontal, formulário de grupo, auditoria, histórico do seller, relatório e Kanban. A alteração técnica foi gravada e auditada. Após sair do desenvolvedor e entrar como gerente, o painel correto abriu imediatamente. O console consultado não trouxe erro capturado. A guia e o servidor locais foram encerrados e os dados temporários removidos.

Pendências operacionais: configuração real de grupos, sellers, equipe e expediente pelo master; indicação da pessoa que receberá o acesso técnico; validação com mensagens autorizadas dos números reais. Esta conferência não realizou instalação em aparelho físico nem envio de WhatsApp ou Web Push. O domínio próprio continua aguardando o usuário obter controle. Nenhum envio externo de relatório ou mensagem automática a seller foi habilitado.
