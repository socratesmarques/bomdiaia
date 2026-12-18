# BomDiaIA

Painel e bot para enviar uma saudação de bom dia e uma pergunta a um único contato autorizado no WhatsApp pessoal. Node.js, TypeScript, Baileys, Groq, Node-cron, SQLite, Express e Pino.

## Começar em simulação

1. Instale Node.js 22.16+ e execute `npm ci`.
2. Copie `.env.example` para `.env`. Defina uma senha exclusiva de pelo menos 16 caracteres em `ADMIN_PASSWORD`. Gere a chave do cofre com `node -p "require('node:crypto').randomBytes(32).toString('base64')"` e grave-a em `DATA_KEY`. Guarde uma cópia separada dessa chave.
3. Execute `npm run build` e `npm start`. Abra **http://127.0.0.1:3000**.
4. Salve a configuração e gere uma prévia. A simulação mantém o WhatsApp desconectado e registra as tentativas simuladas separadamente. A Groq pode gerar a mensagem quando há uma chave configurada. A opção **Gerar exemplo local** funciona sem a API. Use um número fictício em simulação e confirme a autorização real antes de mudar de modo.
5. Execute `npm test` para validar os fluxos com relógio, WhatsApp e Groq simulados.

### Docker Compose

Com o mesmo `.env`, execute `docker compose up --build -d`. O volume nomeado `bomdiaia-data` guarda o SQLite e o contêiner roda com usuário sem privilégios de root. Para acompanhar a instância, use `docker compose logs -f bomdiaia`. `docker compose down` preserva o volume. A opção `-v` o remove.

O Compose publica a porta somente no loopback do host. Para acesso remoto, use um túnel SSH ou um proxy HTTPS de confiança e ative `SECURE_COOKIE=true` quando o navegador acessar por HTTPS. O processo deve rodar continuamente em uma máquina sempre disponível para que o agendamento seja executado quando seu PC estiver desligado. Execute uma instância por sessão e tenha armazenamento local persistente. Para fazer backup, pare a instância e copie o diretório de dados completo. Separe o backup da chave.

## Validar o WhatsApp sem envios automáticos

Defina `WHATSAPP_VALIDATION=true` e reinicie o serviço. Esse modo tem prioridade sobre `SIMULATION`, conecta o Baileys real e bloqueia o agendador no servidor. A chave Groq e o modelo `openai/gpt-oss-20b` usam a mesma configuração da prévia.

1. No painel autenticado, clique em **Conectar WhatsApp**. No seu celular, abra **Aparelhos conectados** e escaneie o QR do painel. O código expira e é renovado durante o pareamento. Aguarde o status **Conectado**.
2. Clique em **Testar recuperação da sessão**. O aplicativo fecha o socket local e abre outro lendo a sessão criptografada. A recuperação é confirmada quando volta a **Conectado** sem um novo QR e aparece **Sessão recuperada sem novo QR Code** nos registros.
3. Para testar a entrega, salve o número do destinatário que consentiu com o teste. Selecione-o em **Teste individual** e clique em **Preparar mensagem com a Groq**. O painel gera a prévia com `openai/gpt-oss-20b`. Revise o número e o texto e então clique em **Confirmar envio de teste**. A confirmação vale por dez minutos e fica vinculada à sessão do painel, ao contato salvo e ao texto mostrado. Se a configuração mudar ou a prévia expirar, gere outra mensagem. A tentativa aparece em **Histórico** junto do modelo e do estado informado pelo WhatsApp. Uma resposta ambígua aparece como **Resultado incerto** e não provoca reenvio automático.
4. Clique em **Desconectar WhatsApp** e confirme para solicitar a remoção do dispositivo vinculado e apagar a sessão local. Verifique também em **Aparelhos conectados** no celular. Quando o dispositivo é removido pelo celular, o aplicativo descarta a sessão revogada.

Recuperar um socket é diferente de recuperar um disco perdido. No Render gratuito, a recuperação pode ser testada enquanto a instância e o banco permanecem disponíveis. Após suspensão, reinicialização ou novo deploy, o SQLite local pode ser descartado e o pareamento deve ser refeito. Para testar reinicialização com os mesmos dados, use o Docker Compose com volume persistente.

