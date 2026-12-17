# BomDiaIA

Painel e bot para enviar uma saudação de bom dia e uma pergunta a um único contato autorizado no WhatsApp pessoal. Node.js, TypeScript, Baileys, Groq, Node-cron, SQLite, Express e Pino.

## Começar em simulação

1. Instale Node.js 22.13+ e execute `npm ci`.
2. Copie `.env.example` para `.env`. Defina uma senha exclusiva de pelo menos 16 caracteres em `ADMIN_PASSWORD`. Gere a chave do cofre com `node -p "require('node:crypto').randomBytes(32).toString('base64')"` e grave-a em `DATA_KEY`. Guarde uma cópia separada dessa chave.
3. Execute `npm run build` e `npm start`. Abra **http://127.0.0.1:3000**.
4. Salve a configuração e gere uma prévia. O modo padrão usa exemplos locais, mantém o WhatsApp desconectado e registra os envios simulados separadamente. Use um número fictício em simulação e confirme a autorização real antes de mudar de modo.
5. Execute `npm test` para validar os fluxos com relógio, WhatsApp e Groq simulados.

### Docker Compose

Com o mesmo `.env`, execute `docker compose up --build -d`. O volume nomeado `bomdiaia-data` guarda o SQLite e o contêiner roda com usuário sem privilégios de root. Para acompanhar a instância, use `docker compose logs -f bomdiaia`. `docker compose down` preserva o volume. A opção `-v` o remove.

O Compose publica a porta somente no loopback do host. Para acesso remoto, use um túnel SSH ou um proxy HTTPS de confiança e ative `SECURE_COOKIE=true` quando o navegador acessar por HTTPS. O processo deve rodar continuamente em uma máquina sempre disponível para que o agendamento seja executado quando seu PC estiver desligado. Execute uma instância por sessão e tenha armazenamento local persistente. Para fazer backup, pare a instância e copie o diretório de dados completo. Separe o backup da chave.

## Ativar envios reais

1. Pause o bot antes de trocar de modo e defina `SIMULATION=false` em `.env`. Reinicie a aplicação. Para Docker Compose, execute novamente `docker compose up -d` para aplicar o ambiente.
2. Obtenha autorização do contato para mensagens recorrentes. Registre no painel o número internacional completo, com o nono dígito se for o caso, e confirme o consentimento. A troca de modo pausa os envios e limpa a confirmação de consentimento. Se a pessoa revogar a autorização, desmarque a autorização ou pause os envios imediatamente.
3. Configure `GROQ_API_KEY` no ambiente ou salve a chave pelo painel. Uma chave salva no painel tem preferência sobre a variável de ambiente. Removê-la no painel volta a usar a variável, se existir. O modelo padrão é `llama-3.3-70b-versatile`. O modelo escolhido precisa aceitar o modo JSON da API.
4. Em **WhatsApp**, clique em **Conectar WhatsApp**. No celular, abra **Aparelhos conectados** e escaneie o QR. O acesso ao QR requer a mesma autenticação do painel. Se o WhatsApp revogar a sessão, conecte novamente pelo painel. Em caso de conflito de sessão, feche a outra instância antes de reconectar.
5. Gere uma prévia, configure um horário próximo dentro da janela e ative o bot. Confira o envio com o destinatário e reinicie a aplicação para testar a retomada da sessão. O histórico registra o retorno da biblioteca de envio. Confirme a entrega no aparelho do destinatário.

### Agendamento e falhas

O Node-cron verifica a cada minuto a data, o horário e o dia da semana em `America/Fortaleza`. O bot pode recuperar um envio após voltar ao ar na mesma manhã, do horário escolhido até o minuto de 10h00, inclusive. Dias anteriores ficam encerrados. Falhas antes da chamada de envio, como IA indisponível ou WhatsApp desconectado, permitem nova tentativa em até cinco minutos dentro da janela. Pausa, mudança de configuração ou revogação são reavaliadas após a geração e antes do envio.

A trava persistente limita o agendamento a uma tentativa por dia no modo real, incluindo quando o número é alterado no mesmo dia. Se cair a conexão durante o envio ou o processo terminar após a reserva, o histórico mostra **Resultado incerto** e a tentativa fica bloqueada. Isso evita reenvios automáticos em casos ambíguos. Uma mensagem já em trânsito ainda pode chegar depois de uma pausa.

