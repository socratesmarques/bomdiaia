# Contexto

O BomDiaIA nasceu para automatizar uma saudação de bom dia acompanhada de uma pergunta curta e variada. A finalidade é manter uma conversa leve com uma pessoa que concordou em receber a mensagem no WhatsApp pessoal. O painel reúne a configuração da rotina e a confirmação de um teste individual.

## Escopo da primeira versão

- Um único destinatário autorizado por instância e conteúdo em português brasileiro.
- Simulação local, modo de validação com WhatsApp real e um modo separado para a agenda.
- Prévia da Groq e envio de teste após revisão e confirmação explícita.
- Agenda entre 07:00 e 10:00 em `America/Fortaleza`, histórico e registro das confirmações disponíveis.

O modo de validação é o adotado no serviço hospedado. Ele permite pareamento e teste manual com o agendamento bloqueado no servidor.

## Referência técnica

A análise do projeto [whatsapp-figurinhas-com-som, revisão 65190ee](https://github.com/coelhobugado/whatsapp-figurinhas-com-som/tree/65190ee) orientou o estudo de pareamento, recuperação de sessão, tratamento de desconexões e normalização de números brasileiros e identificadores PN/LID. O projeto de referência é MIT. A implementação do BomDiaIA é própria, incluindo o armazenamento das credenciais em um cofre SQLite e a verificação explícita do destinatário autorizado.

Consulte [Arquitetura](ARQUITETURA.md), [Testes](TESTES.md) e [Limitações](LIMITACOES.md) para separar o escopo implementado da validação em produção.