O teste consulta primeiro o número internacional autorizado. Quando o WhatsApp não encontra a forma exata, o aplicativo pode consultar a forma equivalente de um celular brasileiro com ou sem o nono dígito. Ele limita essa variação a prefixos históricos de celular, preservando DDI e DDD. O identificador retornado deve corresponder a um número autorizado ou ter um vínculo LID confirmado pelo Baileys. Respostas ambíguas, números diferentes ou LIDs sem vínculo interrompem o envio. Os registros de diagnóstico usam códigos sem números de telefone ou credenciais.

## Ativar envios reais

1. Após autorização para habilitar a agenda, pause o bot antes de trocar de modo, defina `WHATSAPP_VALIDATION=false` e `SIMULATION=false` em `.env` e reinicie a aplicação. Para Docker Compose, execute novamente `docker compose up -d` para aplicar o ambiente.
2. Obtenha autorização do contato para mensagens recorrentes. Registre no painel o número internacional completo, com o nono dígito se for o caso, e confirme o consentimento. A troca de modo pausa os envios e limpa a confirmação de consentimento. Se a pessoa revogar a autorização, desmarque a autorização ou pause os envios imediatamente.
3. Configure `GROQ_API_KEY` no ambiente. Uma chave salva pelo painel é usada quando a variável de ambiente estiver ausente. O modelo padrão é `openai/gpt-oss-20b`. Escolha os assuntos, o tom e as instruções adicionais para a IA.
4. Em **WhatsApp**, clique em **Conectar WhatsApp**. No celular, abra **Aparelhos conectados** e escaneie o QR. O acesso ao QR requer a mesma autenticação do painel. Se o WhatsApp revogar a sessão, conecte novamente pelo painel. Em caso de conflito de sessão, feche a outra instância antes de reconectar.
5. Gere uma prévia, configure um horário próximo dentro da janela e ative o bot. Confira o envio com o destinatário e reinicie a aplicação para testar a retomada da sessão.

### Agendamento e falhas

O Node-cron roda por minuto na janela da manhã em `America/Fortaleza`, e verifica a agenda ao iniciar e ao salvar a configuração. O bot pode recuperar um envio ao voltar ao ar na mesma manhã, do horário escolhido até o fim do minuto de 10h00. Falhas anteriores à chamada de envio permitem nova tentativa após cinco minutos, com o intervalo gravado no SQLite. Janelas perdidas são registradas sem reenviar mensagens antigas. A auditoria recupera até sete dias com a mesma configuração ativa e o banco preservado. Pausa, mudança de configuração ou revogação são reavaliadas após a geração e antes do envio.

A trava persistente limita o agendamento a uma tentativa por dia no modo real, inclusive se o número mudar no mesmo dia. Se cair a conexão durante o envio ou o processo terminar após a reserva, o histórico mostra **Resultado incerto** e a tentativa fica bloqueada. Uma mensagem já em trânsito ainda pode chegar depois de uma pausa.

O histórico distingue submissão local, aceitação pelo WhatsApp, entrega, leitura, falha e resultado incerto. Só os recibos recebidos para o ID registrado avançam o estado. Recibos podem faltar, especialmente quando o bot está desconectado ou a confirmação de leitura está desativada. Envios antigos gravados antes dessa melhoria aparecem como submetidos, pois o sistema não guardava os recibos.

### Geração e fallback

A Groq recebe o tom, as instruções de estilo, um assunto selecionado e as 20 perguntas recentes. Uma segunda consulta verifica se uma nova pergunta repete a intenção de uma anterior, mesmo com palavras diferentes. Um filtro local aplica sinônimos e compara conceitos com as 60 perguntas mais recentes. A forma normalizada é verificada contra todo o histórico. Esses filtros reduzem repetições sem prometer detectar todas as paráfrases. Mantenha o campo de estilo livre de dados pessoais. O número do contato, a sessão e as mensagens recebidas ficam fora da requisição.

