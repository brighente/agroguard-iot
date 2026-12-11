#include <Arduino.h>
#include "AgroGuardTypes.h"
#include "AgroGuardConfig.h"
#include <WiFi.h>
#include <ArduinoMqttClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <DHT.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <sys/time.h>
#include <time.h>
#include <math.h>

DHT dht(DHT_PIN, DHT11);
Preferences preferences;
QueueHandle_t snapshotQueue;
QueueHandle_t desiredQueue;

Settings settings;
Snapshot sample;
uint32_t configurationVersion = 1;
bool configurationPersisted = false;
bool storageReady = false;
bool fanOn = false;
bool relayChangedOnce = false;
uint64_t lastRelayChange = 0;
uint64_t attentionSince = 0;
uint64_t highSince = 0;
char bootId[33];
String topicPrefix;
String desiredTopic;
String availabilityTopic;
String reportedTopic;
String telemetryTopic;

// Estes objetos são acessados somente pela tarefa de comunicação.
WiFiClient transport;
MqttClient mqtt(transport);
uint32_t lastAcknowledgedVersion = 0;
DesiredConfiguration requestedConfiguration;
bool hasRequestedConfiguration = false;

uint64_t uptimeMs() {
  return static_cast<uint64_t>(esp_timer_get_time()) / 1000ULL;
}

const char* levelValue(uint8_t level) {
  static const char* values[] = {"normal", "attention", "high", "unknown"};
  return values[level <= 3 ? level : 3];
}

bool readFloat(JsonObjectConst obj, const char* key, float low, float high, float& result) {
  if (!obj[key].is<float>()) return false;
  result = obj[key].as<float>();
  return isfinite(result) && result >= low && result <= high;
}

bool readSeconds(JsonObjectConst obj, const char* key, uint32_t low, uint32_t high, uint32_t& result) {
  if (!obj[key].is<uint32_t>()) return false;
  result = obj[key].as<uint32_t>();
  return result >= low && result <= high;
}

