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

## Integração PostgreSQL

A suíte com 32 testes passou no Node.js 22 e 24 com PostgreSQL 16 local e TLS. O teste de integração fica em `test/postgres.test.ts`. Para executá-lo, prepare um banco descartável **bomdiaia_test** em uma instância local com TLS, certificado para o host da URL e sem dados de uma execução anterior. Configure `BOMDIAIA_TEST_DATABASE_URL` e `BOMDIAIA_TEST_DATABASE_CA` com a URL e o PEM do ambiente isolado. Sem a URL, o teste de integração fica explicitamente marcado como ignorado, e o restante da suíte continua disponível.

- O painel autenticado gravou estilo e modelo. Uma nova instância leu os mesmos valores sem criar SQLite. Um gerador com Groq simulada usou estilo, tom, assuntos, modelo e histórico recuperados.
- A importação preservou configurações, consentimento, identificadores, recibos e registros. Repetir o mesmo backup não duplicou linhas. Uma importação que tentava sobrescrever dados diferentes foi rejeitada.
- A suíte confirmou o bloqueio da agenda, a rejeição de alterações concorrentes, a persistência cifrada de material fictício da sessão, o backup PostgreSQL restaurável em SQLite e as permissões privadas do esquema.
- Simulei uma interrupção na rede PostgreSQL, verifiquei HTTP 503 com erro sanitizado e confirmei que a instância voltou a ler os dados após restaurar a conexão. Uma CA ausente no ambiente de teste foi rejeitada.
- O Playwright verificou salvamento e recarga de estilo e modelo no painel ligado ao PostgreSQL local, além da mensagem exibida diante de um HTTP 503 simulado no navegador. Nenhum teste fez envio real de WhatsApp.

No Supabase hospedado, o backup importado preservou as configurações após um redeploy controlado no Render. A comparação incluiu estilo, modelo Groq e histórico disponível.

## Ativação da agenda

- A suíte passou em 35 testes com PostgreSQL 16 local e TLS. Duas instâncias concorrentes do agendador produziram uma única tentativa. Uma nova instância, com outra conexão, respeitou a reserva após um resultado incerto do transporte simulado.
- Os testes conferiram a preservação do consentimento na passagem de validação para real, a pausa inicial, a rejeição da ativação diante de identidade divergente e a pausa ao trocar o contato.
- O Playwright verificou que o painel manteve a agenda pausada após uma identidade divergente, ativou após uma identidade confirmada e permitiu pausar novamente. O WhatsApp foi simulado em todos esses cenários.
- O teste de recuperação simulou a troca de instâncias durante um deploy. O socket substituído ficou bloqueado no processo antigo, e o novo recuperou a sessão salva. O teste também confirmou que um bloqueio por sessão proibida continua impedindo a recuperação automática.
