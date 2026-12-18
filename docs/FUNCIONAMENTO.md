# Funcionamento

## Geração

1. O gerador lê o tom, os assuntos, o estilo e o modelo selecionados. O modelo padrão é `openai/gpt-oss-20b`.
2. Quando há chave disponível, a Groq recebe instruções, uma ideia de assunto e até 20 perguntas recentes. A resposta precisa ter saudação e pergunta válidas. O filtro local compara até 60 perguntas recentes por conceitos e sinônimos, e a agenda verifica a forma normalizada contra o histórico do modo.
3. Quando há perguntas recentes, uma segunda consulta à Groq pode rejeitar uma candidata semanticamente repetida.
4. Uma prévia solicitada à Groq mostra a falha se a API estiver indisponível. **Gerar exemplo local** consulta o catálogo sem rede. Em uma execução agendada, o catálogo local serve de reserva se a IA falhar. O histórico indica a origem do conteúdo.

## Envio manual em validação

1. O operador conecta a conta por QR no painel autenticado e salva um destinatário que autorizou o teste.
2. Em **Teste individual**, seleciona o contato salvo e usa **Preparar mensagem com a Groq**. Esse fluxo usa `openai/gpt-oss-20b` e mantém o número fora da requisição à Groq.
3. O servidor guarda a prévia por dez minutos, vinculada à sessão autenticada e à revisão da configuração. Depois de revisar texto e destinatário, o operador confirma o envio. Mudança de configuração ou expiração exige nova prévia.
4. O Baileys consulta o número internacional. Para um móvel brasileiro com prefixo legado compatível, pode consultar a forma equivalente com ou sem nono dígito, preservando DDI e DDD. O endereço retornado precisa corresponder ao contato autorizado. Um LID exige vínculo confirmado com o PN. Resultados divergentes, ambíguos ou sem vínculo encerram a tentativa.
5. O servidor reserva o identificador e envia exatamente o texto revisado. Repetir a mesma confirmação não cria outro envio. Uma falha de resultado incerto exige conferência antes de qualquer nova tentativa.

## Agenda

A agenda roda no modo de simulação para registrar testes sem WhatsApp ou no modo real, se ativada com consentimento. No modo de validação, tanto o início do cron quanto a execução de uma rodada ficam bloqueados.

A rotina verifica a configuração ao iniciar, ao salvar e a cada minuto na janela da manhã. A data é calculada em `America/Fortaleza`. O envio fica elegível do horário salvo até o fim do minuto de 10:00, nos dias escolhidos. Falhas anteriores à chamada de envio permitem uma nova tentativa após cinco minutos dentro da janela. Com o banco preservado, a auditoria registra até sete dias de janelas perdidas para a mesma configuração ativa.

Antes de enviar, o sistema confere conexão, autorização e revisão vigente e grava a reserva diária. A reserva é por dia e modo, inclusive quando o número é alterado durante o dia. Janelas antigas geram registros, sem disparar mensagens atrasadas.

## Sessão e recibos

O QR inicial vincula o dispositivo. Após o pareamento, o Baileys reabre a conexão com credenciais cifradas do SQLite. O teste de recuperação fecha o socket e inicia outro, usando a mesma sessão salva. A desconexão solicita a remoção do vínculo e apaga as credenciais locais.

| Estado exibido | Significado |
|---|---|
| Aguardando confirmação | A chamada de envio foi submetida pelo cliente |
| Aceita pelo WhatsApp | O servidor do WhatsApp reconheceu a mensagem |
| Entregue | Foi recebido um recibo de entrega |
| Lida | Foi recebido um recibo de leitura |
| Falha confirmada | O WhatsApp informou falha |
| Resultado incerto | A tentativa ficou sem resultado inequívoco |
| Simulada | A agenda registrou a mensagem localmente no modo de simulação |

Somente eventos do ID correspondente avançam o histórico. A ausência de um recibo, especialmente de leitura, deixa o registro no último estado conhecido.
