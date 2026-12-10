#!/usr/bin/env bash
# Store the Hue Remote API client credentials in Secrets Manager (home-app/hue-client).
# Usage: AWS_PROFILE=awslab scripts/set-hue-client.sh   (the AWS CLI asks for the MFA code itself)
# The values are read from the terminal (the secret silently) and passed to the AWS CLI through a
# 0600 temp file, so they never appear in shell history, process arguments or the terminal.
set -euo pipefail

SECRET_ID="${HUE_CLIENT_SECRET_ID:-home-app/hue-client}"
REGION="${AWS_REGION:-eu-north-1}"

read -r -p "Hue Client ID: " CLIENT_ID
read -r -s -p "Hue Client Secret (hidden): " CLIENT_SECRET
echo
read -r -p "Hue App ID (the app name you registered at developers.meethue.com): " APP_ID

if [[ -z "$CLIENT_ID" || -z "$CLIENT_SECRET" ]]; then
  echo "Client ID and Client Secret are required." >&2
  exit 1
fi

umask 077
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

# JSON-escape with python3. The values go in on stdin via bash's builtin printf (no new process,
# so nothing shows up in `ps`), never as arguments or environment variables.
printf '%s\n%s\n%s\n' "$CLIENT_ID" "$CLIENT_SECRET" "$APP_ID" | python3 -c '
import json, sys
client_id, client_secret, app_id = sys.stdin.read().split("\n")[:3]
json.dump({"clientId": client_id, "clientSecret": client_secret, "appId": app_id}, sys.stdout)
' > "$TMP"
unset CLIENT_SECRET

aws secretsmanager put-secret-value \
  --region "$REGION" \
  --secret-id "$SECRET_ID" \
  --secret-string "file://$TMP" \
  --query 'VersionId' --output text >/dev/null

echo "Saved to $SECRET_ID. The API picks it up within 5 minutes (warm containers cache it)."
