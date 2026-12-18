# Deploy

## Serviço existente

O [BomDiaIA](https://bomdiaia.onrender.com) é um Web Service gratuito no workspace **My Workspace**. Ele compila o `Dockerfile` da branch `dev/bomdiaia`, usa deploy manual e expõe `/healthz`. O modo de validação abre o WhatsApp somente quando necessário para pareamento e teste individual. Os envios agendados estão bloqueados.

| Configuração de hospedagem | Valor esperado |
|---|---|
| Plano e runtime | Free, Docker |
| Branch atual | `dev/bomdiaia` |
| Health check | `/healthz` |
| Escuta no contêiner | `0.0.0.0`, porta configurada pelo serviço |
| Diretório de dados | `/app/data` |
| Modo | `WHATSAPP_VALIDATION=true` |
| Cookies | `SECURE_COOKIE=true` |

Cadastre os valores de `ADMIN_PASSWORD`, `DATA_KEY` e `GROQ_API_KEY` na área **Environment** do próprio serviço. Confirme a presença das chaves sem imprimir seus valores. A integração diz respeito apenas ao serviço `bomdiaia`.

## Ativar a persistência Supabase

1. Crie e configure um projeto Free conforme [Supabase](SUPABASE.md). Copie a URL do Session pooler no painel do Supabase.
2. Se houver dados no SQLite atual, exporte um backup e conclua a [migração](MIGRACAO.md) local antes do primeiro deploy que aponta para esse banco.
3. No ambiente de `bomdiaia`, configure `DATABASE_PROVIDER=postgres`, `DATABASE_URL` e, quando necessário, `DATABASE_SSL_CA`. Preserve `DATA_KEY`, `ADMIN_PASSWORD` e `GROQ_API_KEY` e mantenha `WHATSAPP_VALIDATION=true`.
4. Depois que a revisão que dá suporte ao PostgreSQL estiver disponível na branch configurada no serviço, dispare um deploy manual. Confira `app_ready` com `provider=postgres` e `automaticWhatsApp=false`. Se o banco estiver pausado, a URL estiver incorreta ou a cadeia TLS for rejeitada, o servidor informa uma falha de persistência e o deploy não fica saudável.
5. Entre no painel, confira as configurações e salve um ajuste de estilo. Após um reinício autorizado, valide a recuperação do mesmo valor e verifique a sessão do WhatsApp à parte.

Para o primeiro deploy dessa mudança, o operador precisa escolher uma revisão que já contenha as migrações. Enquanto o Render continuar seguindo a branch antiga, a simples abertura do pull request não muda a versão publicada.

## Operar pelo MCP do Render

1. Liste os workspaces e os serviços e identifique `bomdiaia` no workspace correto. Use o ID retornado pelo MCP para as chamadas seguintes.
2. Consulte nome, plano, branch e runtime com `get_service`. Consulte o último deploy com `list_deploys`. Para ver a configuração do ambiente, prefira a listagem de nomes, sem retornar valores de segredos.
3. Se houver uma autorização de deploy, confirme o commit publicado na branch configurada. Use `trigger_deploy` e monitore o ID retornado até o status `live` ou falha. Para mudanças de ambiente autorizadas, preserve as variáveis existentes e confirme que o modo de validação continua ativo.
4. Confirme a resposta de `/healthz` e o evento `app_ready` com `mode=validation` e `automaticWhatsApp=false`. Esses sinais verificam a inicialização e o bloqueio da automação. A validação da sessão e da entrega é feita separadamente.

O merge na `main` não altera a origem do deploy configurado nem dispara deploy neste serviço. Para mudanças só de documentação, a revisão do aplicativo pode permanecer no commit já publicado no Render. Um redeploy do plano Free pode apagar o banco e exigir novo pareamento, então faça backup antes de atualizações se precisar conservar os dados.

## Referências oficiais

- [MCP do Render](https://render.com/docs/mcp-server)
- [Variáveis de ambiente](https://render.com/docs/configure-environment-variables)
- [Deploys e health checks](https://render.com/docs/deploys)
- [Plano gratuito do Render](https://render.com/docs/free)
- [Limitações do BomDiaIA](LIMITACOES.md)
