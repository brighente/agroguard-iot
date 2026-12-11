// AgroGuard — firmware de TESTE: DHT11 + LED.
//
// Mesma ideia do firmware completo (firmware/AgroGuard), mas o LED no D2 faz o
// papel da ventilação: ele LIGA quando a ventilação deveria ligar e DESLIGA quando
// ela deveria desligar. Quando o relé e o motor forem montados, use o firmware
// completo, que aciona o relé e usa o LED apenas para alertas.
//
// Fala o mesmo contrato MQTT do backend (docs/mqtt.md), então o painel web mostra
// temperatura, umidade, "Ventilação: Acionada/Desligada" (= LED) e os alertas, e
// as configurações salvas no painel chegam à placa.
//
// Simplificações em relação ao firmware completo:
// - configuração recebida fica só na RAM (não é gravada na NVS); ao reiniciar a
//   placa volta aos padrões até o backend reenviar a configuração;
// - sem intervalo mínimo entre trocas (um LED não sofre desgaste como um relé);
// - tudo roda no loop() principal, sem tarefa FreeRTOS separada.

#include <Arduino.h>
#include "AgroGuardConfig.h"
#include <WiFi.h>
#include <ArduinoMqttClient.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <esp_system.h>
#if __has_include(<esp_random.h>)
#include <esp_random.h>
#endif
#include <sys/time.h>
#include <time.h>
#include <math.h>

// Leitura mais frequente que o firmware completo para o teste reagir rápido.
// O DHT11 aceita no máximo uma leitura por segundo.
constexpr uint32_t TEST_SENSOR_INTERVAL_MS = 3000;
constexpr time_t VALID_EPOCH = 1704067200;  // 2024-01-01: antes disso o NTP não sincronizou.

struct Settings {
  float fanOnTemperature = 30;
  float fanOffTemperature = 27;
  float fanOnHumidity = 80;
  float fanOffHumidity = 72;
  float attentionHumidity = 75;
  float highHumidity = 85;
  uint32_t attentionSeconds = 15;
  uint32_t highSeconds = 35;
};

DHT dht(DHT_PIN, DHT11);
WiFiClient transport;
MqttClient mqtt(transport);

Settings settings;
uint32_t configVersion = 1;
uint32_t pendingAckVersion = 0;  // versão recebida que ainda precisa ser confirmada

bool ledOn = false;
uint32_t sequence = 0;
uint32_t attentionSince = 0;  // millis() em que a umidade passou do limite (0 = abaixo)
uint32_t highSince = 0;
char bootId[33];
String desiredTopic, availabilityTopic, reportedTopic, telemetryTopic;

// ---------------------------------------------------------------- utilidades

void setLed(bool on) {
  ledOn = on;
  digitalWrite(LED_PIN, on == LED_ACTIVE_HIGH ? HIGH : LOW);
}

bool clockReady() { return time(nullptr) >= VALID_EPOCH; }

bool publish(const String& topic, JsonDocument& document, bool retained) {
  if (!mqtt.connected()) return false;
  String payload;
  serializeJson(document, payload);
  if (!mqtt.beginMessage(topic, static_cast<unsigned long>(payload.length()), retained, 1)) return false;
  mqtt.print(payload);
  if (mqtt.endMessage() == 1) return true;
  mqtt.stop();
  return false;
}

String availabilityPayload(const char* status) {
  JsonDocument document;
  document["schemaVersion"] = 1;
  document["deviceId"] = DEVICE_ID;
  document["source"] = "physical";
  document["bootId"] = bootId;
  document["status"] = status;
  String payload;
  serializeJson(document, payload);
  return payload;
}

// ------------------------------------------------------------ configuração

bool readFloat(JsonObjectConst obj, const char* key, float low, float high, float& out) {
  if (!obj[key].is<float>()) return false;
  out = obj[key].as<float>();
  return isfinite(out) && out >= low && out <= high;
}

bool readSeconds(JsonObjectConst obj, const char* key, uint32_t low, uint32_t high, uint32_t& out) {
  if (!obj[key].is<uint32_t>()) return false;
  out = obj[key].as<uint32_t>();
  return out >= low && out <= high;
}

