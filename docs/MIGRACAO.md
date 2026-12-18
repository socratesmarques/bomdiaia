# Migração de SQLite para PostgreSQL

A migração usa um **backup criptografado exportado pelo painel** e a `DATA_KEY` original. Ela importa uma cópia para um destino vazio e preserva identificadores, revisões, chaves cifradas, tentativas, histórico e recibos. O arquivo e o banco de origem permanecem disponíveis para recuperação.

## Antes de migrar

1. Mantenha a aplicação em modo de validação ou pause a agenda. Interrompa alterações e testes manuais enquanto exporta e migra, para evitar gravar dados na origem depois do snapshot.
2. Exporte **Baixar backup criptografado** em **Diagnóstico e backup**. Faça uma cópia separada e preserve a chave de dados em outro local. No Render Free, faça a exportação antes de alterar variáveis ou implantar outro commit, pois os arquivos locais podem sumir.
3. Prepare um projeto Supabase dedicado. O banco de destino deve estar vazio de dados do BomDiaIA. **Não inicie o serviço novo apontando para o destino antes da importação.**
4. Em um ambiente local seguro, defina `DATA_KEY`, `DATABASE_URL` e, se necessário, `DATABASE_SSL_CA`. O comando de migração sempre usa PostgreSQL como destino.

## Executar e verificar

```sh
npm ci
npm run build
npm run migrate:postgres -- ./arquivo.bomdiaia
```

O comando autentica a cópia, verifica a integridade do SQLite e valida a leitura dos registros cifrados. Recusa backups com envios ativos. As tabelas são preenchidas em uma transação e a conferência compara todo o conteúdo com a origem antes do commit. Se o backup exato já estiver presente, o comando retorna `unchanged`. Se o destino contiver outros dados, a operação para sem sobrescrever a configuração. São exibidas apenas contagens e estado do resultado.

Depois da importação, configure o Render conforme [Deploy](DEPLOY.md) e confira estilo, tom, assuntos e modelo no painel. Salve uma mudança em validação e confirme que ela permanece depois de um reinício planejado. Confira também agenda bloqueada e histórico. A sessão do WhatsApp deve ser verificada separadamente em **Aparelhos conectados**.

## Recuperação

Se a importação falhar, a transação reverte as linhas importadas. As migrações de esquema já aplicadas podem permanecer em um destino vazio. Corrija a causa e rode novamente com o mesmo arquivo. Nunca apague o banco de origem para preparar uma nova tentativa.

Para voltar ao SQLite, faça a troca com o serviço em validação e recupere a cópia pelo procedimento em [Instalação](INSTALACAO.md). Se já houve mudanças no PostgreSQL e for possível acessá-lo, exporte uma cópia atualizada primeiro. Enviar dados entre os provedores não faz sincronização contínua.
