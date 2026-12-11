#pragma once
#include <Arduino.h>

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

struct DesiredConfiguration {
  uint32_t version = 1;
  Settings settings;
};

struct Snapshot {
  Settings appliedSettings;
  uint32_t sequence = 0;
  uint32_t configVersion = 1;
  uint32_t persistedVersion = 0;
  uint32_t elevatedSeconds = 0;
  uint64_t uptimeMs = 0;
  int64_t measuredAtMs = 0;
  float temperature = 0;
  float humidity = 0;
  bool sensorValid = false;
  bool fanOn = false;
  uint8_t level = 3; // 0 normal; 1 attention; 2 high; 3 unknown.
};
