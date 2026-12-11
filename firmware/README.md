# Firmware AgroGuard — ESP32 sem OLED

Há dois firmwares para NodeMCU/DevKit com ESP32 clássico. Ambos falam o mesmo contrato MQTT ([docs/mqtt.md](../docs/mqtt.md)) e aparecem do mesmo jeito no painel web.

| Pasta | Circuito | O que faz |
| --- | --- | --- |
| `AgroGuardTesteLed/` | DHT11 no D5 + LED no D2 | **Teste de conexão.** O LED faz o papel da ventilação: acende quando a ventilação deveria ligar e apaga quando deveria desligar. |
| `AgroGuard/` | DHT11 no D5 + relé no D15 + LED no D2 | **Firmware completo.** O relé aciona o motor; o LED sinaliza alertas. |

Comece pelo `AgroGuardTesteLed`. Quando o relé e o motor estiverem montados, grave o `AgroGuard`.

## Firmware de teste (DHT11 + LED)

1. Abra `AgroGuardTesteLed/AgroGuardTesteLed.ino` na Arduino IDE.
2. Confira `AgroGuardTesteLed/AgroGuardConfig.h` (Wi-Fi, IP do broker, senha MQTT, `DEVICE_ID`). Ele é uma cópia do arquivo do firmware completo; se mudar um, mude o outro. Os pinos de relé e o `FAN_ON_SENSOR_FAILURE` desse arquivo não são usados no teste.
3. Grave e abra o Monitor Serial em 115200. Ao ligar, o LED pisca 3 vezes (autoteste da ligação no D2).
4. Sequência esperada no Monitor Serial: leituras `T=... | UR=... | LED (ventilacao)=...`, `WiFi conectado`, `Relogio UTC pronto`, `MQTT conectado`, `Configuracao vN aplicada`.
5. No painel, o dispositivo fica **Online** e "Ventilação" mostra **Acionada** quando o LED está aceso.

Como forçar o LED a acender:

- **Pela placa:** sopre ou segure o sensor até a umidade passar de 80% (ou a temperatura de 30 °C). Ele apaga quando a temperatura fica em 27 °C ou menos **e** a umidade em 72% ou menos.
- **Pelo painel (testa a conexão nos dois sentidos):** em Configurações, coloque "Liga em" da temperatura abaixo da temperatura ambiente (por exemplo 20 °C liga e 18 °C desliga) e salve. Em poucos segundos a versão aparece como aplicada e o LED acende. Volte aos valores originais para apagar.

Diferenças em relação ao completo: leitura a cada 3 s, configuração mantida só na RAM (após reiniciar a placa, o backend reenvia), sem intervalo mínimo entre trocas e, em falha do sensor, o LED apaga.

Códigos comuns de `MQTT indisponivel`: `-2` significa que a placa não alcançou o broker (IP errado, outra rede, firewall ou broker parado); `4` ou `5` significam usuário ou senha MQTT errados.

## Diagnóstico do DHT11

`DiagnosticoDHT/DiagnosticoDHT.ino` não usa Wi-Fi nem MQTT. A cada 3 s ele lê o sensor no D5 de dois jeitos: por uma leitura "crua", que mostra em que etapa a comunicação falha (linha em repouso, resposta do sensor, bits recebidos, checksum), e pela biblioteca Adafruit. A biblioteca já ativa o pull-up interno do ESP32, então o DHT11 de 4 pinos funciona sem resistor externo.

## Trocar de rede

Conecte o notebook à mesma rede do ESP32 e, na pasta do projeto, rode `sh infra/usar-ip-da-rede.sh`. O script atualiza `MQTT_BIND_IP` no `.env` e `MQTT_HOST` nos `AgroGuardConfig.h`, recria o broker e o backend. Depois grave o firmware de novo. O nome e a senha do Wi-Fi ficam em `WIFI_SSID`/`WIFI_PASSWORD` nesses mesmos arquivos.

## Firmware completo

Não utiliza OLED nem bibliotecas de display.

## Abrir na Arduino IDE

1. Abra `AgroGuard/AgroGuard.ino`, mantendo os demais arquivos da pasta junto dele.
2. Instale o pacote de placas **esp32 by Espressif Systems**. Os dois firmwares compilam com o core Arduino-ESP32 3.3.12 (instalado na Arduino IDE) e também com o 2.0.17 usado pelo PlatformIO; selecione **ESP32 Dev Module** se corresponder à sua placa.
3. Instale pelo Gerenciador de Bibliotecas:
   - ArduinoMqttClient 0.1.8, da Arduino;
   - ArduinoJson 7.4.2;
   - DHT sensor library 1.4.6, da Adafruit;
   - Adafruit Unified Sensor 1.1.15.
4. Edite `AgroGuardConfig.h`. Caso não exista, copie `AgroGuardConfig.example.h` com esse nome. Esse arquivo está ignorado pelo Git por conter as credenciais.
5. Preencha Wi-Fi, IP LAN do computador, usuário e senha MQTT. A senha MQTT é `MQTT_PASSWORD` do `.env`, **não** a senha de login `ADMIN_PASSWORD`.
6. Confira os pinos e a polaridade do relé antes de gravar. Abra o Monitor Serial em **115200 baud**.

O ZIP de entrega inclui somente valores de exemplo; não contém as senhas reais do sistema.

## Pinos propostos

| Componente | Sinal | GPIO |
| --- | --- | --- |
| DHT11 | DATA | 5 (D5) |
| Módulo relé | IN compatível com lógica de 3,3 V | 15 (D15) |
| LED externo com resistor | Controle | 2 (D2) |