Em **Configurar Groq**, clique em **Testar conexão com a Groq** para autenticar a chave e consultar os modelos sugeridos disponíveis. Selecione o modelo e clique em **Gerar prévia com a Groq**. A prévia usa o modelo selecionado e o estilo salvo, sem criar envio nem histórico. Para usar o mesmo modelo na agenda, salve a configuração. Caso a Groq retorne erro, a prévia com IA informa a falha. **Gerar exemplo local** é uma ação separada.

Se a Groq falhar, limitar requisições ou não produzir uma pergunta adequada em uma execução agendada, o bot usa uma mensagem local com o tom e os assuntos selecionados. O histórico indica a origem da mensagem. O catálogo local é finito e o bot mantém a prevenção de repetições quando ele se esgota. As instruções de estilo em texto livre são aplicadas pela Groq.

### Diagnóstico, alertas e backup

- `/healthz` é público e informa apenas se o SQLite está acessível. O diagnóstico autenticado mostra último ciclo da agenda, modo, conexão, espaço do banco, CPU acumulada e memória residente.
- Os alertas administrativos são registrados no SQLite. O navegador pode exibir notificações após autorização de quem usa o painel, enquanto a página está aberta. No modo real, `FAILURE_WEBHOOK_URL` pode apontar para um receptor HTTPS de sua escolha. `FAILURE_WEBHOOK_TOKEN` é opcional. O POST leva apenas o código do evento, o nome do aplicativo e o horário UTC, com limite por tipo de falha. A entrega do webhook depende de o bot e o receptor estarem disponíveis. O Render em simulação não usa o webhook.
- Para exportar, use **Baixar backup criptografado** no painel. O arquivo guarda configuração, sessão, histórico e registros em um snapshot SQLite cifrado. O limite de exportação é 24 MiB de SQLite. Guarde a `DATA_KEY` em local separado.
- Para restaurar, compile a aplicação, configure a mesma `DATA_KEY` no ambiente e rode `npm run restore -- caminho/bomdiaia.bomdiaia ./dados-restaurados`. A restauração autentica o backup, verifica o SQLite e se recusa a sobrescrever um banco existente. Pare a instância antiga, aponte `DATA_DIR` para o novo diretório ou mova o banco restaurado para um volume novo e inicie uma única instância. O estado volta pausado e exige confirmar o consentimento de novo. Use um backup recente para preservar a trava de envio do dia.
- Em simulação, o processo não carrega o Baileys. O agendamento evita despertar fora da janela e o painel reduz consultas, especialmente quando a aba está oculta.

### Segurança e riscos do WhatsApp