// Mesmos limites de configurationSchema (shared/domain.ts).
bool parseSettings(JsonObjectConst obj, Settings& s) {
  if (obj.isNull() || obj.size() != 8) return false;
  if (!readFloat(obj, "fanOnTemperature", 5, 50, s.fanOnTemperature) ||
      !readFloat(obj, "fanOffTemperature", 0, 49, s.fanOffTemperature) ||
      !readFloat(obj, "fanOnHumidity", 30, 100, s.fanOnHumidity) ||
      !readFloat(obj, "fanOffHumidity", 20, 99, s.fanOffHumidity) ||
      !readFloat(obj, "attentionHumidity", 20, 99, s.attentionHumidity) ||
      !readFloat(obj, "highHumidity", 21, 100, s.highHumidity) ||
      !readSeconds(obj, "attentionSeconds", 5, 86400, s.attentionSeconds) ||
      !readSeconds(obj, "highSeconds", 10, 172800, s.highSeconds)) return false;
  return s.fanOffTemperature < s.fanOnTemperature && s.fanOffHumidity < s.fanOnHumidity &&
         s.attentionHumidity < s.highHumidity && s.attentionSeconds < s.highSeconds;
}

void onMqttMessage(int size) {
  if (mqtt.messageTopic() != desiredTopic || size < 1 || size > 4096) {
    while (mqtt.available()) mqtt.read();
    return;
  }
  JsonDocument document;
  if (deserializeJson(document, mqtt)) {
    Serial.println("Configuracao rejeitada: JSON invalido.");
    return;
  }
  if (document["schemaVersion"].as<int>() != 1 ||
      strcmp(document["deviceId"] | "", DEVICE_ID) != 0 ||
      !document["version"].is<uint32_t>()) {
    Serial.println("Configuracao rejeitada: cabecalho invalido.");
    return;
  }
  uint32_t version = document["version"].as<uint32_t>();
  Settings received;
  if (version == 0 || !parseSettings(document["settings"].as<JsonObjectConst>(), received)) {
    Serial.println("Configuracao rejeitada: campos ou limites invalidos.");
    return;
  }
  if (version < configVersion) return;  // versão antiga não substitui a atual
  if (version != configVersion) {
    attentionSince = 0;  // novos limites: recomeça a contagem dos alertas
    highSince = 0;
  }
  settings = received;
  configVersion = version;
  pendingAckVersion = version;
  Serial.printf("Configuracao v%lu aplicada: liga em %.1f C ou %.1f %%, desliga em %.1f C e %.1f %%.\n",
                static_cast<unsigned long>(version), settings.fanOnTemperature, settings.fanOnHumidity,
                settings.fanOffTemperature, settings.fanOffHumidity);
}

void sendAck() {
  if (!pendingAckVersion) return;
  JsonDocument ack;
  ack["schemaVersion"] = 1;
  ack["deviceId"] = DEVICE_ID;
  ack["source"] = "physical";
  ack["version"] = pendingAckVersion;
  ack["status"] = "applied";
  if (publish(reportedTopic, ack, true)) pendingAckVersion = 0;
}

// --------------------------------------------------- leitura e controle local

