import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { Prisma, PrismaClient } from "@prisma/client";
import mqtt from "mqtt";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { type ServerResponse } from "node:http";
import { z } from "zod";
import {
  configurationSchema,
  defaults,
  telemetrySchema,
} from "../../shared/domain.js";

const app = Fastify({ logger: true, bodyLimit: 16_384 });
await app.register(cookie);
const db = new PrismaClient();
await db.$connect();
await db.$queryRawUnsafe("PRAGMA journal_mode=WAL");
const deviceId = process.env.DEVICE_ID || "estufa-fisica-01";
if (!/^[a-zA-Z0-9_-]{1,80}$/.test(deviceId))
  throw new Error("DEVICE_ID inválido.");
// Somente o ESP32 físico é aceito; o modo simulador foi removido.
const source = "physical";
const password = process.env.ADMIN_PASSWORD;
if (!password) throw new Error("ADMIN_PASSWORD deve ser definida.");
const prefix = `agroguard/${deviceId}`;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const clients = new Set<ServerResponse>();
const loginAttempts = new Map<string, { count: number; until: number }>();
const sessionMilliseconds = 12 * 60 * 60 * 1000;
const staleMilliseconds = 15_000;
let lastReading = await db.reading.findFirst({
  where: { deviceId, source },
  orderBy: { receivedAt: "desc" },
});
// A persisted reading is history, not proof of a live connection after server restart.
let lastLiveReceivedAt = 0;
let availability: "online" | "offline" | "unknown" = "unknown";
let availabilityBootId: string | null = null;
let lastAlertState = "unknown";
let queued: Promise<unknown> = Promise.resolve();

const existing = await db.deviceConfiguration.findFirst({
  where: { deviceId },
  orderBy: { version: "desc" },
});
if (!existing)
  await db.deviceConfiguration.create({
    data: { deviceId, version: 1, payload: JSON.stringify(defaults) },
  });

const bus = mqtt.connect(process.env.MQTT_URL || "mqtt://mqtt:1883", {
  username: process.env.MQTT_USERNAME,
  password: process.env.MQTT_PASSWORD,
  clientId: `agroguard-server-${randomBytes(4).toString("hex")}`,
  reconnectPeriod: 2000,
});

function broadcast(event = "update") {
  for (const response of clients) {
    if (response.destroyed || response.writableLength > 64 * 1024) {
      response.end();
      clients.delete(response);
      continue;
    }
    response.write(`event: ${event}\ndata: {}\n\n`);
  }
}

function connection() {
  return bus.connected &&
    availability !== "offline" &&
    Date.now() - lastLiveReceivedAt < staleMilliseconds
    ? "online"
    : "offline";
}

async function latestConfiguration() {
  const desired = await db.deviceConfiguration.findFirstOrThrow({
    where: { deviceId },
    orderBy: { version: "desc" },
  });
  const applied = await db.deviceConfiguration.findFirst({
    where: { deviceId, status: "applied" },
    orderBy: { version: "desc" },
  });
  return {
    desired: { ...desired, payload: JSON.parse(desired.payload) },
    applied: applied
      ? { ...applied, payload: JSON.parse(applied.payload) }
      : null,
  };
}

async function publishConfiguration() {
  const c = await db.deviceConfiguration.findFirstOrThrow({
    where: { deviceId },
    orderBy: { version: "desc" },
  });
  await bus.publishAsync(
    `${prefix}/config/desired`,
    JSON.stringify({
      schemaVersion: 1,
      deviceId,
      version: c.version,
      settings: JSON.parse(c.payload),
    }),
    { qos: 1, retain: true },
  );
}

async function transitionAlert() {
  const online = connection() === "online";
  const state = !online
    ? "offline"
    : !lastReading?.sensorValid
      ? "sensor-failure"
      : lastReading.level;
  if (state === lastAlertState) return;
  const messages: Record<string, string> = {
    offline:
      "Sem comunicação recente com o dispositivo. A condição ambiental atual é desconhecida.",
    "sensor-failure": "O dispositivo informou falha na leitura do sensor.",
    attention: "Umidade elevada pelo tempo de atenção configurado.",
    high: "Umidade elevada pelo tempo de alerta alto configurado.",
  };
  await db.$transaction(async (tx) => {
    await tx.alert.updateMany({
      where: { deviceId, source, endedAt: null },
      data: { endedAt: new Date() },
    });
    if (messages[state])
      await tx.alert.create({
        data: { deviceId, source, level: state, message: messages[state] },
      });
  });
  lastAlertState = state;
  broadcast();
}

