# BomDiaIA

O BomDiaIA prepara uma saudação de bom dia e uma pergunta em português para um contato autorizado no WhatsApp pessoal. O painel permite revisar a mensagem gerada pela Groq, confirmar um teste individual e acompanhar o histórico.

A primeira versão é a **0.1.0**. O [serviço no Render](https://bomdiaia.onrender.com) usa Supabase PostgreSQL para conservar a configuração, a sessão e as reservas de envio. O responsável pela conta confirmou a entrega de uma mensagem de teste gerada pela Groq. A agenda depende do consentimento salvo, da verificação do destinatário e da disponibilidade do serviço no [Render Free](docs/LIMITACOES.md).

O projeto suporta SQLite local e PostgreSQL do Supabase com TLS verificado. A integração com PostgreSQL foi exercitada em um banco local isolado. A conexão do serviço hospedado ao Supabase exige a configuração do projeto e das variáveis no Render.

## Começar localmente

Instale Node.js 22.16 ou superior. Copie `.env.example` para `.env`, defina `ADMIN_PASSWORD` com pelo menos 16 caracteres e gere uma chave para `DATA_KEY` com o comando abaixo. Guarde a chave separadamente do backup e mantenha o modo de simulação para o primeiro acesso.

```sh
node -p "require('node:crypto').randomBytes(32).toString('base64')"
npm ci
npm run build
npm start
```

Abra [http://127.0.0.1:3000](http://127.0.0.1:3000). Com Docker, use `docker compose up --build -d` depois de preparar o mesmo `.env`. Execute `npm test` para verificar o projeto.

## Documentação

| Documento | Conteúdo |
|---|---|
| [Contexto](docs/CONTEXTO.md) | Origem, objetivo e escopo da primeira versão |
| [Arquitetura](docs/ARQUITETURA.md) | Tecnologias, módulos e armazenamento |
| [Funcionamento](docs/FUNCIONAMENTO.md) | Fluxos de geração, agendamento, envio e recibos |
| [Instalação](docs/INSTALACAO.md) | Node.js, Docker, backup e restauração |
| [Deploy](docs/DEPLOY.md) | Serviço Render, operação por MCP e verificação |
| [Supabase](docs/SUPABASE.md) | Projeto Free, Session pooler e conexão TLS |
| [Persistência](docs/PERSISTENCIA.md) | Provedores, armazenamento e recuperação |
| [Migração](docs/MIGRACAO.md) | Backup SQLite, importação verificada e recuperação |
| [Configuração](docs/CONFIGURACAO.md) | Variáveis, modos, Groq, pareamento e destinatário |
| [Segurança](docs/SEGURANCA.md) | Autenticação, segredo, consentimento e privacidade |
| [Desenvolvimento](docs/DESENVOLVIMENTO.md) | Fluxo de contribuição e manutenção |
| [Testes](docs/TESTES.md) | Evidências e funcionalidades validadas |
| [Limitações](docs/LIMITACOES.md) | Render gratuito, WhatsApp e limites operacionais |
| [Roadmap](docs/ROADMAP.md) | Próximos passos para produção e manutenção |
| [AGENTS.md](AGENTS.md) | Instruções de trabalho para agentes de IA |