void measureAndControl() {
  float humidity = dht.readHumidity();
  float temperature = dht.readTemperature();
  uint32_t now = millis();
  bool valid = isfinite(temperature) && isfinite(humidity) &&
               temperature >= -40 && temperature <= 85 && humidity >= 0 && humidity <= 100;
  const char* level = "unknown";
  uint32_t attentionElapsed = 0;

  if (valid) {
    // Contadores contínuos: zeram assim que a umidade cai abaixo do limite.
    if (humidity >= settings.attentionHumidity) { if (!attentionSince) attentionSince = now ? now : 1; }
    else attentionSince = 0;
    if (humidity >= settings.highHumidity) { if (!highSince) highSince = now ? now : 1; }
    else highSince = 0;
    attentionElapsed = attentionSince ? (now - attentionSince) / 1000 : 0;
    uint32_t highElapsed = highSince ? (now - highSince) / 1000 : 0;
    level = humidity >= settings.highHumidity && highElapsed >= settings.highSeconds ? "high"
          : humidity >= settings.attentionHumidity && attentionElapsed >= settings.attentionSeconds ? "attention"
          : "normal";

    // Histerese: liga se temperatura OU umidade atingir o limite de acionamento;
    // desliga só quando as DUAS estiverem no limite de desligamento ou abaixo.
    if (temperature >= settings.fanOnTemperature || humidity >= settings.fanOnHumidity) setLed(true);
    else if (temperature <= settings.fanOffTemperature && humidity <= settings.fanOffHumidity) setLed(false);

    Serial.printf("T=%.1f C | UR=%.1f %% | LED (ventilacao)=%s | %s\n",
                  temperature, humidity, ledOn ? "LIGADO" : "desligado", level);
  } else {
    attentionSince = 0;
    highSince = 0;
    setLed(false);
    Serial.println("Falha no sensor DHT11: confira o fio DATA no D5, o VCC e o GND.");
  }

  sequence++;
  if (!mqtt.connected() || !clockReady()) return;  // controle local continua mesmo assim

  timeval utc;
  gettimeofday(&utc, nullptr);
  time_t seconds = utc.tv_sec;
  tm parts;
  gmtime_r(&seconds, &parts);
  char stamp[32];
  strftime(stamp, sizeof(stamp), "%Y-%m-%dT%H:%M:%SZ", &parts);

  JsonDocument document;
  document["schemaVersion"] = 1;
  document["deviceId"] = DEVICE_ID;
  document["source"] = "physical";
  document["bootId"] = bootId;
  document["sequence"] = sequence;
  document["measuredAt"] = stamp;
  if (valid) {
    // Uma casa decimal, como o DHT11 entrega.
    document["temperature"] = roundf(temperature * 10) / 10;
    document["humidity"] = roundf(humidity * 10) / 10;
  } else {
    document["temperature"] = nullptr;
    document["humidity"] = nullptr;
  }
  document["sensorValid"] = valid;
  document["fanOn"] = ledOn;
  document["level"] = level;
  document["elevatedSeconds"] = attentionElapsed;
  document["configVersion"] = configVersion;
  if (!publish(telemetryTopic, document, false)) Serial.println("Falha ao publicar telemetria.");
}

// ------------------------------------------------------------------- rede

void maintainNetwork() {
  static bool wifiWasOnline = false;
  static uint32_t lastWifiAttempt = 0;
  static uint32_t lastMqttAttempt = 0;
  static uint32_t lastNtpNotice = 0;
  static bool clockAnnounced = false;
  uint32_t now = millis();

  if (WiFi.status() != WL_CONNECTED) {
    if (wifiWasOnline) {
      Serial.println("WiFi desconectado. O LED continua sendo controlado localmente.");
      mqtt.stop();
      wifiWasOnline = false;
    }
    // O auto-reconnect já tenta sozinho; aqui só recomeça do zero se ficar 30 s sem conectar.
    if (now - lastWifiAttempt >= 30000) {
      lastWifiAttempt = now;
      Serial.printf("WiFi ainda sem conexao (status %d). Tentando de novo...\n", WiFi.status());
      WiFi.disconnect();
      WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    }
    return;
  }
  if (!wifiWasOnline) {
    wifiWasOnline = true;
    // Primeiro o NTP local do computador do broker (redes bloqueiam NTP externo).
    configTime(0, 0, MQTT_HOST, NTP_PRIMARY, NTP_SECONDARY);
    Serial.print("WiFi conectado. IP da placa: ");
    Serial.println(WiFi.localIP());
  }
  if (!clockReady()) {
    if (now - lastNtpNotice >= 10000) {
      lastNtpNotice = now;
      Serial.println("Aguardando horario NTP para enviar telemetria...");
    }
  } else if (!clockAnnounced) {
    clockAnnounced = true;
    Serial.println("Relogio UTC pronto.");
  }

  if (!mqtt.connected()) {
    if (now - lastMqttAttempt < 5000) return;
    lastMqttAttempt = now;
    String will = availabilityPayload("offline");
    mqtt.beginWill(availabilityTopic, static_cast<unsigned short>(will.length()), true, 1);
    mqtt.print(will);
    mqtt.endWill();
    Serial.printf("Conectando ao MQTT %s:%u ...\n", MQTT_HOST, MQTT_PORT);
    if (!mqtt.connect(MQTT_HOST, MQTT_PORT)) {
      // -2 = sem resposta (IP/porta/firewall); 4 ou 5 = usuário ou senha MQTT.
      Serial.printf("MQTT indisponivel. Codigo: %d\n", mqtt.connectError());
      return;
    }
    JsonDocument online;
    deserializeJson(online, availabilityPayload("online"));
    if (!mqtt.subscribe(desiredTopic, 1) || !publish(availabilityTopic, online, true)) {
      mqtt.stop();
      return;
    }
    Serial.println("MQTT conectado. Aguardando configuracao do painel.");
  }
  mqtt.poll();
  sendAck();
}

