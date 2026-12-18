# Desenvolvimento

## Fluxo de trabalho

1. Confira `git status -sb`, leia [AGENTS.md](../AGENTS.md) e identifique qual modo e quais módulos a mudança afeta.
2. Faça alterações pequenas e teste pelos pontos de entrada normais. Preserve compatibilidade com o SQLite já existente. Mudanças de esquema precisam migrar dados anteriores e conservar reservas e recibos.
3. Use fakes da Groq e do Baileys, relógio injetado e bancos isolados em testes. Use somente dados fictícios no ambiente de teste.
4. Rode os comandos abaixo e revise `git diff --check`. Faça teste no navegador quando a alteração atingir o painel. Registre separadamente o que foi simulado, o que foi exercitado com serviços reais e o que continua pendente.
5. Abra ou atualize o pull request para `main`. Informe impacto, resultados dos testes e qualquer necessidade de novo pareamento ou restauração.

```sh
npm ci
npm run build
npm test
git diff --check
```

## Padrões

- O projeto usa ESM. Mantenha a extensão `.js` nos imports relativos do código TypeScript compilado para Node.js.
- Deixe validação de entrada no servidor. A interface reflete o estado persistido, e o frontend sozinho não determina consentimento, identidade ou autorização de envio.
- Preserve a ordem dos efeitos: confira a configuração vigente, reserve a tentativa, acione o transporte e aplique recibos correspondentes ao mesmo identificador.
- Em rotas administrativas, mantenha o controle de sessão, as proteções de origem e os códigos de erro sanitizados. Registre detalhes técnicos somente quando não identificarem contato, conteúdo ou credenciais.
- Use o Dockerfile e o Compose existentes. Mudanças no painel devem funcionar no layout móvel e com navegação por teclado.

## Contribuições

O trabalho deve ir para uma branch `dev/*` ou para a branch explicitamente solicitada. Revise o diff, evite mudanças sem relação com o objetivo e não inclua artefatos locais. Use o PR existente quando a tarefa der continuidade ao mesmo trabalho. Confirme a revisão e o estado dos checks antes de um merge autorizado. O serviço atual do Render tem deploy manual. Siga [Deploy](DEPLOY.md) para verificar ou atualizar o serviço quando houver autorização. Veja [Testes](TESTES.md) para as evidências da versão.
