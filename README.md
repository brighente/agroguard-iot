<p align="center">
  <img src="frontend/public/brand/agroguard-logo.png" alt="AgroGuard" width="320">
</p>

# 🌱 AgroGuard

**AgroGuard** é um sistema de Internet das Coisas (IoT) para monitorar e automatizar uma estufa agrícola. Foi desenvolvido como trabalho da disciplina de **Internet das Coisas**, na **6ª fase do curso de Ciência da Computação** da **UNESC**.

Um **ESP32** com sensor **DHT11** mede a temperatura e a umidade do ambiente e controla a ventilação por um **relé**. O LED de alerta é acionado quando os valores saem dos limites configurados. A automação e os alertas são calculados na própria placa, então a estufa continua protegida mesmo sem internet. As leituras chegam por **MQTT** (broker Mosquitto autenticado) a um backend que guarda o histórico e atualiza o painel web em tempo real por **Server-Sent Events**.

O objetivo é auxiliar pequenos e médios produtores no acompanhamento das condições da estufa e na identificação de situações potencialmente favoráveis ao desenvolvimento de doenças fúngicas.

## ✨ Funcionalidades

- 📡 Monitoramento em tempo real de temperatura, umidade, estado da ventilação e conexão do dispositivo
- 🌀 Automação da ventilação com histerese, executada no próprio ESP32
- 🚨 Alertas quando os valores saem das faixas configuradas
- ⚙️ Configuração remota dos parâmetros, com versionamento e confirmação de aplicação pela placa
- 📊 Histórico de leituras e alertas
- 🔐 Painel protegido por login
- 🕒 Servidor NTP local para redes que bloqueiam NTP externo (como a da universidade)

## 🧰 Tecnologias

| Camada | Tecnologias |
| --- | --- |
| Dispositivo | ESP32, DHT11, relé, LED, Arduino/PlatformIO |
| Comunicação | MQTT (Mosquitto), NTP |
| Backend | Node.js, Fastify, TypeScript, Prisma, SQLite |
| Frontend | React, TypeScript, Vite, Nginx |
| Infraestrutura | Docker e Docker Compose |

> ⚠️ Projeto acadêmico. Os limites e tempos padrão servem apenas para fins didáticos e precisam ser validados para cada cultivo.

## 👥 Equipe

- João Vitor Brighente de Souza
- Aleckssander de Souza Rodrigues
- Evandro da Cunha Filho
- Vitor Gabriel Covre

**Professor:** Valter Blauth Junior. **Disciplina:** Internet das Coisas, UNESC.

---

Toda a instalação e execução ocorre em containers; não é necessário instalar Node.js ou executar npm no computador.

## Iniciar o sistema

O sistema recebe dados somente do ESP32 físico; não há mais modo simulador. Pré-requisitos: Docker Engine em execução e Docker Compose.

1. Copie `.env.example` para `.env` (se ainda não existir) e ajuste:
   - `MQTT_BIND_IP`: IP LAN do computador na rede em que o ESP32 vai conectar. O mesmo IP vai em `MQTT_HOST` no firmware. O IP precisa existir na máquina no momento de subir o broker; liberar `0.0.0.0` expõe a porta a todas as interfaces do host, então use somente em rede controlada.
   - `DEVICE_ID`: igual ao `DEVICE_ID` do firmware (padrão `estufa-fisica-01`).
   - `MQTT_PASSWORD` e `ADMIN_PASSWORD`: credenciais próprias. `.env` não deve ser versionado.
2. Na pasta do projeto:

```bash
docker compose up -d --build --remove-orphans
```

3. Abra **http://localhost:8080** e entre com `ADMIN_PASSWORD` (padrão local: **agroguard-local-2026**).
4. Grave o firmware no ESP32 (veja [firmware/README.md](firmware/README.md)). O painel mostra o dispositivo online após a placa sincronizar o horário por NTP, conectar ao MQTT e enviar a primeira leitura.

Serviços criados:

- `frontend`: arquivos da interface servidos pelo Nginx e proxy da API/SSE;
- `backend`: API, autenticação, integração MQTT e histórico SQLite;
- `mqtt`: broker autenticado, com persistência.
- `ntp`: servidor de horário local para o ESP32 (`infra/ntp-server.mjs`), porque redes como a da universidade bloqueiam NTP externo. O firmware consulta primeiro o IP do broker.

Os comandos npm existem no Dockerfile porque Node.js usa npm para instalar e compilar a aplicação **dentro da imagem**. Eles não precisam ser executados no host. O lockfile fixa as versões resolvidas; builds usam `npm ci`.