A geração rejeita perguntas com a mesma forma normalizada já registrada e filtra perguntas lexicalmente parecidas com as 20 mais recentes. A Groq recebe o estilo e as perguntas recentes, além das instruções de geração. Mantenha o campo de estilo livre de dados pessoais. O programa não encaminha o número do contato, a sessão ou as mensagens recebidas à Groq. Em falhas persistentes ou na ausência de uma pergunta adequada, o envio é adiado dentro da janela ou pulado.

### Segurança e riscos do WhatsApp

- O cofre SQLite cifra as credenciais e chaves do WhatsApp, a configuração e a chave Groq com AES-256-GCM. Use a mesma `DATA_KEY` para reabrir o volume. Histórico e eventos ficam no banco em texto legível, então restrinja o acesso ao volume e ao backup.
- O painel usa sessão temporária com cookie HttpOnly e SameSite=Strict, limitação no login e proteção contra requisições de origem cruzada. Em HTTPS, `SECURE_COOKIE=true` ativa a marca Secure. Reiniciar o processo exige entrar no painel novamente.
- O Baileys implementa um cliente não oficial. Mudanças no protocolo podem derrubar a conexão, exigir atualização ou novo pareamento. A automação pode acarretar restrições ou bloqueio da conta segundo os termos do serviço. O bot só prepara mensagens para um número com consentimento registrado e não instala manipuladores de resposta a mensagens recebidas. Consulte os [Termos de Serviço do WhatsApp](https://www.whatsapp.com/legal/terms-of-service).

## Render gratuito

**A arquitetura não atende aos requisitos de produção no plano gratuito do Render.**

| Recurso | Impacto |
|---|---|
| Free Web Service | Adormece após 15 minutos sem tráfego de entrada. O Node-cron interno e o socket de saída do WhatsApp não fornecem um agendamento externo. O sistema de arquivos efêmero perde o SQLite ao suspender, reiniciar ou fazer redeploy. |
| Disco persistente | Disponível para serviços pagos compatíveis. A persistência do SQLite depende desse disco ou de um volume local equivalente. |
| Cron gerenciado e workers | Cron Jobs têm cobrança mínima de US$ 1/mês, usam UTC e não acessam disco persistente. Background workers não têm plano gratuito. |
| Workflows | A computação é faturada e o agendamento recorrente depende de um gatilho externo, como o Cron Job do Render. |
| Bancos gratuitos | O Postgres gratuito expira após 30 dias. O Key Value gratuito não persiste dados em disco. Trocar o banco também deixaria o problema da suspensão do processo em aberto. |
| Uso sem cartão | A documentação prevê suspensão de serviços gratuitos quando certas cotas são excedidas e não há método de pagamento. Horas gratuitas são compartilhadas pelo workspace. |

Pelo MCP, o workspace **My Workspace** tinha o serviço web **headbop-ai**. Nenhum recurso foi criado. A configuração disponível para implantação é o Docker Compose com volume persistente. O repositório não inclui `render.yaml`, pois um Blueprint gratuito para esta arquitetura perderia dados ou pararia o agendamento. A hospedagem de produção requer um host sempre ativo com disco persistente que satisfaça as condições de custo e cadastro do usuário.

[Plano gratuito](https://render.com/docs/free) · [Discos](https://render.com/docs/disks) · [Cron Jobs](https://render.com/docs/cronjobs) · [Workflows](https://render.com/docs/workflows)

## Referência técnica

A análise de [whatsapp-figurinhas-com-som no commit 65190ee](https://github.com/coelhobugado/whatsapp-figurinhas-com-som/tree/65190ee) cobriu `src/bot.ts`, os pontos de entrada de pareamento, `wa-version.ts` e o tratamento de sessão revogada, conflito e reconexão. O BomDiaIA adotou os conceitos de distinguir falhas definitivas das temporárias e tratar o reinício após pareamento como esperado. A implementação aqui é própria, incluindo armazenamento transacional criptografado no lugar de arquivos de autenticação em claro. O projeto de referência é MIT e nenhum trecho dele foi incorporado.

## Módulos

- `whatsapp.ts` controla pareamento, persistência de chaves, reconexão e o transporte para um contato individual.
- `groq.ts` gera e valida mensagens, filtra repetições e produz amostras locais no modo de simulação.
- `scheduler.ts` aplica o calendário, verifica consentimento e coordena a tentativa de envio.
- `store.ts` implementa cofre, histórico, reserva diária e eventos.
- `web.ts` protege o painel e expõe as rotas administrativas. `views/` e `public/` contêm a interface.

A validação de produção exige pareamento real com consentimento, chave Groq ativa, entrega confirmada, reinício com a sessão preservada e execução agendada no host de destino.
