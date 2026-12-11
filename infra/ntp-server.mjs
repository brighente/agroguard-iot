// Servidor NTP mínimo que responde com o relógio do computador.
// Usado porque redes como a da universidade bloqueiam NTP externo (UDP 123)
// e o ESP32 precisa de horário UTC para enviar telemetria. Como o backend usa
// o mesmo relógio, a placa e o servidor ficam sempre consistentes.
import dgram from "node:dgram";

const NTP_EPOCH_OFFSET = 2_208_988_800; // segundos entre 1900 e 1970
const port = Number(process.env.NTP_PORT || 123);

function writeTimestamp(buffer, offset, milliseconds) {
  const seconds = Math.floor(milliseconds / 1000) + NTP_EPOCH_OFFSET;
  const fraction = Math.floor(((milliseconds % 1000) / 1000) * 2 ** 32);
  buffer.writeUInt32BE(seconds >>> 0, offset);
  buffer.writeUInt32BE(fraction >>> 0, offset + 4);
}

const server = dgram.createSocket("udp4");
server.on("message", (request, remote) => {
  if (request.length < 48) return;
  const received = Date.now();
  const response = Buffer.alloc(48);
  response[0] = (0 << 6) | (4 << 3) | 4; // sem aviso de segundo extra, versão 4, modo servidor
  response[1] = 2; // estrato 2
  response[2] = request[2]; // intervalo de consulta pedido pelo cliente
  response[3] = 0xec; // precisão ~ 2^-20 s
  response.write("LOCL", 12, "ascii"); // identificador de referência
  writeTimestamp(response, 16, received); // referência
  request.copy(response, 24, 40, 48); // origem = horário de envio do cliente
  writeTimestamp(response, 32, received); // recebido
  writeTimestamp(response, 40, Date.now()); // enviado
  server.send(response, remote.port, remote.address);
});
server.on("listening", () =>
  console.log(`Servidor NTP local ouvindo na porta UDP ${port}`),
);
server.bind(port);
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => server.close(() => process.exit(0)));
