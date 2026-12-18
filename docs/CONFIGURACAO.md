# Configuração

Use `.env.example` como contrato de configuração local. No Render, defina as variáveis na área **Environment**.

| Variável | Finalidade |
|---|---|
| `ADMIN_PASSWORD` | Senha administrativa, entre 16 e 256 caracteres |
| `DATA_KEY` | Chave de 32 bytes em Base64 para o cofre e backups |
| `SIMULATION` | Ativa a simulação. Padrão `true` |
| `WHATSAPP_VALIDATION` | Habilita pareamento e teste real com a agenda bloqueada. Tem prioridade sobre `SIMULATION` |
| `HOST`, `PORT`, `DATA_DIR` | Interface de escuta, porta e pasta SQLite. Padrões locais `127.0.0.1`, `3000` e `./data` |
| `DATABASE_PROVIDER` | `sqlite` para armazenamento local ou `postgres` para Supabase |
| `DATABASE_URL` | URL PostgreSQL do Session pooler. Só deve existir no servidor |
| `DATABASE_SSL_CA` | PEM confiável quando o endpoint exigir uma CA fora do conjunto padrão do Node.js |
| `SECURE_COOKIE` | Use `true` quando o painel for acessado por HTTPS |
| `GROQ_API_KEY` | Chave do provedor, com prioridade sobre uma chave gravada pelo painel |
| `GROQ_VERIFY_STARTUP` | Verifica a conexão e gera uma prévia no início em simulação ou validação. Padrão `false` |
| `FAILURE_WEBHOOK_URL`, `FAILURE_WEBHOOK_TOKEN` | Receptor HTTPS e token opcionais para alertas no modo real |

## Modos

| Modo | Variáveis | WhatsApp e agenda |
|---|---|---|
| Simulação | `SIMULATION=true`, `WHATSAPP_VALIDATION=false` | Sem conexão WhatsApp. A agenda pode registrar mensagens simuladas |
| Validação | `WHATSAPP_VALIDATION=true` | WhatsApp real, teste individual mediante confirmação e agenda bloqueada |
| Real | `SIMULATION=false`, `WHATSAPP_VALIDATION=false` | WhatsApp real, com agenda somente após consentimento salvo e ativação no painel |

Mudar de modo pausa o bot. A passagem de validação para real preserva o consentimento já registrado para o mesmo número. Nas demais mudanças de modo, confirme o consentimento novamente. No modo real, **Ativar envios** consulta o WhatsApp para confirmar a identidade do destinatário salvo. Ao trocar o número, salve a autorização do novo destinatário e ative a agenda em uma ação separada.

## Groq e estilo

Em **Configurar Groq**, teste a conexão e escolha um modelo disponível. Salve tom, assuntos, instruções de estilo e modelo para a agenda. A prévia explícita utiliza o modelo selecionado e o estilo salvo. No teste individual, o modelo é fixo em `openai/gpt-oss-20b`. Os textos de estilo devem ficar livres de dados pessoais.

## WhatsApp e destinatário

No modo de validação, faça login, clique em **Conectar WhatsApp** e escaneie o QR em **Aparelhos conectados** no celular. Salve o contato único em formato E.164 com `+`, DDI, código de área e número. Registre o consentimento somente após obter autorização para a finalidade pretendida. Se a autorização acabar, retire a confirmação no painel e pause a rotina.

Use **Testar recuperação da sessão** quando quiser reabrir o socket com o estado salvo, ou **Desconectar WhatsApp** para encerrar o vínculo. Para o teste individual, selecione o contato salvo, gere e revise a prévia e confirme o envio. Confira os recibos no histórico e, se necessário, a entrega no aparelho do destinatário.

## Horário e frequência

Configure um horário inicial de 07:00 a 10:00 e os dias da semana. O fuso é sempre `America/Fortaleza`. O modo de validação permite preparar a configuração, com a opção de ativar a agenda bloqueada. Consulte [Funcionamento](FUNCIONAMENTO.md) para as regras de retentativa e de janelas perdidas.
