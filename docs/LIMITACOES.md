# Limitações

## Render gratuito

| Recurso | Impacto |
|---|---|
| Web Service Free | A instância pode dormir após 15 minutos sem tráfego de entrada. Enquanto ela está parada, o cron local e a conexão do WhatsApp também ficam parados |
| Disco efêmero | Suspensão por inatividade, reinício e redeploy podem descartar dados mantidos localmente, como um banco SQLite |
| Disco persistente | Disponível para serviços pagos compatíveis |
| Cron Jobs | Há cobrança mínima mensal e o job não pode acessar disco persistente |
| Postgres Free e Key Value Free | O Postgres Free expira após 30 dias e o Key Value Free não persiste em disco. Migrar o banco não resolveria a suspensão do processo |
| Cotas do workspace | Horas gratuitas são compartilhadas e exceder cotas pode ocasionar suspensão |

O workflow de keep-alive e um monitor externo descritos em [Deploy](DEPLOY.md) reduzem a suspensão por inatividade, mas não eliminam as demais limitações e consomem as 750 horas mensais do workspace.

O Supabase conserva as configurações, as reservas, o histórico e a sessão cifrada fora do disco efêmero. O cron interno executa apenas enquanto o serviço estiver acordado. Se o serviço voltar dentro da janela, pode tentar o envio do dia. Se voltar após o encerramento, registra uma janela perdida quando houver informações suficientes no banco. Uma agenda com disponibilidade contínua exige um host que permaneça ligado. [Supabase](SUPABASE.md) · [Render Free](https://render.com/docs/free)

[Plano Free](https://render.com/docs/free) · [Discos](https://render.com/docs/disks) · [Cron Jobs](https://render.com/docs/cronjobs)

## Alternativas examinadas

- **Cloudflare Workers e D1** oferecem cotas gratuitas e recursos para agendamento, mas usam outro runtime. Integrar o armazenamento remoto e manter a sessão Baileys exigiria adaptação e validação. [D1](https://developers.cloudflare.com/d1/platform/pricing/) · [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- **GitHub Actions** pode iniciar jobs por agenda, sujeitos a atrasos e desativação por inatividade em repositórios públicos. Um job agendado não substitui a sessão contínua do WhatsApp nem o volume do serviço. [GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
- **Host existente sempre ligado** pode executar o Docker Compose com volume local. É a opção compatível com a arquitetura quando já há uma máquina disponível.
- **Render Workflows** cobra computação e pode usar um Cron Job como gatilho agendado. [Render Workflows](https://render.com/docs/workflows)

Nenhuma dessas alternativas foi validada como hospedagem gratuita e autônoma de ponta a ponta para o projeto.

## WhatsApp, IA e envio

- O Baileys é um cliente não oficial. Mudanças do WhatsApp podem exigir atualização, novo pareamento ou interromper o serviço. A plataforma pode restringir contas. [Termos do WhatsApp](https://www.whatsapp.com/legal/terms-of-service)
- O aplicativo atende a um contato salvo por vez. Um LID sem vínculo confirmado interrompe a tentativa. Recuperar o socket com o mesmo banco não prova recuperação de uma sessão após perder o disco.
- O recibo de leitura pode estar desativado ou não chegar enquanto o serviço estiver desconectado. Um resultado incerto não gera reenvio automático.
- A IA pode falhar, atingir limite ou repetir uma ideia apesar dos filtros. O catálogo de reserva é finito. Modelos e disponibilidade da API podem mudar.
- O backup máximo tem 24 MiB de SQLite. Restaurar uma cópia antiga pode deixar de fora reservas de dias recentes. Confira o histórico antes de reativar qualquer rotina. O webhook é opcional, depende do processo e do destino e ainda precisa de validação externa.