A proposta é para ESP32 clássico. Os pinos e o circuito precisam ser conferidos na placa real. Não há conexão I²C nem OLED.

**O relé de 12 V não pode ser alimentado por um GPIO.** Use módulo/driver cuja entrada seja compatível com 3,3 V e fonte adequada para o relé e o motor. A tensão da alimentação do módulo não comprova compatibilidade da entrada IN. Não ligue o motor diretamente ao ESP32. Confira também a alimentação e o nível lógico DATA do modelo de DHT11 adquirido; os GPIOs do ESP32 não devem receber 5 V ou 12 V. A ligação elétrica detalhada depende do módulo real.

`RELAY_ACTIVE_LOW=false` (padrão atual, módulo de relé individual) significa que HIGH aciona o relé; use `true` para módulos que acionam com LOW. Se o módulo funcionar ao contrário, ajuste essa constante. Verifique o nível de repouso durante o reset e a polaridade com o motor desconectado. O software inicia com o relé desacionado e passa ao controle após a primeira leitura.

## Funcionamento

- Leitura a cada **6 segundos**. Os alertas mudam na próxima amostragem após completar seu tempo, portanto não são cronometrados ao milissegundo no painel.
- Padrões: ventilação liga a 30 °C ou 80% UR; desliga somente com temperatura até 27 °C **e** umidade até 72%.
- Atenção: umidade de pelo menos 75% por 15 segundos contínuos.
- Alerta alto: umidade de pelo menos 85% por 35 segundos contínuos, usando um contador próprio.
- Intervalo mínimo de **10 segundos** entre mudanças do relé. A entrada em falha do sensor pode antecipar o acionamento por política demonstrativa.
- Falha de leitura: valores nulos, nível `unknown` e ventilação acionada. `FAN_ON_SENSOR_FAILURE` permite ajustar essa política após a revisão do hardware.
- LED apagado em condição normal, piscando em atenção, aceso no alerta alto e piscando mais rápido em falha do sensor.
- Controle e leitura locais independem de Wi-Fi, broker e servidor. A comunicação roda em uma tarefa FreeRTOS separada.
- Configurações são validadas, persistidas na NVS e aplicadas antes da confirmação. A confirmação compara versão e valores efetivamente aplicados. A mesma versão com valores diferentes é rejeitada.
- Sem configuração salva, usa parâmetros locais de demonstração. Em reinício, recupera a última configuração salva para o mesmo `DEVICE_ID`.
- Não armazena histórico offline. Publica somente a leitura recente; o histórico recebido permanece no backend.

## Relógio e MQTT

O backend exige horário UTC com diferença de até 60 segundos. O firmware sincroniza por NTP, sem bloquear a automação. No primeiro boot precisa alcançar `NTP_PRIMARY` ou `NTP_SECONDARY`. Em apresentação sem internet, configure um servidor NTP acessível na rede local. Enquanto não houver horário válido, o Monitor Serial informa NTP pendente e a telemetria não é enviada. A automação continua funcionando.

Publica com QoS 1, usando `source="physical"`, um `bootId` aleatório por inicialização e sequência crescente. Telemetria não usa retain; disponibilidade e confirmação de configuração usam retain. Configura Last Will offline para quedas inesperadas. Uma desconexão abrupta pode demorar até o keepalive/timeout do broker para ser detectada; o backend também considera ausência de telemetria por 15 segundos.

## Preparar o servidor

O servidor só aceita o dispositivo físico. Em `.env`, `DEVICE_ID` deve coincidir com o do firmware e `MQTT_BIND_IP` deve ser o IP LAN do computador na rede do ESP32 (o mesmo IP de `MQTT_HOST` no firmware). O IP precisa existir na máquina antes de subir o broker. Wi-Fi do ESP32 e computador precisam ter conectividade entre si, com porta TCP 1883 permitida e sem isolamento de clientes (redes como eduroam costumam bloquear). Não publique a porta na internet.

Após alterar o `.env`:

```bash
docker compose up -d --no-build --force-recreate --wait mqtt backend
```

O frontend pode continuar local em `http://localhost:8080`; não é preciso expor a interface Web à rede para o ESP32 alcançar o broker.

## Compilação reproduzível

O `platformio.ini` fixa plataforma, placa e dependências. É possível compilar com PlatformIO usando `pio run` nesta pasta. Isso somente compila; não grava a placa. As credenciais do arquivo local são incorporadas ao binário: não distribua um binário compilado com suas credenciais reais.

## O que ainda exige teste físico

Compilar não valida a montagem. Ainda precisam ser verificados: modelo e alimentação do DHT11, precisão das leituras, polaridade e entrada do relé, proteção e alimentação do motor, estado durante reset, Wi-Fi da apresentação e controle autônomo ao desconectar a rede. Nenhuma gravação, acionamento de motor ou alteração do modo do servidor foi executada na preparação deste código.

## Referências das APIs

- [ArduinoMqttClient — código e exemplos oficiais](https://github.com/arduino-libraries/ArduinoMqttClient)
- [Preferences/NVS — Espressif](https://docs.espressif.com/projects/arduino-esp32/en/latest/api/preferences.html)
- [ArduinoJson 7](https://arduinojson.org/v7/)
- [DHT sensor library — Adafruit](https://github.com/adafruit/DHT-sensor-library)
- [Especificações elétricas — Espressif](https://documentation.espressif.com/esp32_datasheet_en.html)