const availabilitySchema = z
  .object({
    schemaVersion: z.literal(1),
    deviceId: z.string(),
    source: z.literal("physical"),
    bootId: z.string().min(1),
    status: z.enum(["online", "offline"]),
  })
  .strict();
const ackSchema = z
  .object({
    schemaVersion: z.literal(1),
    deviceId: z.string(),
    source: z.literal("physical"),
    version: z.number().int().positive(),
    status: z.literal("applied"),
  })
  .strict();

async function processMessage(
  topic: string,
  buffer: Buffer,
  retained: boolean,
) {
  if (buffer.length > 16_384) throw new Error("Mensagem MQTT acima do limite.");
  const payload: unknown = JSON.parse(buffer.toString());
  if (topic === `${prefix}/telemetry`) {
    if (retained) return;
    const t = telemetrySchema.parse(payload);
    if (t.deviceId !== deviceId || t.source !== source) return;
    const measuredAt = new Date(t.measuredAt);
    if (Math.abs(Date.now() - measuredAt.getTime()) > 60_000)
      throw new Error("Telemetria fora da janela de tempo ao vivo.");
    if (lastReading?.bootId === t.bootId && t.sequence <= lastReading.sequence)
      return;
    if (lastReading && measuredAt.getTime() < lastReading.measuredAt.getTime())
      return;
    if (availability === "offline" && availabilityBootId === t.bootId) return;
    const { schemaVersion: _schemaVersion, ...values } = t;
    const reading = await db.reading.create({
      data: { ...values, measuredAt },
    });
    lastReading = reading;
    lastLiveReceivedAt = Date.now();
    availability = "online";
    availabilityBootId = t.bootId;
    await transitionAlert();
    broadcast();
  } else if (topic === `${prefix}/availability`) {
    const a = availabilitySchema.parse(payload);
    if (a.deviceId !== deviceId || a.source !== source) return;
    // Ignore an old last-will delivered after a different boot has already started.
    if (
      a.status === "offline" &&
      availabilityBootId &&
      a.bootId !== availabilityBootId
    )
      return;
    availability = a.status;
    availabilityBootId = a.bootId;
    if (a.status === "offline") lastLiveReceivedAt = 0;
    if (!retained && a.status === "online") await publishConfiguration();
    await transitionAlert();
    broadcast();
  } else if (topic === `${prefix}/config/reported`) {
    const ack = ackSchema.parse(payload);
    if (ack.deviceId !== deviceId || ack.source !== source) return;
    const desired = await db.deviceConfiguration.findFirstOrThrow({
      where: { deviceId },
      orderBy: { version: "desc" },
    });
    if (ack.version !== desired.version) return;
    await db.deviceConfiguration.update({
      where: { id: desired.id },
      data: { status: "applied", appliedAt: new Date() },
    });
    broadcast();
  }
}

bus.on("connect", () => {
  bus.subscribe(
    [
      `${prefix}/telemetry`,
      `${prefix}/availability`,
      `${prefix}/config/reported`,
    ],
    { qos: 1 },
    (error) => {
      if (error) app.log.error(error, "Falha na assinatura MQTT");
      else
        publishConfiguration().catch((error) =>
          app.log.error(error, "Falha ao publicar configuração"),
        );
    },
  );
  broadcast();
});
bus.on("error", (error) => app.log.error(error, "Conexão MQTT"));
bus.on("offline", () => {
  lastLiveReceivedAt = 0;
  broadcast();
});
bus.on("message", (topic, buffer, packet) => {
  queued = queued
    .then(() => processMessage(topic, buffer, packet.retain))
    .catch((error) => {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        return;
      app.log.warn({ error: String(error), topic }, "Mensagem MQTT rejeitada");
    });
});

