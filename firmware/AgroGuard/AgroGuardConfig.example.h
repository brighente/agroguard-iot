#pragma once

// Copie para AgroGuardConfig.h e preencha apenas no seu computador.
constexpr char WIFI_SSID[] = "NOME_DO_WIFI";
constexpr char WIFI_PASSWORD[] = "SENHA_DO_WIFI";

// IP LAN do computador que executa o Docker. Não use localhost nem mqtt.
constexpr char MQTT_HOST[] = "192.168.1.100";
constexpr uint16_t MQTT_PORT = 1883;
constexpr char MQTT_USERNAME[] = "agroguard";
constexpr char MQTT_PASSWORD[] = "PREENCHA_COM_MQTT_PASSWORD_DO_ENV";
constexpr char DEVICE_ID[] = "estufa-fisica-01";

// A primeira sincronização exige um servidor NTP acessível.
// Em rede sem internet, substitua por um servidor NTP local.
constexpr char NTP_PRIMARY[] = "pool.ntp.org";
constexpr char NTP_SECONDARY[] = "time.google.com";

// Proposta para NodeMCU / ESP32 DevKit clássico. Confira sua montagem.
constexpr uint8_t DHT_PIN = 5;  // D5
constexpr uint8_t RELAY_PIN = 15;  // D15 (IN1 do modulo rele)
constexpr uint8_t LED_PIN = 2;  // D2
constexpr bool RELAY_ACTIVE_LOW = false;  // modulo rele individual: HIGH aciona
constexpr bool LED_ACTIVE_HIGH = true;

// Política demonstrativa: acionar ventilação se a leitura falhar.
constexpr bool FAN_ON_SENSOR_FAILURE = true;
constexpr uint32_t SENSOR_INTERVAL_MS = 6000;
constexpr uint32_t MIN_RELAY_SWITCH_MS = 10000;
