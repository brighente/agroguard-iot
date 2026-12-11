#!/bin/sh
set -eu
# Recria os arquivos a cada início: após um restart eles já existem com dono mosquitto
# e o mosquitto_passwd recusa sobrescrevê-los.
rm -f /tmp/agroguard-passwords /tmp/agroguard-acl
mosquitto_passwd -b -c /tmp/agroguard-passwords "$MQTT_USERNAME" "$MQTT_PASSWORD"
printf 'user %s\ntopic readwrite agroguard/#\n' "$MQTT_USERNAME" > /tmp/agroguard-acl
chown mosquitto:mosquitto /tmp/agroguard-passwords /tmp/agroguard-acl
chmod 600 /tmp/agroguard-passwords /tmp/agroguard-acl
exec /usr/sbin/mosquitto -c /mosquitto/config/mosquitto.conf
