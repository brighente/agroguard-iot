#!/bin/sh
# Aponta o broker MQTT para o IP atual do computador na rede Wi-Fi.
# Uso (na pasta do projeto, depois de conectar o notebook à rede do ESP32):
#   sh infra/usar-ip-da-rede.sh            # detecta o IP da interface Wi-Fi
#   sh infra/usar-ip-da-rede.sh 192.168.0.10   # usa o IP informado
#
# Atualiza MQTT_BIND_IP no .env e MQTT_HOST nos AgroGuardConfig.h dos firmwares,
# recria o broker e o backend. Depois disso, grave o firmware de novo na placa,
# porque o IP do broker fica compilado dentro dele.
set -eu
cd "$(dirname "$0")/.."

ip_address="${1:-}"
if [ -z "$ip_address" ]; then
  # Primeira interface Wi-Fi (wl*) com IPv4.
  ip_address="$(ip -4 -o addr show | awk '$2 ~ /^wl/ { split($4, a, "/"); print a[1]; exit }')"
fi
if ! printf '%s' "$ip_address" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$'; then
  echo "Não encontrei o IP do Wi-Fi. Informe manualmente: sh infra/usar-ip-da-rede.sh <IP>" >&2
  exit 1
fi
if ! ip -4 -o addr show | grep -q " $ip_address/"; then
  echo "O IP $ip_address não existe nesta máquina. Conecte-se à rede antes." >&2
  exit 1
fi

sed -i -E "s/^MQTT_BIND_IP=.*/MQTT_BIND_IP=$ip_address/" .env
for config in firmware/*/AgroGuardConfig.h; do
  sed -i -E "s/^(constexpr char MQTT_HOST\[\] = \").*(\";)/\1$ip_address\2/" "$config"
  echo "MQTT_HOST=$ip_address em $config"
done
echo "MQTT_BIND_IP=$ip_address em .env"

docker compose up -d --no-build --force-recreate --wait mqtt backend ntp
echo
echo "Broker MQTT em $ip_address:1883 e NTP local em $ip_address:123. Grave o firmware novamente no ESP32."
