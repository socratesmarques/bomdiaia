# Instruções para agentes e colaboradores

## Contexto

O BomDiaIA gera uma saudação e uma pergunta em português para um único contato autorizado. A aplicação usa Node.js 22.16+, TypeScript, Express, SQLite, Groq, Baileys e Node-cron. O serviço no Render Free está em `WHATSAPP_VALIDATION=true`, com a agenda bloqueada. A entrega de um teste manual real foi confirmada pelo responsável pela conta.

Leia [Arquitetura](docs/ARQUITETURA.md), [Desenvolvimento](docs/DESENVOLVIMENTO.md), [Testes](docs/TESTES.md) e [Limitações](docs/LIMITACOES.md) antes de alterar o fluxo correspondente.

## Desenvolvimento e testes

- Comece com `git status -sb`. Preserve alterações já feitas pelo usuário e mantenha o diff dentro do escopo solicitado.
- Use módulos ES e extensões relativas `.js` nos imports TypeScript. Reuse a configuração, o cofre, o transporte e os filtros existentes.
- Preserve consentimento, revisão da configuração, reserva contra duplicatas e conferência PN/JID/LID em rotas de envio. Alterações no SQLite devem aceitar bancos de versões anteriores.
- Use dados fictícios, contas simuladas e bancos de teste isolados. Cubra falhas e concorrência quando a alteração afetar envio, sessão, consentimento ou persistência.
- Para verificar uma alteração, use `npm ci`, `npm run build`, `npm test` e `git diff --check`. Para rodar localmente, use `npm start` ou `docker compose up --build -d`. Use Playwright para fluxos do painel e registre se os serviços externos foram simulados.
- Separe evidência de teste automatizado, teste de interface, logs de serviço e confirmação por um operador. Atualize [TESTES.md](docs/TESTES.md) quando houver evidência nova.

## MCPs e operações

- Use o MCP do Render para consultar o workspace, identificar o serviço **bomdiaia** e verificar a revisão ativa, plano e logs. Leia [DEPLOY.md](docs/DEPLOY.md). Confirme o alvo antes de qualquer mutação e preserve o plano Free e o modo de validação. Uma consulta de estado não exige redeploy.
- Prefira o MCP do GitHub para consultar ou atualizar o PR e para executar um merge autorizado. Use Git local para commits e push. Verifique branch base, revisão de origem, conflitos e checks antes de efetivar um merge.
- Mantenha valores de credenciais, QR Codes, cookies, números de telefone e conteúdo real fora do Git, dos resultados de ferramentas e da documentação. Use somente nomes de variáveis, eventos e estados nos diagnósticos.
- Uma autorização para teste manual não autoriza habilitar a agenda. Só faça envios reais, altere o modo do serviço ou crie recursos quando houver autorização para essa ação. Testes automatizados devem evitar envios reais.

## Pull requests

Use branch `dev/*` ou a branch indicada na solicitação. Atualize o PR em andamento para trabalho relacionado, com resumo e evidências de teste. Preserve a revisão de origem verificada ao fazer merge, usando o SHA esperado quando a ferramenta permitir. Um merge autorizado com checks pendentes, falhas ou conflitos deve aguardar a resolução. A branch configurada no Render tem deploy manual.
