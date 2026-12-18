# Persistência

A configuração `DATABASE_PROVIDER=sqlite` usa o arquivo local `DATA_DIR/bomdiaia.sqlite`. `DATABASE_PROVIDER=postgres` usa o Supabase PostgreSQL por conexão TLS verificada. Quando o provedor está ausente, uma `DATABASE_URL` presente seleciona PostgreSQL. Sem URL, o padrão é SQLite.

## Contrato comum

O painel, a Groq, o Baileys e o agendador usam o mesmo contrato de persistência. Os adaptadores mantêm as mesmas operações e formatos de dados. O PostgreSQL aplica as migrações SQL versionadas em `migrations/`. O SQLite continua usando sua versão de esquema local.

| Registro | Dados |
|---|---|
| `vault/config` | Instruções de estilo, tom, assuntos, modelo, destinatário, consentimento, horário, dias, revisão e chave Groq do painel, quando definida |
| `vault/mode` | Modo da última inicialização. Mudar de modo pausa a agenda e exige nova confirmação do consentimento |
| `vault/wa/*` | Estado de autenticação e chaves do Baileys, além do estado de bloqueio da sessão |
| `deliveries` e `whatsapp_tests` | Mensagem, origem, modelo quando aplicável, identificadores, histórico de repetição e recibos |
| `schedule_slots` | Retentativas e janelas perdidas |
| `events` | Registros administrativos limitados. Sessões do painel e prévias ainda não confirmadas ficam em memória |

Os registros do cofre continuam cifrados por AES-256-GCM. Reabrir o banco com o mesmo modo mantém a configuração existente. O painel só confirma o salvamento depois do commit e usa a revisão da configuração para rejeitar alterações concorrentes. Restrições únicas continuam protegendo as reservas diárias, perguntas e tentativas manuais.

## Falhas e cópias

O PostgreSQL usa um pool pequeno, consultas parametrizadas e prazos de conexão e consulta. Se não estiver acessível ao iniciar, o processo sinaliza a falha sem abrir SQLite. Se a conexão cair com o serviço no ar, o health check e as operações que precisam do banco podem retornar HTTP 503. O pool pode voltar a atender quando o banco se recuperar. Nenhuma gravação é confirmada como salva antes de persistir.

Em ambos os provedores, o painel pode exportar um snapshot SQLite cifrado compatível com a restauração já existente. A exportação PostgreSQL lê uma visão transacional consistente antes de criar o arquivo. O serviço recupera preferências pelo banco ativo, sem depender de backups em cada deploy.

## Sessão do WhatsApp

A disponibilidade das preferências não confirma a continuidade do WhatsApp. O PostgreSQL preserva as credenciais já cifradas e associadas à mesma `DATA_KEY`, o que permite ao Baileys tentar reabrir o vínculo após reiniciar. Só use uma instância ativa por sessão. Remoção do dispositivo no celular, conflito entre instâncias ou rotação inválida da chave podem exigir novo pareamento. A recuperação de uma sessão real após redeploy com Supabase ainda precisa ser validada no serviço hospedado.

Consulte [Segurança](SEGURANCA.md), [Supabase](SUPABASE.md) e [Migração](MIGRACAO.md).
