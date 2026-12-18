# Arquitetura

O BomDiaIA roda em uma instância Node.js 22.16+ com TypeScript e módulos ES. Express serve o painel e a API administrativa. O navegador usa HTML, CSS e JavaScript sem framework. O processo usa SQLite local ou Supabase PostgreSQL, um agendador Node-cron e, nos modos aplicáveis, uma conexão Baileys ao WhatsApp.

| Componente | Responsabilidade |
|---|---|
| Node.js e TypeScript | Processo, compilação, criptografia e testes |
| Express | Sessão do painel, rotas administrativas, arquivos estáticos e health check |
| Groq | Geração e verificação de semelhança das perguntas |
| Baileys e QRCode | Pareamento, conexão, resolução do destinatário e recibos |
| SQLite via `node:sqlite` ou PostgreSQL via `pg` | Configuração, cofre, histórico e travas |
| Node-cron | Execução na janela local configurada |
| Pino | Eventos estruturados e diagnóstico |
| Docker Compose | Execução como usuário sem privilégios de root, com volume nomeado |

```mermaid
flowchart LR
  UI["Painel"] --> WEB["Express"]
  WEB --> GEN["Gerador"]
  WEB --> STATE["SQLite ou PostgreSQL"]
  WEB --> WA["Baileys"]
  CRON["Node-cron"] --> GEN
  CRON --> STATE
  CRON --> WA
  GEN --> GROQ["Groq API"]
  WA --> WHATSAPP["WhatsApp"]
  WA --> STATE
```

## Estrutura do código

| Caminho | Responsabilidade |
|---|---|
| `src/index.ts` | Lê o ambiente, escolhe o modo, abre o banco e inicia ou encerra os componentes |
| `src/web.ts` | Protege as rotas, gere prévias e confirma envios manuais |
| `src/settings.ts` | Valida configuração e calcula data e hora em Fortaleza |
| `src/scheduler.ts` | Aplica agenda, consentimento, retentativas e reserva diária |
| `src/groq.ts` e `src/content.ts` | Geram e validam mensagens, comparam perguntas e mantêm o catálogo local |
| `src/whatsapp.ts` | Mantém a sessão, envia e registra recibos |
| `src/whatsapp-recipient.ts` e `src/whatsapp-errors.ts` | Resolvem PN/JID/LID e classificam falhas sem dados sensíveis |
| `src/store.ts` | Implementa cofre, migrações, histórico, janelas perdidas e registros |
| `src/postgres-store.ts` e `migrations/` | Adaptador PostgreSQL, TLS, esquema privado e migrações versionadas |
| `src/backup.ts` e `src/restore.ts` | Exportam e restauram snapshots cifrados |
| `src/notifications.ts` | Notifica falhas selecionadas por webhook opcional |
| `views/`, `public/` e `test/` | Interface administrativa, lógica no navegador e testes |

O SQLite usa WAL. A tabela `vault` guarda registros cifrados. `deliveries` guarda o histórico agendado e simulado, `whatsapp_tests` guarda os testes manuais, `schedule_slots` registra retentativas e janelas perdidas e `events` mantém os códigos de diagnóstico. As sessões de login e os rascunhos de envio manual ficam na memória do processo.

Consulte [Funcionamento](FUNCIONAMENTO.md) para a sequência de operações e [Segurança](SEGURANCA.md) para o tratamento dos dados.
