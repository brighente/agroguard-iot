// Diagnóstico do DHT11 — sem Wi-Fi, sem MQTT.
// Lê o sensor de duas formas a cada 3 s e mostra no Monitor Serial (115200):
//  1) leitura "crua", feita à mão, que diz EM QUE ETAPA a comunicação falha;
//  2) leitura pela biblioteca Adafruit, a mesma usada nos firmwares AgroGuard.
// Altere DHT_PIN se quiser testar outro pino.

#include <Arduino.h>
#include <DHT.h>

constexpr uint8_t DHT_PIN = 5;  // D5
DHT dht(DHT_PIN, DHT11);

constexpr int32_t TIMEOUT = -1;
// Espera o pino sair do nível `level`; retorna quantos µs ficou nele ou TIMEOUT.
int32_t waitWhile(int level, uint32_t timeoutUs) {
  uint32_t start = micros();
  while (digitalRead(DHT_PIN) == level) {
    if (micros() - start > timeoutUs) return TIMEOUT;
  }
  return static_cast<int32_t>(micros() - start);
}

void rawRead() {
  pinMode(DHT_PIN, INPUT_PULLUP);
  delay(2);
  int idle = digitalRead(DHT_PIN);
  Serial.printf("  Linha em repouso: %s\n", idle ? "ALTA (ok)" :
                "BAIXA -> DATA em curto com GND, pino errado ou sensor ao contrario");
  if (!idle) return;

  uint8_t data[5] = {0};
  int32_t lows[40], highs[40];
  // Sinal de início: segura a linha em nível baixo por 20 ms.
  pinMode(DHT_PIN, OUTPUT);
  digitalWrite(DHT_PIN, LOW);
  delay(20);
  noInterrupts();
  pinMode(DHT_PIN, INPUT_PULLUP);
  // Resposta: 20-40 µs após soltar a linha, o sensor puxa para baixo ~80 µs e solta ~80 µs.
  int32_t answered = waitWhile(HIGH, 150);
  int32_t respLow = answered == TIMEOUT ? TIMEOUT : waitWhile(LOW, 200);
  int32_t respHigh = respLow == TIMEOUT ? TIMEOUT : waitWhile(HIGH, 200);
  int bit = 0;
  for (; respHigh != TIMEOUT && bit < 40; bit++) {
    lows[bit] = waitWhile(LOW, 200);
    highs[bit] = lows[bit] == TIMEOUT ? TIMEOUT : waitWhile(HIGH, 200);
    // O último bit termina com a linha voltando ao repouso (alta), então não estoura.
    if (lows[bit] == TIMEOUT || (highs[bit] == TIMEOUT && bit < 39)) break;
  }
  interrupts();

  if (answered == TIMEOUT) {
    Serial.println("  Sensor NAO respondeu ao sinal de inicio -> sem alimentacao (VCC/GND), pino DATA em outro GPIO ou sensor danificado.");
    return;
  }
  if (respLow == TIMEOUT || respHigh == TIMEOUT) {
    Serial.println("  Sensor respondeu mas travou a linha em baixo -> mau contato ou alimentacao fraca.");
    return;
  }
  if (bit < 40) {
    Serial.printf("  Sensor respondeu, mas a transmissao parou no bit %d de 40 -> ruido/mau contato.\n", bit);
    return;
  }
  for (int i = 0; i < 40; i++) {
    data[i / 8] <<= 1;
    if (highs[i] > lows[i]) data[i / 8] |= 1;  // bit 1 = nível alto mais longo que o baixo
  }
  uint8_t sum = data[0] + data[1] + data[2] + data[3];
  Serial.printf("  Bytes: %u %u %u %u soma=%u (esperado %u) -> %s\n", data[0], data[1], data[2], data[3],
                data[4], sum, sum == data[4] ? "OK" : "ERRO de checksum (ruido)");
  if (sum == data[4]) Serial.printf("  Leitura crua: UR=%u.%u %%  T=%u.%u C\n", data[0], data[1], data[2], data[3]);
}

void setup() {
  Serial.begin(115200);
  delay(1500);  // DHT11 precisa de ~1 s após ligar
  dht.begin();
  Serial.println();
  Serial.printf("Diagnostico DHT11 no GPIO %u (D%u).\n", DHT_PIN, DHT_PIN);
}

void loop() {
  Serial.println("--- Leitura crua");
  rawRead();
  delay(2500);  // intervalo mínimo entre leituras do DHT11
  float h = dht.readHumidity();
  float t = dht.readTemperature();
  Serial.print("--- Biblioteca Adafruit: ");
  if (isnan(h) || isnan(t)) Serial.println("FALHOU");
  else Serial.printf("UR=%.1f %%  T=%.1f C\n", h, t);
  Serial.println();
  delay(2500);
}
