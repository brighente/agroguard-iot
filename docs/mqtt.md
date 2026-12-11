# Contrato MQTT v1

Broker local: `mqtt://mqtt:1883` entre containers. Para o ESP32, usar o endereço do host e uma porta acessível na rede local. Autenticação é obrigatória; usuário e senha são configurados no Compose ou `.env`. A configuração usa um usuário compartilhado entre backend e dispositivo, restrito ao prefixo `agroguard/#`. Credenciais individuais e ACL por dispositivo ficam como evolução futura.

Prefixo: `agroguard/{deviceId}`. O identificador aceita letras ASCII, números, hífen e sublinhado, até 80 caracteres. O dispositivo e o backend precisam usar o mesmo identificador. `source` deve ser sempre `physical`. Mensagens com outra origem ou identificador são rejeitadas ou ignoradas.

| Sufixo do tópico       | Publicador            | QoS | Retain | Finalidade                                               |
| ---------------------- | --------------------- | --- | ------ | -------------------------------------------------------- |
| `/telemetry`           | Dispositivo           | 1   | Não    | Leitura e estado local (6 s no firmware completo, 3 s no teste LED) |
| `/availability`        | Dispositivo/Last Will | 1   | Sim    | Nascimento e desconexão                                  |
| `/config/desired`      | Backend               | 1   | Sim    | Versão de configuração desejada                          |
| `/config/reported`     | Dispositivo           | 1   | Sim    | Confirmação de aplicação                                 |

## Telemetria

```json
{
  "schemaVersion": 1,
  "deviceId": "estufa-fisica-01",
  "source": "physical",
  "bootId": "a3af37bc-2071-41a4-8044-fec07a6ae8ed",
  "sequence": 1,
  "measuredAt": "2026-11-06T22:00:00.000Z",
  "temperature": 25.1,
  "humidity": 62.3,
  "sensorValid": true,
  "fanOn": false,
  "level": "normal",
  "elevatedSeconds": 0,
  "configVersion": 1
}
```

- `bootId`: novo identificador aleatório a cada inicialização, preservado em reconexões da mesma execução.
- `sequence`: inteiro crescente por inicialização. A combinação dispositivo + boot + sequência é única no banco. Duplicatas são ignoradas.
- `measuredAt`: UTC ISO 8601, relógio sincronizado; mensagens com diferença acima de 60 segundos do servidor são rejeitadas. `receivedAt` é gerado pelo backend.
- `temperature`: graus Celsius; `humidity`: umidade relativa em porcentagem.
- `sensorValid=false` exige `temperature=null`, `humidity=null` e `level="unknown"`. Não reutilizar valores antigos como leitura válida.
- `level`: `normal`, `attention`, `high` ou `unknown`, calculado localmente pelo dispositivo.
- `fanOn`: estado de acionamento do relé, não detecção de movimento do motor.
- `elevatedSeconds`: tempo contínuo acima do limite de atenção.
- `configVersion`: versão efetivamente usada pelo dispositivo.
- Todas as chaves são obrigatórias. Campos desconhecidos e payloads maiores que 16 KiB são rejeitados.

Somente telemetria nova, sem retain, comprova comunicação atual. A ausência de leituras novas por 15 segundos, perda do broker ou disponibilidade offline leva o painel a exibir desconexão. Após reinício do backend, uma leitura persistida não basta para mostrar o dispositivo online.

O protocolo v1 não suporta backfill de medições offline. Leituras com horário anterior à última aceita também são ignoradas. Para acrescentar backfill futuramente, será necessário separar ingestão histórica de atualização de estado ao vivo.

## Disponibilidade

```json
{
  "schemaVersion": 1,
  "deviceId": "estufa-fisica-01",
  "source": "physical",
  "bootId": "a3af37bc-2071-41a4-8044-fec07a6ae8ed",
  "status": "online"
}
```

Publicar `online` ao conectar. Configurar Last Will idêntico com `status="offline"`, QoS 1 e retain. Publicar `offline` também antes de desligamento normal. Disponibilidade online sozinha não substitui uma leitura recente. O backend pode republicar a configuração desejada após o nascimento do dispositivo.

## Configuração desejada

```json
{
  "schemaVersion": 1,
  "deviceId": "estufa-fisica-01",
  "version": 1,
  "settings": {
    "fanOnTemperature": 30,
    "fanOffTemperature": 27,
    "fanOnHumidity": 80,
    "fanOffHumidity": 72,
    "attentionHumidity": 75,
    "highHumidity": 85,
    "attentionSeconds": 15,
    "highSeconds": 35
  }
}
```

O dispositivo valida, aplica e persiste a configuração antes de confirmar. Receber a mesma versão deve ser idempotente; versões anteriores não devem substituir a atual. Na primeira inicialização sem configuração recebida, o firmware usa os parâmetros locais padrão e mantém o controle autônomo. O firmware de teste do LED mantém a configuração recebida apenas na RAM.

Confirmação após aplicação:

```json
{
  "schemaVersion": 1,
  "deviceId": "estufa-fisica-01",
  "source": "physical",
  "version": 1,
  "status": "applied"
}
```

A interface mantém a versão desejada pendente até receber confirmação correspondente. O backend ignora confirmações de outras versões. Falhas ou rejeições não têm mensagem específica nesta primeira versão: a configuração permanece pendente. Uma nova solicitação substitui a pendência anterior, sem apagar o histórico de versões. A API recebe `expectedVersion` para impedir que uma tela antiga sobrescreva alterações recentes.

## Regras

- Ligar ventilação se temperatura **ou** umidade atingir o respectivo limite de acionamento.
- Desligar somente se temperatura **e** umidade estiverem abaixo ou iguais aos limites de desligamento.
- Usar limites de desligamento inferiores aos de acionamento, formando a histerese.
- Atenção exige permanência contínua acima do limite de atenção.
- Alerta alto usa um contador separado, contínuo acima do limite alto. Atingir esse limite não aproveita tempo passado abaixo dele.
- Interromper o respectivo contador quando a condição deixar de existir; falha do sensor interrompe ambos.
- Em falha do sensor, o firmware completo aciona a ventilação (`FAN_ON_SENSOR_FAILURE`); o firmware de teste apaga o LED.
- O firmware completo respeita um intervalo mínimo de 10 s entre mudanças do relé.

O backend registra mudanças de condição como ocorrências, sem repetir um alerta a cada leitura. Ao mudar de condição, o acompanhamento anterior é encerrado. Se a mudança foi desconexão, esse encerramento não significa que as condições da estufa melhoraram.