## Usar o painel

1. Na visão geral, acompanhe temperatura, umidade, ventilação (estado do relé informado pela placa) e comunicação.
2. Em Configurações, salve alterações: a versão fica pendente até a placa confirmar que aplicou.
3. Consulte Histórico e Alertas.

Os valores e tempos iniciais são exclusivamente didáticos. Precisam ser validados para o cultivo escolhido. O sistema indica condições ambientais; não diagnostica doenças fúngicas. O estado exibido da ventilação representa o relé informado pelo dispositivo, sem comprovação de rotação do motor.

## Firmwares do ESP32

| Pasta | Circuito | Uso |
| --- | --- | --- |
| [firmware/AgroGuardTesteLed](firmware/AgroGuardTesteLed) | DHT11 + LED | Teste de conexão: o LED faz o papel da ventilação |
| [firmware/AgroGuard](firmware/AgroGuard) | DHT11 + relé/motor + LED de alerta | Firmware completo |

Ambos seguem o contrato de [docs/mqtt.md](docs/mqtt.md) e calculam automação e alertas na própria placa, inclusive sem internet. Pinos: DHT11 no D5 (GPIO 5), LED no D2 (GPIO 2) e relé no D15 (GPIO 15).

## Comandos úteis

```bash
docker compose ps
docker compose logs --tail=100 backend mqtt
docker compose logs -f mqtt          # ver o ESP32 conectando ao broker
docker compose up -d --build
docker compose stop
docker compose down
```

`down` preserva os volumes. **Não use `down -v` para uma parada normal**: essa opção apaga o banco e a persistência MQTT. O banco fica em `/data/agroguard.db`, dentro do volume `agroguard_database`. Não existe um container de banco separado.

Ao editar o código, repita `docker compose up -d --build`. Esta versão usa builds de imagem, sem live reload ou instalação de dependências no host.

Se o download de dependências no build falhar com `EAI_AGAIN` por causa do DNS da rede bridge do Docker, há uma alternativa que usa a rede do host somente durante o build:

```bash
docker compose -f compose.yaml -f compose.build-host.yaml build
docker compose up -d --no-build
```

O lockfile inclui versões corrigidas de `effect` e `deepmerge-ts`, dependências transitivas da ferramenta Prisma 6. Os overrides em `package.json` mantêm essas correções; geração do cliente e aplicação das migrações devem ser verificadas ao atualizá-los.

## Verificações

O build executa a checagem de tipos do servidor e da interface, compila ambos e roda os testes das regras, validação de sensor e histerese.

Para repetir os testes unitários na imagem:

```bash
docker compose exec backend npm test
```

O teste de integração abaixo exercita login, proteção de origem, SSE, histórico, alertas, validação de parâmetros e encerramento de sessão. Não precisa da placa ligada e não envia configurações novas ao ESP32:

```bash
docker compose exec backend node tests/integration.mjs
```

A configuração local usa MQTT sem TLS e HTTP. Para acesso pela internet será necessário configurar HTTPS, MQTT com TLS, credenciais próprias e cookie seguro (`COOKIE_SECURE=true` no backend). A versão atual é destinada a uso local acadêmico.

## Estrutura

```text
backend/
  prisma/           Modelo SQLite e migração inicial versionada
  src/              API Fastify, autenticação, SSE e consumidor MQTT
frontend/
  src/              Interface React e estilos responsivos
shared/             Validação e regras de domínio (backend e testes)
firmware/           Firmware do ESP32 (Arduino/PlatformIO)
infra/              Nginx e Mosquitto
tests/              Testes unitários e de integração
docs/               Contrato de comunicação
```

As migrações são aplicadas no início do backend com `prisma migrate deploy`. Não use `db push` para substituir o histórico de migrações. Alterações futuras no modelo devem incluir uma nova migração.

## Limites da primeira versão

- Um responsável, uma estufa e um dispositivo por instância.
- Sessões duram 12 horas e usam cookie HttpOnly. Há limitação de tentativas de login no processo do backend.
- Sem acionamento manual do ventilador, notificações externas ou cadastro de múltiplos usuários.
- Sem armazenamento offline/reenvio do ESP32. Telemetria desta versão é ao vivo e exige relógio sincronizado; o contrato não promete recuperar medições perdidas.
- Históricos são agregados em até aproximadamente 240 intervalos por consulta; a tabela mostra as 30 leituras mais recentes do período. Alertas mostram as últimas 100 ocorrências. Os registros não são apagados automaticamente.
- O PDF original foi preservado. A decisão de substituir Node-RED pela aplicação própria está refletida neste projeto.
