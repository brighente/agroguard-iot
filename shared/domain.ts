import { z } from "zod";

export const configurationSchema = z
  .object({
    fanOnTemperature: z.number().min(5).max(50),
    fanOffTemperature: z.number().min(0).max(49),
    fanOnHumidity: z.number().min(30).max(100),
    fanOffHumidity: z.number().min(20).max(99),
    attentionHumidity: z.number().min(20).max(99),
    highHumidity: z.number().min(21).max(100),
    attentionSeconds: z.number().int().min(5).max(86400),
    highSeconds: z.number().int().min(10).max(172800),
  })
  .strict()
  .refine((c) => c.fanOffTemperature < c.fanOnTemperature, {
    message:
      "A temperatura de desligamento deve ser menor que a de acionamento.",
  })
  .refine((c) => c.fanOffHumidity < c.fanOnHumidity, {
    message: "A umidade de desligamento deve ser menor que a de acionamento.",
  })
  .refine(
    (c) =>
      c.attentionHumidity < c.highHumidity &&
      c.attentionSeconds < c.highSeconds,
    {
      message:
        "O alerta alto deve ter umidade e tempo maiores que os de atenção.",
    },
  );

export type Configuration = z.infer<typeof configurationSchema>;
export const defaults: Configuration = {
  fanOnTemperature: 30,
  fanOffTemperature: 27,
  fanOnHumidity: 80,
  fanOffHumidity: 72,
  attentionHumidity: 75,
  highHumidity: 85,
  attentionSeconds: 15,
  highSeconds: 35,
};
export const levels = ["normal", "attention", "high", "unknown"] as const;
export type Level = (typeof levels)[number];
export const telemetrySchema = z
  .object({
    schemaVersion: z.literal(1),
    deviceId: z.string().min(1).max(80),
    source: z.literal("physical"),
    bootId: z.string().min(1).max(80),
    sequence: z.number().int().nonnegative(),
    measuredAt: z.iso.datetime(),
    temperature: z.number().min(-40).max(85).nullable(),
    humidity: z.number().min(0).max(100).nullable(),
    sensorValid: z.boolean(),
    fanOn: z.boolean(),
    level: z.enum(levels),
    elevatedSeconds: z.number().int().nonnegative(),
    configVersion: z.number().int().positive(),
  })
  .strict()
  .refine(
    (t) =>
      t.sensorValid
        ? t.temperature !== null && t.humidity !== null && t.level !== "unknown"
        : t.temperature === null &&
          t.humidity === null &&
          t.level === "unknown",
    {
      message: "Uma leitura inválida deve ter valores nulos e nível unknown.",
    },
  );
export type Telemetry = z.infer<typeof telemetrySchema>;

export function nextFanState(
  current: boolean,
  temperature: number,
  humidity: number,
  c: Configuration,
): boolean {
  if (temperature >= c.fanOnTemperature || humidity >= c.fanOnHumidity)
    return true;
  if (temperature <= c.fanOffTemperature && humidity <= c.fanOffHumidity)
    return false;
  return current;
}

export function environmentalLevel(
  humidity: number,
  attentionElapsed: number,
  highElapsed: number,
  c: Configuration,
): Level {
  if (humidity >= c.highHumidity && highElapsed >= c.highSeconds) return "high";
  if (humidity >= c.attentionHumidity && attentionElapsed >= c.attentionSeconds)
    return "attention";
  return "normal";
}
