# Deploy

## Serviço existente

O [BomDiaIA](https://bomdiaia.onrender.com) é um Web Service gratuito no workspace **My Workspace**. Ele compila o `Dockerfile` da branch `main`, usa deploy manual, expõe `/healthz` e armazena os dados e a sessão cifrada do Baileys no Supabase PostgreSQL.

| Configuração de hospedagem | Valor esperado |
|---|---|
| Plano e runtime | Free, Docker |
| Branch atual | `main` |
| Health check | `/healthz` |
| Escuta no contêiner | `0.0.0.0`, porta configurada pelo serviço |
| Diretório de dados | `/app/data` |
| Modos operacionais | Validação com a agenda bloqueada ou real com ativação no painel |
| Cookies | `SECURE_COOKIE=true` |

Cadastre os valores de `ADMIN_PASSWORD`, `DATA_KEY` e `GROQ_API_KEY` na área **Environment** do próprio serviço. Confirme a presença das chaves sem imprimir seus valores. A integração diz respeito apenas ao serviço `bomdiaia`.

## Manter o serviço acordado

O Render Free suspende a instância após 15 minutos sem tráfego de entrada. O workflow [`.github/workflows/keepalive.yml`](../.github/workflows/keepalive.yml), ativo na `main`, consulta `/healthz` a cada cinco minutos e mantém o processo e a conexão com o banco ativos. O endpoint executa uma leitura no banco, o que também evita a pausa por inatividade do Supabase.

- O agendador do GitHub Actions é best-effort: execuções podem atrasar. O workflow é desativado após 60 dias sem atividade no repositório público; reative-o ou faça um commit periódico.
- Para redundância, configure um monitor externo gratuito, como o cron-job.org a cada cinco minutos ou o UptimeRobot, apontando para `https://bomdiaia.onrender.com/healthz`.
- Cada hora acordada consome as 750 horas mensais do workspace. O cron `*/5 0-2,8-23 * * *` em UTC cobre 05:00–23:59 em Fortaleza (UTC-3) e usa cerca de 589 horas em um mês de 31 dias; fora da janela, o serviço dorme e a primeira visita pode levar cerca de um minuto. Vinte e quatro horas por dia usariam 744 horas em um mês de 31 dias, perto do limite; se ele for atingido, o Render suspende os serviços gratuitos até o mês seguinte. O plano pago elimina a suspensão.
- O workflow não envia mensagens nem altera a agenda. Ele apenas consulta o health check público.

## Ativar a persistência Supabase

1. Crie e configure um projeto Free conforme [Supabase](SUPABASE.md). Copie a URL do Session pooler no painel do Supabase.
2. Se houver dados no SQLite atual, exporte um backup e conclua a [migração](MIGRACAO.md) local antes do primeiro deploy que aponta para esse banco.
3. No ambiente de `bomdiaia`, configure `DATABASE_PROVIDER=postgres`, `DATABASE_URL` e, quando necessário, `DATABASE_SSL_CA`. Preserve `DATA_KEY`, `ADMIN_PASSWORD` e `GROQ_API_KEY` e mantenha `WHATSAPP_VALIDATION=true`.
4. Depois que a revisão que dá suporte ao PostgreSQL estiver disponível na branch configurada no serviço, dispare um deploy manual. Confira `app_ready` com `provider=postgres` e `automaticWhatsApp=false`. Se o banco estiver pausado, a URL estiver incorreta ou a cadeia TLS for rejeitada, o servidor informa uma falha de persistência e o deploy não fica saudável.
5. Entre no painel, confira as configurações e salve um ajuste de estilo. Após um reinício autorizado, valide a recuperação do mesmo valor e verifique a sessão do WhatsApp à parte.

## Ativar a agenda após implantação

1. Faça um backup criptografado. Confira o destinatário, o consentimento, o horário, os dias, a Groq e a sessão do WhatsApp no painel autenticado.
2. Após autorização para ativar a agenda, salve `SIMULATION=false` e `WHATSAPP_VALIDATION=false` e implante a revisão aprovada. A troca de modo mantém a agenda pausada e preserva o consentimento salvo em validação para o mesmo número.
3. Confira `/healthz`, o provedor PostgreSQL, a recuperação da sessão e a configuração no painel. Use **Ativar envios** fora da janela de envio se precisar separar a ativação de uma tentativa real. A ativação consulta a identidade do destinatário antes de gravar a mudança.
4. Revise a agenda, o horário local e os logs. `automaticWhatsApp=true` indica que o processo está em modo real. O estado **Envios ativos** no painel confirma a autorização persistida para o agendador. Consulte [Limitações](LIMITACOES.md) para a disponibilidade no Free.

## Operar pelo MCP do Render

1. Liste os workspaces e os serviços e identifique `bomdiaia` no workspace correto. Use o ID retornado pelo MCP para as chamadas seguintes.
2. Consulte nome, plano, branch e runtime com `get_service`. Consulte o último deploy com `list_deploys`. Para ver a configuração do ambiente, prefira a listagem de nomes, sem retornar valores de segredos.
3. Se houver uma autorização de deploy, confirme o commit publicado na branch configurada. Use `trigger_deploy` e monitore o ID retornado até o status `live` ou falha. Ao atualizar o ambiente, preserve as credenciais existentes e confira o modo autorizado.
4. Confirme a resposta de `/healthz` e o evento `app_ready` com `provider=postgres` e o modo esperado. Verifique a sessão no painel. Use o histórico para confirmar tentativas e recibos efetivamente registrados.

O serviço usa deploy manual após o merge na `main`. Os arquivos locais do plano Free podem desaparecer em um redeploy. O PostgreSQL conserva os dados e as chaves cifradas da sessão, sujeitos à disponibilidade do banco e à validade da sessão no WhatsApp.

## Referências oficiais

- [MCP do Render](https://render.com/docs/mcp-server)
- [Variáveis de ambiente](https://render.com/docs/configure-environment-variables)
- [Deploys e health checks](https://render.com/docs/deploys)
- [Plano gratuito do Render](https://render.com/docs/free)
- [Limitações do BomDiaIA](LIMITACOES.md)