app.addHook("onRequest", async (request, reply) => {
  reply.header("Cache-Control", "no-store");
  if (
    ["POST", "PUT", "DELETE"].includes(request.method) &&
    request.headers.origin
  ) {
    try {
      if (new URL(request.headers.origin).host !== request.headers.host)
        return reply.code(403).send({ message: "Origem não permitida." });
    } catch {
      return reply.code(403).send({ message: "Origem inválida." });
    }
  }
  if (["/api/health", "/api/login"].includes(request.url.split("?")[0])) return;
  const token = request.cookies.agroguard_session;
  const session = token
    ? await db.session.findUnique({ where: { tokenHash: hash(token) } })
    : null;
  if (!session || session.expiresAt.getTime() <= Date.now())
    return reply.code(401).send({ message: "Entre para acessar o AgroGuard." });
});

app.setErrorHandler((error, request, reply) => {
  if (error instanceof z.ZodError)
    return reply
      .code(400)
      .send({ message: error.issues.map((i) => i.message).join(" ") });
  const statusCode = (error as { statusCode?: number }).statusCode;
  if (statusCode && statusCode >= 400 && statusCode < 500)
    return reply.code(statusCode).send({ message: "Requisição inválida." });
  request.log.error(error);
  reply.code(500).send({ message: "Não foi possível concluir a operação." });
});

