#!/bin/sh
set -e

# Log in to Azure using the service principal
az login --service-principal \
  --username "$AZURE_CLIENT_ID" \
  --password "$AZURE_CLIENT_SECRET" \
  --tenant "$AZURE_TENANT_ID"

# Download the certificate in PFX format from Key Vault
az keyvault secret download \
  --vault-name "$KEY_VAULT_NAME" \
  --name "$CERTIFICATE_NAME" \
  --file /etc/nginx/ssl/ghostcert.pfx

# Check if the downloaded file is ASCII (base64-encoded) instead of binary.
if file /etc/nginx/ssl/ghostcert.pfx | grep -q "ASCII text"; then
    echo "Decoding base64 encoded certificate file..."
    base64 -d /etc/nginx/ssl/ghostcert.pfx > /etc/nginx/ssl/ghostcert.decoded.pfx
    mv /etc/nginx/ssl/ghostcert.decoded.pfx /etc/nginx/ssl/ghostcert.pfx
fi

# Convert PFX to PEM format (certificate)
openssl pkcs12 -in /etc/nginx/ssl/ghostcert.pfx -clcerts -nokeys -out /etc/nginx/ssl/ghostcert.crt -passin pass:""

# Convert PFX to PEM format (private key)
openssl pkcs12 -in /etc/nginx/ssl/ghostcert.pfx -nocerts -nodes -out /etc/nginx/ssl/ghostcert.key -passin pass:""

# Start NGINX in the foreground
nginx -g "daemon off;"
