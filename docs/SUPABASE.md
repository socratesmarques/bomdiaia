# Supabase PostgreSQL

Use um projeto **Free** dedicado ao BomDiaIA. A aplicação se conecta ao PostgreSQL pelo servidor. Ela não usa a Data API, o SDK do Supabase nem chaves anon ou service role.

## Criar e conectar sem cartão

1. Entre no Supabase e crie um projeto escolhendo **Free**. Use a opção gratuita sem informar cartão quando estiver disponível na conta. Se o painel exigir pagamento ou upgrade, interrompa a criação.
2. Abra **Connect** e copie a URL de **Session pooler** na porta 5432. O pooler compartilhado atende redes IPv4 sem contratar o adicional de IPv4. Use a senha do banco, codificando caracteres reservados na URL.
3. Em **Database Settings**, consulte a configuração SSL e baixe o certificado da CA. Se o certificado do host já for confiável para Node.js, deixe `DATABASE_SSL_CA` vazio. Se precisar da CA indicada para o endpoint, informe o PEM completo no ambiente. A conexão sempre valida o certificado e o nome do host.
4. Configure `DATABASE_PROVIDER=postgres` e `DATABASE_URL` só no ambiente do servidor. Use a mesma `DATA_KEY` se for importar um backup existente. Nunca compartilhe a URL em logs, GitHub ou capturas.
5. Se houver dados do SQLite, siga [Migração](MIGRACAO.md) **antes do primeiro início** apontado para o projeto novo. Sem dados a importar, o primeiro início cria o esquema e começa com a configuração inicial.
6. Para configurar o serviço existente do Render, siga [Deploy](DEPLOY.md). Mantenha `WHATSAPP_VALIDATION=true` e confirme `provider=postgres`, `mode=validation` e `automaticWhatsApp=false` no evento `app_ready`.

A aplicação aceita URLs PostgreSQL sem parâmetros, ou com `sslmode=require` ou `sslmode=verify-full`. Em todos esses casos força validação completa de TLS. Outros parâmetros na URL são rejeitados para evitar que opções do driver enfraqueçam a conexão. O esquema `bomdiaia_private` não deve ser incluído nos esquemas expostos da Data API. Em um projeto dedicado, é possível desabilitar a Data API.

## Limites do plano gratuito

Segundo a página de preços, o plano tem limite de dois projetos ativos, 500 MB de banco por projeto e pode pausar após uma semana de inatividade. Consulte as cotas e a situação do projeto no painel. O PostgreSQL remoto resolve a dependência do disco efêmero do Render para os dados, mas não mantém o processo do bot acordado. [Preços do Supabase](https://supabase.com/pricing) · [Conexão com PostgreSQL](https://supabase.com/docs/guides/database/connecting-to-postgres) · [TLS](https://supabase.com/docs/guides/platform/ssl-enforcement)