- O cofre SQLite cifra as credenciais e chaves do WhatsApp, a configuração e a chave Groq com AES-256-GCM. Use a mesma `DATA_KEY` para reabrir o volume. Histórico e eventos ficam no banco em texto legível, então restrinja o acesso ao volume e ao backup.
- O painel usa sessão temporária com cookie HttpOnly e SameSite=Strict, limitação no login e proteção contra requisições de origem cruzada. Em HTTPS, `SECURE_COOKIE=true` ativa a marca Secure. Reiniciar o processo exige entrar no painel novamente.
- O Baileys implementa um cliente não oficial. Mudanças no protocolo podem derrubar a conexão, exigir atualização ou novo pareamento. A automação pode acarretar restrições ou bloqueio da conta segundo os termos do serviço. O bot só prepara mensagens para um número com consentimento registrado e não instala manipuladores de resposta a mensagens recebidas. Consulte os [Termos de Serviço do WhatsApp](https://www.whatsapp.com/legal/terms-of-service).

## Render gratuito

O serviço independente **bomdiaia** roda em **validação do WhatsApp com agendamento bloqueado** no workspace **My Workspace**, com Docker, a branch `dev/bomdiaia`, cookies HTTPS e health check em `/healthz`. O serviço está disponível em [bomdiaia.onrender.com](https://bomdiaia.onrender.com). A senha está em `ADMIN_PASSWORD` na [página de ambiente do serviço](https://dashboard.render.com/web/srv-dci6ljqvcj2c73ehqiag/env). Consulte ou substitua o valor diretamente lá.

Em simulação, `GROQ_VERIFY_STARTUP=true` opcionalmente verifica a conexão e gera uma prévia na inicialização. O log de sucesso identifica o modelo e a origem da prévia. Mantenha essa variável em `false` no uso habitual para evitar chamadas em cada reinício.

**A arquitetura segue sem atender aos requisitos de produção no plano gratuito do Render.**

| Recurso | Impacto |
|---|---|
| Free Web Service | Adormece após 15 minutos sem tráfego de entrada. O Node-cron interno e o socket de saída do WhatsApp não fornecem um agendamento externo. O sistema de arquivos efêmero perde o SQLite ao suspender, reiniciar ou fazer redeploy. |
| Disco persistente | Disponível para serviços pagos compatíveis. A persistência do SQLite depende desse disco ou de um volume local equivalente. |
| Cron gerenciado e workers | Cron Jobs têm cobrança mínima de US$ 1/mês, usam UTC e não acessam disco persistente. Background workers não têm plano gratuito. |
| Workflows | A computação é faturada e o agendamento recorrente depende de um gatilho externo, como o Cron Job do Render. |
| Bancos gratuitos | O Postgres gratuito expira após 30 dias. O Key Value gratuito não persiste dados em disco. Trocar o banco também deixaria o problema da suspensão do processo em aberto. |
| Uso sem cartão | A documentação prevê suspensão de serviços gratuitos quando certas cotas são excedidas e não há método de pagamento. Horas gratuitas são compartilhadas pelo workspace. |

O Render mantém a configuração de ambiente e perde o banco SQLite local ao suspender, reiniciar ou implantar. Faça backup das configurações de teste que quiser guardar. O serviço existente **headbop-ai** ficou fora da implantação. A configuração de produção disponível é o Docker Compose com volume persistente e requer um host sempre ativo.

[Plano gratuito](https://render.com/docs/free) · [Discos](https://render.com/docs/disks) · [Cron Jobs](https://render.com/docs/cronjobs) · [Workflows](https://render.com/docs/workflows)

### Alternativas examinadas

- **Cloudflare Workers + D1** oferece cotas gratuitas para armazenamento e tem agendamento por Cron Triggers. O D1 exige um adaptador de persistência e o Workers usa outro runtime. O Docker e a sessão Baileys contínua não foram validados nessa arquitetura. [D1](https://developers.cloudflare.com/d1/platform/pricing/) · [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) · [Compatibilidade Node.js](https://developers.cloudflare.com/workers/runtime-apis/nodejs/)
- **GitHub Actions** oferece execução agendada sujeita a atrasos, e workflows públicos inativos podem ter agendamentos desativados. Os jobs não substituem o processo do WhatsApp nem o volume SQLite do Render. [Agendamento no GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
- **Um host existente sempre ativo** permite usar o Docker Compose e um volume próprio sem comprar outro serviço, quando esse host já está disponível. Nenhum host gratuito que mantenha a sessão e os agendamentos de ponta a ponta foi validado.

## Referência técnica

A análise de [whatsapp-figurinhas-com-som no commit 65190ee](https://github.com/coelhobugado/whatsapp-figurinhas-com-som/tree/65190ee) cobriu `src/bot.ts`, os pontos de entrada de pareamento, `wa-version.ts` e o tratamento de sessão revogada, conflito e reconexão. O BomDiaIA adotou os conceitos de distinguir falhas definitivas das temporárias e tratar o reinício após pareamento como esperado. A implementação aqui é própria, incluindo armazenamento transacional criptografado no lugar de arquivos de autenticação em claro. O projeto de referência é MIT e nenhum trecho dele foi incorporado.

## Módulos

- `whatsapp.ts` controla pareamento, persistência de chaves, reconexão e o transporte para um contato individual.
- `groq.ts` gera e valida mensagens, filtra repetições e produz amostras locais no modo de simulação.
- `scheduler.ts` aplica o calendário, verifica consentimento e coordena a tentativa de envio.
- `store.ts` implementa cofre, histórico, reserva diária e eventos.
- `web.ts` protege o painel e expõe as rotas administrativas. `views/` e `public/` contêm a interface.

A validação de produção exige pareamento real com consentimento, chave Groq ativa, entrega confirmada, reinício com a sessão preservada e execução agendada no host de destino.
