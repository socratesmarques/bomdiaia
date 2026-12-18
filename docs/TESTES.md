# Testes

## Executar a suíte

```sh
npm ci
npm test
```

O comando compila o TypeScript e roda o executor `node:test`. A versão inicial passou em **30 testes automatizados** com Node.js 22 e 24. A suíte usa dublês de serviços externos, relógio controlado e bancos isolados.

| Arquivo | Cobertura |
|---|---|
| `test/bomdiaia.test.ts` | Configuração, janela local, reserva diária, modos, revogação de consentimento, Groq, sessão simulada, API autenticada, QR, recibos, backup e teste individual |
| `test/recipient.test.ts` | PN com ou sem nono dígito, JID normalizado, LID vinculado, ausência de resultado, divergência, ambiguidade e diagnóstico sanitizado |

## Navegador e infraestrutura

- No Playwright, foram exercitados login, logout, layout móvel, configuração, consentimento, escolha de destinatário e prévia. O teste de envio aprovado e o recibo no histórico usaram transporte simulado.
- O Playwright baixou um backup e a CLI restaurou as preferências com os envios pausados. A suíte também testa chave inválida e proteção contra sobrescrever um banco.
- Um teste local com Baileys real obteve um QR Code. O painel recusou o acesso ao QR sem login e após sair da sessão.
- O Docker Compose foi construído, iniciado e recriado com o volume preservado. A verificação demonstrou a persistência da configuração. O Render expõe o health check e executa o modo de validação com o agendamento bloqueado.

## Serviços reais

- A Groq autenticou no Render com a variável de ambiente e gerou uma prévia com `openai/gpt-oss-20b`.
- O responsável pela conta confirmou o pareamento e a recuperação da sessão sem novo QR. Os eventos do Render registraram conexão e recuperação.
- O responsável confirmou a entrega de uma mensagem gerada pela Groq após o envio manual. Os eventos do Render registraram a submissão e a aceitação pelo WhatsApp. A confirmação de entrega veio do relato do responsável. O log consultado não atesta recibo de leitura.

## Ainda pendente em ambiente real

- Desconexão com confirmação da revogação do vínculo no aparelho.
- Recibos de entrega e leitura observados diretamente pelo aplicativo durante um teste real.
- Recuperação da sessão em novo processo ou host com armazenamento persistente.
- Operação automática de ponta a ponta, incluindo continuidade depois de falha ou reinicialização em um host estável.
- Recebimento do webhook por um destino externo.

O [modo de validação](CONFIGURACAO.md) continua ativo no Render. Nenhum teste desta etapa de documentação dispara mensagens reais.
