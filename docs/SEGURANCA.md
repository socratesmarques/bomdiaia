# Segurança

## Painel e pareamento

O painel exige senha administrativa e usa sessões em memória com validade de oito horas. A verificação da senha usa scrypt. O cookie é HttpOnly e SameSite=Strict. Em HTTPS, `SECURE_COOKIE=true` acrescenta Secure e o prefixo `__Host-`. O login limita tentativas no processo. Rotas de alteração validam o cabeçalho esperado e recusam requisições entre origens. A política de conteúdo impede enquadramento do painel e limita origens de recursos.

A prévia manual, o QR, a configuração, o diagnóstico detalhado e o backup exigem autenticação. A resposta do QR usa `Cache-Control: no-store`. O health check público informa apenas se o SQLite está acessível. Reiniciar a aplicação encerra os logins do painel. O ciclo da sessão do WhatsApp depende da conservação do SQLite e do vínculo no celular.

## Credenciais e armazenamento

- O cofre usa AES-256-GCM para cifrar a configuração, os dados de autenticação do Baileys e a chave Groq salva no painel.
- O histórico e os eventos são legíveis para quem tem acesso direto ao banco. Restrinja o acesso ao arquivo ou à conexão PostgreSQL. Backups exportados pelo painel são cifrados com a chave de dados.
- Guarde `DATA_KEY` separadamente dos backups. O volume existente exige a mesma chave. Trocar o valor isoladamente impede abrir o cofre anterior.
- Mantenha `.env`, cookies, QR Codes, arquivos SQLite, sessões e backups fora do Git, de capturas públicas e de mensagens de suporte.
- Ao investigar erros, use os códigos de evento. Evite copiar respostas brutas do Baileys, da Groq ou das ferramentas de deploy.
- A URL PostgreSQL fica no ambiente do servidor e nunca deve aparecer em saídas, artefatos ou navegador. O driver valida certificado e nome do host. As migrations usam um esquema privado com RLS e retiram privilégios das funções da Data API. Mantenha o esquema fora da lista de esquemas expostos.
- A sessão do Baileys é cifrada também em PostgreSQL. Controle o acesso ao banco e a `DATA_KEY` separadamente. Uma credencial de rede válida não substitui a chave do cofre.

## Consentimento e privacidade

Salve somente o contato que autorizou o tipo de envio pretendido. O painel mantém o estado dessa autorização junto da configuração. Trocar de modo ou restaurar o banco volta com a agenda pausada e exige registrar novamente o consentimento. Uma alteração ainda não salva no painel não muda a regra vigente no servidor.

O envio manual vincula a prévia à sessão autenticada, à revisão da configuração e ao destinatário autorizado. O servidor revalida essa associação antes da tentativa. Se a consulta do WhatsApp devolver identidade incompatível ou ambígua, o envio é interrompido. Registros de diagnóstico de destinatário usam códigos, sem número ou identificador bruto.

A Groq recebe tom, estilo, assunto e histórico recente de perguntas do modo, além dos dados usados na checagem semântica. A requisição não inclui número do contato, mensagens recebidas, sessão do WhatsApp ou credenciais administrativas. Evite escrever dados pessoais em instruções e assuntos. O webhook opcional transmite nome do aplicativo, código de evento e horário, via HTTPS.

## Operação

Use o modo de validação para testes por QR e para envios aprovados individualmente. Evite usar uma conta de valor crítico sem entender os riscos de um cliente WhatsApp não oficial. Caso encerre o teste, confira o dispositivo em **Aparelhos conectados**. Consulte os [Termos do WhatsApp](https://www.whatsapp.com/legal/terms-of-service) e as [limitações do projeto](LIMITACOES.md).
