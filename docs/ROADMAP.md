# Roadmap

## Antes de ativar a agenda real

1. Validar um host disponível continuamente com volume persistente e custos autorizados.
2. Testar reinicialização do processo com recuperação da sessão a partir do volume e testar a restauração de um backup recente nesse ambiente.
3. Confirmar desconexão no aparelho, entrega, leitura quando disponível e o recebimento de alertas externos.
4. Com autorização explícita e consentimento atual do destinatário, observar um ciclo agendado real, incluindo retentativa dentro da janela e comportamento de janelas perdidas.

## Manutenção da primeira versão

- Automatizar verificações de regressão no GitHub, incluindo o fluxo crítico do painel com uma Groq e um WhatsApp simulados.
- Manter um roteiro de atualização do Baileys e dos modelos Groq. Testar a resolução PN/LID e a migração do SQLite antes de publicar mudanças.
- Melhorar a visibilidade de retentativas e alertas com métricas agregadas, preservando a privacidade dos contatos.
- Avaliar retenção e descarte de histórico e backups, com verificação de recuperação.
- Revisar a experiência de revogação de consentimento e de conexão após interrupções.

O roadmap descreve trabalho pendente. Nenhum item autoriza ativar o agendamento automático, enviar mensagens ou contratar recursos.