app.get("/api/health", async () => {
  await db.$queryRaw`SELECT 1`;
  return { status: "ok", mqttConnected: bus.connected };
});
app.post("/api/login", async (request, reply) => {
  const now = Date.now();
  const attempts = loginAttempts.get(request.ip);
  if (attempts && attempts.until > now && attempts.count >= 10)
    return reply
      .code(429)
      .send({ message: "Muitas tentativas. Aguarde 10 minutos." });
  const { password: supplied } = z
    .object({ password: z.string().max(256) })
    .parse(request.body);
  if (
    !timingSafeEqual(Buffer.from(hash(supplied)), Buffer.from(hash(password!)))
  ) {
    loginAttempts.set(request.ip, {
      count: attempts && attempts.until > now ? attempts.count + 1 : 1,
      until: attempts && attempts.until > now ? attempts.until : now + 600_000,
    });
    return reply.code(401).send({ message: "Senha incorreta." });
  }
  loginAttempts.delete(request.ip);
  const token = randomBytes(32).toString("hex");
  await db.session.create({
    data: {
      tokenHash: hash(token),
      expiresAt: new Date(now + sessionMilliseconds),
    },
  });
  reply.setCookie("agroguard_session", token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: sessionMilliseconds / 1000,
  });
  return { authenticated: true };
});
app.get("/api/session", async () => ({ authenticated: true }));
app.post("/api/logout", async (request, reply) => {
  await db.session.deleteMany({
    where: { tokenHash: hash(request.cookies.agroguard_session!) },
  });
  reply.clearCookie("agroguard_session", { path: "/" });
  return { ok: true };
});
app.get("/api/status", async () => ({
  deviceId,
  source,
  connection: connection(),
  mqttConnected: bus.connected,
  lastReading,
  lastLiveReceivedAt: lastLiveReceivedAt
    ? new Date(lastLiveReceivedAt).toISOString()
    : null,
  staleAfterSeconds: staleMilliseconds / 1000,
  configuration: await latestConfiguration(),
}));
app.get("/api/config", async () => latestConfiguration());
app.put("/api/config", async (request, reply) => {
  const input = z
    .object({
      expectedVersion: z.number().int().positive(),
      settings: configurationSchema,
    })
    .strict()
    .parse(request.body);
  try {
    await db.$transaction(async (tx) => {
      const current = await tx.deviceConfiguration.findFirstOrThrow({
        where: { deviceId },
        orderBy: { version: "desc" },
      });
      if (current.version !== input.expectedVersion)
        throw new Error("CONFIG_CONFLICT");
      await tx.deviceConfiguration.updateMany({
        where: { deviceId, status: "pending" },
        data: { status: "superseded" },
      });
      await tx.deviceConfiguration.create({
        data: {
          deviceId,
          version: current.version + 1,
          payload: JSON.stringify(input.settings),
        },
      });
    });
  } catch (error) {
    if (
      (error instanceof Error && error.message === "CONFIG_CONFLICT") ||
      (error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002")
    ) {
      return reply
        .code(409)
        .send({
          message: "As configurações mudaram. Reabra a tela e tente novamente.",
        });
    }
    throw error;
  }
  if (bus.connected) await publishConfiguration();
  broadcast();
  return latestConfiguration();
});
app.get("/api/history", async (request) => {
  const { hours } = z
    .object({ hours: z.coerce.number().int().min(1).max(168).default(6) })
    .parse(request.query);
  const since = new Date(Date.now() - hours * 3_600_000);
  const bucketMs = Math.max(10_000, Math.ceil((hours * 3_600_000) / 240));
  const where = { deviceId, source, measuredAt: { gte: since } };
  const [buckets, recent, totals] = await Promise.all([
    db.$queryRaw<
      Array<{
        timestamp: bigint;
        temperature: number | null;
        humidity: number | null;
      }>
    >`
      SELECT CAST("measuredAt" / ${bucketMs} AS INTEGER) * ${bucketMs} AS timestamp,
        AVG(CASE WHEN "sensorValid" = 1 THEN temperature END) AS temperature,
        AVG(CASE WHEN "sensorValid" = 1 THEN humidity END) AS humidity
      FROM Reading WHERE deviceId = ${deviceId} AND source = ${source} AND measuredAt >= ${since}
      GROUP BY CAST("measuredAt" / ${bucketMs} AS INTEGER) ORDER BY timestamp ASC`,
    db.reading.findMany({ where, orderBy: { measuredAt: "desc" }, take: 30 }),
    db.reading.aggregate({
      where: { ...where, sensorValid: true },
      _count: true,
      _avg: { temperature: true, humidity: true },
      _min: { temperature: true, humidity: true },
      _max: { temperature: true, humidity: true },
    }),
  ]);
  return {
    points: buckets.map((p) => ({
      measuredAt: new Date(Number(p.timestamp)).toISOString(),
      temperature: p.temperature,
      humidity: p.humidity,
    })),
    recent,
    totals,
    bucketSeconds: bucketMs / 1000,
  };
});
app.get("/api/alerts", async () =>
  db.alert.findMany({
    where: { deviceId, source },
    orderBy: { startedAt: "desc" },
    take: 100,
  }),
);
app.get("/api/events", async (request, reply) => {
  const tokenHash = hash(request.cookies.agroguard_session!);
  const session = await db.session.findUniqueOrThrow({ where: { tokenHash } });
  reply.hijack();
  const response = reply.raw;
  response.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  response.write("retry: 3000\nevent: update\ndata: {}\n\n");
  clients.add(response);
  const heartbeat = setInterval(async () => {
    try {
      if (
        session.expiresAt.getTime() <= Date.now() ||
        !(await db.session.findUnique({ where: { tokenHash } }))
      ) {
        response.write("event: expired\ndata: {}\n\n");
        response.end();
        return;
      }
      response.write(": heartbeat\n\n");
    } catch {
      response.end();
    }
  }, 15_000);
  response.on("close", () => {
    clearInterval(heartbeat);
    clients.delete(response);
  });
});

const timer = setInterval(() => {
  queued = queued
    .then(async () => {
      await transitionAlert();
      broadcast();
      for (const [ip, item] of loginAttempts)
        if (item.until < Date.now()) loginAttempts.delete(ip);
      await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    })
    .catch((error) => app.log.error(error));
}, 5000);

async function shutdown() {
  clearInterval(timer);
  for (const response of clients) response.end();
  await bus.endAsync();
  await queued;
  await app.close();
  await db.$disconnect();
}
process.once("SIGTERM", () => {
  shutdown().catch((error) => {
    app.log.error(error);
    process.exitCode = 1;
  });
});
process.once("SIGINT", () => {
  shutdown().catch((error) => {
    app.log.error(error);
    process.exitCode = 1;
  });
});
await app.listen({ port: 3001, host: "0.0.0.0" });
