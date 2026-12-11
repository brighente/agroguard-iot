import { test } from "node:test";
import assert from "node:assert/strict";
import {
  configurationSchema,
  defaults,
  environmentalLevel,
  nextFanState,
  telemetrySchema,
} from "../shared/domain.js";

test("ventilação usa histerese e só desliga quando ambas as condições melhoram", () => {
  assert.equal(nextFanState(false, 31, 60, defaults), true);
  assert.equal(nextFanState(true, 28, 74, defaults), true);
  assert.equal(nextFanState(true, 26, 75, defaults), true);
  assert.equal(nextFanState(true, 26, 70, defaults), false);
  assert.equal(nextFanState(false, 26, 85, defaults), true);
});

test("alertas exigem permanência contínua acima de cada limite", () => {
  assert.equal(environmentalLevel(90, 5, 5, defaults), "normal");
  assert.equal(environmentalLevel(90, 20, 20, defaults), "attention");
  assert.equal(environmentalLevel(90, 40, 35, defaults), "high");
  assert.equal(environmentalLevel(78, 40, 0, defaults), "attention");
  assert.equal(environmentalLevel(60, 0, 0, defaults), "normal");
});

test("configurações incoerentes são rejeitadas", () => {
  assert.equal(
    configurationSchema.safeParse({ ...defaults, fanOffTemperature: 32 })
      .success,
    false,
  );
  assert.equal(
    configurationSchema.safeParse({ ...defaults, highSeconds: 10 }).success,
    false,
  );
  assert.equal(configurationSchema.safeParse(defaults).success, true);
});

test("falha de sensor não aceita valores aparentemente normais", () => {
  const payload = {
    schemaVersion: 1,
    deviceId: "estufa-fisica-01",
    source: "physical",
    bootId: "boot-1",
    sequence: 1,
    measuredAt: new Date().toISOString(),
    temperature: 25,
    humidity: 60,
    sensorValid: false,
    fanOn: false,
    level: "normal",
    elevatedSeconds: 0,
    configVersion: 1,
  };
  assert.equal(telemetrySchema.safeParse(payload).success, false);
  assert.equal(
    telemetrySchema.safeParse({
      ...payload,
      temperature: null,
      humidity: null,
      level: "unknown",
    }).success,
    true,
  );
});