// Mostra se a rede está visível, o canal e o tipo de segurança que ela anuncia.
void describeNetwork() {
  int found = WiFi.scanNetworks();
  for (int i = 0; i < found; i++) {
    if (WiFi.SSID(i) != WIFI_SSID) continue;
    Serial.printf("Rede \"%s\" encontrada: sinal %d dBm, canal %d, seguranca %d.\n",
                  WIFI_SSID, WiFi.RSSI(i), WiFi.channel(i), WiFi.encryptionType(i));
    WiFi.scanDelete();
    return;
  }
  Serial.printf("Rede \"%s\" NAO encontrada (%d redes visiveis). Confira o nome e se e 2,4 GHz.\n",
                WIFI_SSID, found);
  WiFi.scanDelete();
}

// ------------------------------------------------------------- setup/loop

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  // Autoteste: pisca 3 vezes para confirmar a ligação do LED no D2.
  for (int i = 0; i < 3; i++) {
    setLed(true);
    delay(200);
    setLed(false);
    delay(200);
  }
  dht.begin();

  uint32_t words[4];
  esp_fill_random(words, sizeof(words));
  snprintf(bootId, sizeof(bootId), "%08lx%08lx%08lx%08lx",
           static_cast<unsigned long>(words[0]), static_cast<unsigned long>(words[1]),
           static_cast<unsigned long>(words[2]), static_cast<unsigned long>(words[3]));
  String prefix = String("agroguard/") + DEVICE_ID;
  desiredTopic = prefix + "/config/desired";
  availabilityTopic = prefix + "/availability";
  reportedTopic = prefix + "/config/reported";
  telemetryTopic = prefix + "/telemetry";

  WiFi.mode(WIFI_STA);
  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  // Aceita redes WPA/WPA2 mistas (o padrão do core 3.x exige WPA2).
  WiFi.setMinSecurity(WIFI_AUTH_WPA_PSK);
  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t info) {
    uint8_t reason = info.wifi_sta_disconnected.reason;
    Serial.printf("WiFi recusou/caiu: motivo %u (%s).%s\n", reason, WiFi.disconnectReasonName(static_cast<wifi_err_reason_t>(reason)),
                  reason == 15 || reason == 204 || reason == 2 ? " Provavel senha errada." :
                  reason == 201 ? " Rede nao encontrada." : "");
  }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  describeNetwork();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  mqtt.setId(String("agroguard-teste-") + DEVICE_ID + "-" + bootId);
  mqtt.setUsernamePassword(MQTT_USERNAME, MQTT_PASSWORD);
  mqtt.setCleanSession(true);
  mqtt.setConnectionTimeout(5000);
  mqtt.setKeepAliveInterval(10000);
  mqtt.onMessage(onMqttMessage);

  Serial.println();
  Serial.println("AgroGuard TESTE LED iniciado: DHT11 no D5, LED (ventilacao) no D2.");
  Serial.printf("Dispositivo %s, broker %s:%u, WiFi \"%s\".\n", DEVICE_ID, MQTT_HOST, MQTT_PORT, WIFI_SSID);
}

void loop() {
  static uint32_t lastRead = 0;
  static bool firstRead = true;
  uint32_t now = millis();
  // O DHT11 precisa de ~1 s após ligar antes da primeira leitura.
  if ((firstRead && now >= 1500) || (!firstRead && now - lastRead >= TEST_SENSOR_INTERVAL_MS)) {
    firstRead = false;
    lastRead = now;
    measureAndControl();
  }
  maintainNetwork();
  delay(10);
}
