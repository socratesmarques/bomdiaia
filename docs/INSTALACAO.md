# Instalação

## Pré-requisitos

- Git e Node.js 22.16 ou superior para execução nativa e testes.
- Docker com Compose v2 para execução em contêiner.
- Uma chave Groq apenas para geração com IA. O exemplo local pode funcionar sem ela.
- Acesso ao próprio WhatsApp pelo celular para pareamento no modo de validação.

## Preparar o ambiente

Clone o [repositório](https://github.com/socratesmarques/bomdiaia), entre na pasta do projeto e copie `.env.example` para `.env`. Defina uma senha de 16 a 256 caracteres em `ADMIN_PASSWORD` e grave em `DATA_KEY` o valor gerado abaixo.

```sh
node -p "require('node:crypto').randomBytes(32).toString('base64')"
```

Mantenha `SIMULATION=true` e `WHATSAPP_VALIDATION=false` no primeiro acesso. Guarde a chave em local separado e confira [Configuração](CONFIGURACAO.md) antes de conectar uma conta real.

## Node.js

```sh
npm ci
npm run build
npm start
```

Abra [http://127.0.0.1:3000](http://127.0.0.1:3000) e entre com a senha configurada. A aplicação cria o diretório definido em `DATA_DIR` se necessário. Use `npm test` para compilar e executar os testes.

## Docker Compose

```sh
docker compose up --build -d
docker compose ps
docker compose logs -f bomdiaia
```

Abra o mesmo endereço local. O contêiner usa a porta interna 3000 e o Compose publica a porta configurada em `PORT` apenas no loopback do host. O volume `bomdiaia-data` persiste o banco em `/app/data`. Depois de mudar o ambiente, rode `docker compose up -d` para aplicar. `docker compose down` para o serviço e preserva o volume. Acrescentar `--volumes` remove os dados.

Em acesso remoto, use um túnel SSH ou um proxy HTTPS de confiança. Para um endereço HTTPS, configure `SECURE_COOKIE=true`. Confira [Segurança](SEGURANCA.md) antes de expor o painel.

## Backup e restauração

Baixe o arquivo em **Diagnóstico e backup**. O snapshot do SQLite é cifrado e o tamanho máximo da exportação é 24 MiB de banco. Guarde o arquivo e a chave em locais separados. Para restaurar, use a mesma `DATA_KEY` e um diretório de destino novo.

```sh
npm run build
npm run restore -- ./arquivo.bomdiaia ./dados-restaurados
```

Pare a instância antiga antes de usar os dados restaurados. Aponte `DATA_DIR` para o novo diretório na execução nativa, ou coloque o banco restaurado em um volume Compose novo e monte-o em `/app/data`. O comando se recusa a sobrescrever um banco. A restauração pausa os envios e limpa a confirmação de consentimento. Uma sessão revogada no WhatsApp precisa de novo pareamento.