bool parseConfiguration(JsonDocument& document, DesiredConfiguration& desired) {
  if (!document["schemaVersion"].is<int>() || document["schemaVersion"].as<int>() != 1) return false;
  if (!document["deviceId"].is<const char*>() || strcmp(document["deviceId"].as<const char*>(), DEVICE_ID) != 0) return false;
  if (!document["version"].is<uint32_t>()) return false;
  desired.version = document["version"].as<uint32_t>();
  if (desired.version == 0 || desired.version > INT32_MAX) return false;
  JsonObjectConst obj = document["settings"].as<JsonObjectConst>();
  if (obj.isNull() || obj.size() != 8) return false;
  Settings& s = desired.settings;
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

bool sameSettings(const Settings& a, const Settings& b) {
  return a.fanOnTemperature == b.fanOnTemperature && a.fanOffTemperature == b.fanOffTemperature &&
         a.fanOnHumidity == b.fanOnHumidity && a.fanOffHumidity == b.fanOffHumidity &&
         a.attentionHumidity == b.attentionHumidity && a.highHumidity == b.highHumidity &&
         a.attentionSeconds == b.attentionSeconds && a.highSeconds == b.highSeconds;
}

void configurationDocument(JsonDocument& document, const DesiredConfiguration& desired) {
  document["schemaVersion"] = 1;
  document["deviceId"] = DEVICE_ID;
  document["version"] = desired.version;
  JsonObject obj = document["settings"].to<JsonObject>();
  obj["fanOnTemperature"] = desired.settings.fanOnTemperature;
  obj["fanOffTemperature"] = desired.settings.fanOffTemperature;
  obj["fanOnHumidity"] = desired.settings.fanOnHumidity;
  obj["fanOffHumidity"] = desired.settings.fanOffHumidity;
  obj["attentionHumidity"] = desired.settings.attentionHumidity;
  obj["highHumidity"] = desired.settings.highHumidity;
  obj["attentionSeconds"] = desired.settings.attentionSeconds;
  obj["highSeconds"] = desired.settings.highSeconds;
}

void loadConfiguration() {
  storageReady = preferences.begin("agroguard", false);
  if (!storageReady) {
    Serial.println("NVS indisponivel; usando parametros locais sem confirmar configuracoes.");
    return;
  }
  String saved = preferences.getString("config", "");
  JsonDocument document;
  DesiredConfiguration desired;
  if (saved.length() && !deserializeJson(document, saved) && parseConfiguration(document, desired)) {
    settings = desired.settings;
    configurationVersion = desired.version;
    configurationPersisted = true;
    Serial.printf("Configuracao v%lu recuperada da NVS.\n", static_cast<unsigned long>(configurationVersion));
  }
}

void applyPendingConfiguration() {
  DesiredConfiguration desired;
  if (xQueueReceive(desiredQueue, &desired, 0) != pdTRUE) return;
  if (configurationPersisted && desired.version < configurationVersion) return;
  if (configurationPersisted && desired.version == configurationVersion) {
    if (!sameSettings(settings, desired.settings)) Serial.println("Configuracao rejeitada: mesma versao com valores diferentes.");
    return;
  }
  if (!storageReady) return;
  JsonDocument document;
  configurationDocument(document, desired);
  String serialized;
  serializeJson(document, serialized);
  if (preferences.putString("config", serialized) == 0 || preferences.getString("config", "") != serialized) {
    Serial.println("Falha ao persistir configuracao; versao nao sera confirmada.");
    return;
  }
  settings = desired.settings;
  configurationVersion = desired.version;
  configurationPersisted = true;
  attentionSince = 0;
  highSince = 0;
  Serial.printf("Configuracao v%lu persistida e aplicada.\n", static_cast<unsigned long>(configurationVersion));
}

void updateRelay(bool desired, bool sensorFailure) {
  if (desired == fanOn) return;
  uint64_t now = uptimeMs();
  bool urgent = sensorFailure && FAN_ON_SENSOR_FAILURE && desired;
  if (relayChangedOnce && !urgent && now - lastRelayChange < MIN_RELAY_SWITCH_MS) return;
  fanOn = desired;
  relayChangedOnce = true;
  lastRelayChange = now;
  digitalWrite(RELAY_PIN, fanOn ? (RELAY_ACTIVE_LOW ? LOW : HIGH) : (RELAY_ACTIVE_LOW ? HIGH : LOW));
}

void measureAndControl() {
  float humidity = dht.readHumidity();
  float temperature = dht.readTemperature();
  uint64_t now = uptimeMs();
  bool valid = isfinite(temperature) && isfinite(humidity) && temperature >= -40 && temperature <= 85 && humidity >= 0 && humidity <= 100;
  uint8_t level = 3;
  uint32_t attentionElapsed = 0;
  if (valid) {
    attentionSince = humidity >= settings.attentionHumidity ? (attentionSince ? attentionSince : now) : 0;
    highSince = humidity >= settings.highHumidity ? (highSince ? highSince : now) : 0;
    attentionElapsed = attentionSince ? (now - attentionSince) / 1000ULL : 0;
    uint32_t highElapsed = highSince ? (now - highSince) / 1000ULL : 0;
    level = humidity >= settings.highHumidity && highElapsed >= settings.highSeconds ? 2 :
            humidity >= settings.attentionHumidity && attentionElapsed >= settings.attentionSeconds ? 1 : 0;
    bool desiredFan = fanOn;
    if (temperature >= settings.fanOnTemperature || humidity >= settings.fanOnHumidity) desiredFan = true;
    else if (temperature <= settings.fanOffTemperature && humidity <= settings.fanOffHumidity) desiredFan = false;
    updateRelay(desiredFan, false);
  } else {
    attentionSince = 0;
    highSince = 0;
    updateRelay(FAN_ON_SENSOR_FAILURE, true);
  }
  timeval utc;
  gettimeofday(&utc, nullptr);
  sample.sequence++;
  sample.appliedSettings = settings;
  sample.configVersion = configurationVersion;
  sample.persistedVersion = configurationPersisted ? configurationVersion : 0;
  sample.elevatedSeconds = attentionElapsed;
  sample.uptimeMs = now;
  sample.measuredAtMs = utc.tv_sec >= 1704067200 ? static_cast<int64_t>(utc.tv_sec) * 1000 + utc.tv_usec / 1000 : 0;
  sample.temperature = valid ? temperature : 0;
  sample.humidity = valid ? humidity : 0;
  sample.sensorValid = valid;
  sample.fanOn = fanOn;
  sample.level = level;
  xQueueOverwrite(snapshotQueue, &sample);
  if (valid) Serial.printf("T=%.1f C | UR=%.1f %% | Rele=%s | %s\n", temperature, humidity, fanOn ? "ON" : "OFF", levelValue(level));
  else Serial.println("Falha no sensor; valores invalidos nao serao reutilizados.");
}

void updateLocalIndicators() {
  uint64_t now = uptimeMs();
  bool ledOn = sample.level == 2 || (sample.level == 1 && (now / 500) % 2) || (sample.level == 3 && (now / 200) % 2);
  digitalWrite(LED_PIN, ledOn == LED_ACTIVE_HIGH ? HIGH : LOW);
}

String availabilityPayload(const char* state) {
  JsonDocument document;
  document["schemaVersion"] = 1;
  document["deviceId"] = DEVICE_ID;
  document["source"] = "physical";
  document["bootId"] = bootId;
  document["status"] = state;
  String payload;
  serializeJson(document, payload);
  return payload;
}

bool publishPayload(const String& topic, const String& payload, bool retained) {
  if (!mqtt.connected()) return false;
  if (!mqtt.beginMessage(topic, static_cast<unsigned long>(payload.length()), retained, 1)) return false;
  mqtt.print(payload);
  if (mqtt.endMessage() == 1) return true;
  mqtt.stop();
  return false;
}

void onMqttMessage(int size) {
  if (mqtt.messageTopic() != desiredTopic || size < 1 || size > 4096) {
    while (mqtt.available()) mqtt.read();
    return;
  }
  JsonDocument document;
  if (deserializeJson(document, mqtt)) {
    Serial.println("Configuracao MQTT rejeitada: JSON invalido.");
    return;
  }
  DesiredConfiguration desired;
  if (!parseConfiguration(document, desired)) {
    Serial.println("Configuracao MQTT rejeitada: campos ou limites invalidos.");
    return;
  }
  xQueueOverwrite(desiredQueue, &desired);
  requestedConfiguration = desired;
  hasRequestedConfiguration = true;
  lastAcknowledgedVersion = 0;
}

bool publishTelemetry(const Snapshot& current) {
  if (!current.measuredAtMs || uptimeMs() - current.uptimeMs > 10000) return false;
  time_t seconds = current.measuredAtMs / 1000;
  tm utc;
  gmtime_r(&seconds, &utc);
  char stamp[32];
  strftime(stamp, sizeof(stamp), "%Y-%m-%dT%H:%M:%SZ", &utc);
  JsonDocument document;
  document["schemaVersion"] = 1;
  document["deviceId"] = DEVICE_ID;
  document["source"] = "physical";
  document["bootId"] = bootId;
  document["sequence"] = current.sequence;
  document["measuredAt"] = stamp;
  if (current.sensorValid) {
    document["temperature"] = current.temperature;
    document["humidity"] = current.humidity;
  } else {
    document["temperature"] = nullptr;
    document["humidity"] = nullptr;
  }
  document["sensorValid"] = current.sensorValid;
  document["fanOn"] = current.fanOn;
  document["level"] = levelValue(current.level);
  document["elevatedSeconds"] = current.elevatedSeconds;
  document["configVersion"] = current.configVersion;
  String payload;
  serializeJson(document, payload);
  return publishPayload(telemetryTopic, payload, false);
}

void networkTask(void*) {
  WiFi.mode(WIFI_STA);
  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  mqtt.setId(String("agroguard-") + DEVICE_ID + "-" + bootId);
  mqtt.setUsernamePassword(MQTT_USERNAME, MQTT_PASSWORD);
  mqtt.setCleanSession(true);
  mqtt.setConnectionTimeout(5000);
  mqtt.setKeepAliveInterval(10000);
  mqtt.setTimeout(3000);
  mqtt.onMessage(onMqttMessage);
  uint64_t lastWifiAttempt = uptimeMs();
  uint64_t lastMqttAttempt = 0;
  bool wifiWasOnline = false;
  uint32_t lastPublishedSequence = 0;
  bool ntpAnnounced = false;
  uint64_t lastNtpNotice = 0;
  for (;;) {
    uint64_t now = uptimeMs();
    bool connectedWifi = WiFi.status() == WL_CONNECTED;
    if (!ntpAnnounced && time(nullptr) >= 1704067200) {
      ntpAnnounced = true;
      Serial.println("Relogio UTC pronto para enviar telemetria.");
    }
    if (!connectedWifi) {
      if (wifiWasOnline) { transport.stop(); mqtt.stop(); }
      wifiWasOnline = false;
      if (now - lastWifiAttempt >= 15000) {
        lastWifiAttempt = now;
        WiFi.reconnect();
      }
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }
    if (!wifiWasOnline) {
      wifiWasOnline = true;
      // Primeiro o NTP local do computador do broker (redes bloqueiam NTP externo).
    configTime(0, 0, MQTT_HOST, NTP_PRIMARY, NTP_SECONDARY);
      Serial.print("WiFi conectado. IP: ");
      Serial.println(WiFi.localIP());
    }
    if (!ntpAnnounced && now - lastNtpNotice >= 30000) {
      lastNtpNotice = now;
      Serial.println("NTP pendente: controle local ativo, telemetria aguardando horario UTC.");
    }
    if (!mqtt.connected()) {
      if (now - lastMqttAttempt >= 5000) {
        lastMqttAttempt = now;
        String will = availabilityPayload("offline");
        mqtt.beginWill(availabilityTopic, static_cast<unsigned short>(will.length()), true, 1);
        mqtt.print(will);
        mqtt.endWill();
        if (mqtt.connect(MQTT_HOST, MQTT_PORT)) {
          lastAcknowledgedVersion = 0;
          hasRequestedConfiguration = false;
          // Não zerar lastPublishedSequence: não reenviar leitura antiga na reconexão.
          if (!mqtt.subscribe(desiredTopic, 1) || !publishPayload(availabilityTopic, availabilityPayload("online"), true)) {
            mqtt.stop();
          } else {
            Serial.println("MQTT conectado e inscrito nas configuracoes.");
          }
        } else Serial.printf("MQTT indisponivel. Codigo: %d\n", mqtt.connectError());
      }
      vTaskDelay(pdMS_TO_TICKS(50));
      continue;
    }
    mqtt.poll();
    Snapshot current;
    if (mqtt.connected() && xQueuePeek(snapshotQueue, &current, 0) == pdTRUE) {
      if (hasRequestedConfiguration && current.persistedVersion &&
          current.persistedVersion == requestedConfiguration.version &&
          sameSettings(current.appliedSettings, requestedConfiguration.settings) &&
          current.persistedVersion != lastAcknowledgedVersion) {
        JsonDocument ack;
        ack["schemaVersion"] = 1;
        ack["deviceId"] = DEVICE_ID;
        ack["source"] = "physical";
        ack["version"] = current.persistedVersion;
        ack["status"] = "applied";
        String payload;
        serializeJson(ack, payload);
        if (publishPayload(reportedTopic, payload, true)) lastAcknowledgedVersion = current.persistedVersion;
      }
      if (mqtt.connected() && current.sequence && current.sequence != lastPublishedSequence && publishTelemetry(current)) {
        lastPublishedSequence = current.sequence;
      }
    }
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}

void setup() {
  Serial.begin(115200);
  // Pré-carrega o nível desacionado antes de habilitar o GPIO como saída.
  digitalWrite(RELAY_PIN, RELAY_ACTIVE_LOW ? HIGH : LOW);
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(LED_PIN, LED_ACTIVE_HIGH ? LOW : HIGH);
  pinMode(LED_PIN, OUTPUT);
  dht.begin();
  uint32_t randomWords[4];
  esp_fill_random(randomWords, sizeof(randomWords));
  snprintf(bootId, sizeof(bootId), "%08lx%08lx%08lx%08lx", static_cast<unsigned long>(randomWords[0]), static_cast<unsigned long>(randomWords[1]), static_cast<unsigned long>(randomWords[2]), static_cast<unsigned long>(randomWords[3]));
  topicPrefix = String("agroguard/") + DEVICE_ID;
  desiredTopic = topicPrefix + "/config/desired";
  availabilityTopic = topicPrefix + "/availability";
  reportedTopic = topicPrefix + "/config/reported";
  telemetryTopic = topicPrefix + "/telemetry";
  loadConfiguration();
  snapshotQueue = xQueueCreate(1, sizeof(Snapshot));
  desiredQueue = xQueueCreate(1, sizeof(DesiredConfiguration));
  if (!snapshotQueue || !desiredQueue) {
    Serial.println("Falha ao alocar filas. Reiniciando.");
    delay(1000);
    ESP.restart();
  }
  if (xTaskCreate(networkTask, "agroguard-net", 12288, nullptr, 1, nullptr) != pdPASS) {
    Serial.println("Tarefa de rede indisponivel; controle local continua funcionando.");
  }
  Serial.println("AgroGuard iniciado. Leitura e automacao locais independentes da rede.");
}

void loop() {
  applyPendingConfiguration();
  static uint64_t lastRead = 0;
  uint64_t now = uptimeMs();
  if ((!sample.sequence && now >= 1500) || (sample.sequence && now - lastRead >= SENSOR_INTERVAL_MS)) {
    measureAndControl();
    lastRead = uptimeMs();
  }
  updateLocalIndicators();
  delay(10);
}
