// Teste de integração da API pelo proxy Nginx. Não depende do ESP32 estar ligado
// e não grava nenhuma configuração nova: as tentativas de alteração são inválidas
// ou conflitantes de propósito, para não enviar parâmetros à placa real.
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";

const base = process.env.SMOKE_BASE_URL || "http://frontend";
let cookie = "";
async function request(path, options = {}) {
  const response = await fetch(`${base}/api${path}`, {
    ...options,
    headers: {
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      Cookie: cookie,
      ...options.headers,
    },
  });
  if (response.headers.get("set-cookie"))
    cookie = response.headers.get("set-cookie").split(";")[0];
  const data = await response.json();
  assert.equal(
    response.ok,
    true,
    `${path}: ${response.status} ${JSON.stringify(data)}`,
  );
  return data;
}

const unauthorized = await fetch(`${base}/api/status`);
assert.equal(unauthorized.status, 401);
console.log("OK acesso protegido");

const badOrigin = await fetch(`${base}/api/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: "http://outra-origem.invalid" },
  body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
});
assert.equal(badOrigin.status, 403);
const sameOriginStatus = await new Promise((resolve, reject) => {
  const req = httpRequest(`${base}/api/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Host: "localhost:8080",
      Origin: "http://localhost:8080",
    },
  }, (response) => {
    response.resume();
    response.on("end", () => resolve(response.statusCode));
  });
  req.on("error", reject);
  req.end(JSON.stringify({ password: process.env.ADMIN_PASSWORD }));
});
assert.equal(sameOriginStatus, 200, "O proxy deve preservar a porta no Host para validar a origem do navegador.");
console.log("OK proteção de origem e porta do proxy");

await request("/login", {
  method: "POST",
  body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
});
const status = await request("/status");
assert.equal(status.source, "physical");
assert.equal(status.mqttConnected, true);
console.log(`OK autenticação e MQTT · dispositivo ${status.deviceId} ${status.connection}`);

const stream = await fetch(`${base}/api/events`, {
  headers: { Cookie: cookie },
  signal: AbortSignal.timeout(5000),
});
assert.equal(stream.headers.get("content-type"), "text/event-stream");
const reader = stream.body.getReader();
const event = await reader.read();
assert.match(new TextDecoder().decode(event.value), /event: update/);
await reader.cancel();
console.log("OK SSE pelo proxy Nginx");

const history = await request("/history?hours=1");
assert.ok(Array.isArray(history.points) && Array.isArray(history.recent));
assert.ok(Array.isArray(await request("/alerts")));
console.log(`OK histórico e alertas · ${history.recent.length} leitura(s) na última hora`);

const configuration = await request("/config");
const original = configuration.desired.payload;
const badConfig = await fetch(`${base}/api/config`, {
  method: "PUT",
  headers: { Cookie: cookie, "Content-Type": "application/json" },
  body: JSON.stringify({
    expectedVersion: configuration.desired.version,
    settings: { ...original, fanOffTemperature: original.fanOnTemperature + 1 },
  }),
});
assert.equal(badConfig.status, 400);
console.log("OK validação de parâmetros");
if (configuration.desired.version > 1) {
  const conflict = await fetch(`${base}/api/config`, {
    method: "PUT",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({
      expectedVersion: configuration.desired.version - 1,
      settings: original,
    }),
  });
  assert.equal(conflict.status, 409);
  console.log("OK proteção contra edição de versão antiga");
}
assert.equal((await request("/config")).desired.version, configuration.desired.version);

await request("/logout", { method: "POST" });
const loggedOut = await fetch(`${base}/api/status`, {
  headers: { Cookie: cookie },
});
assert.equal(loggedOut.status, 401);
console.log("OK encerramento da sessão");
console.log("Integração concluída com sucesso.");
