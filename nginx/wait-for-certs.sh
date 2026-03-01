#!/bin/bash

CERT_DIR="/etc/nginx/certs"
CERT_FILE="${CERT_DIR}/ghostcert.crt"
KEY_FILE="${CERT_DIR}/ghostcert.key"
RETRY_INTERVAL=5
MAX_RETRIES=12

# Wait until the certificate and key files are available
while [ ! -f "$CERT_FILE" ] || [ ! -f "$KEY_FILE" ]; do
  if [ "$RETRIES" -ge "$MAX_RETRIES" ]; then
    echo "Waiting for SSL certificates..."
    sleep 2
  fi
  sleep $RETRY_INTERVAL
  RETRIES=$((RETRIES + 1))
done

# Set the correct permissions for the certificate and key files
chown nginx:nginx "$CERT_FILE" "$KEY_FILE"
chmod 644 "$CERT_FILE" "$KEY_FILE"

# Start Nginx
nginx -g "daemon off;"
