#!/usr/bin/env bash
# Store the Anthropic API key for the layout import in Secrets Manager (lumen/anthropic-api-key).
# Usage: AWS_PROFILE=awslab scripts/set-anthropic-key.sh   (the AWS CLI asks for the MFA code itself)
# The key is read from the terminal silently (`read -s`, never an argument) and passed to the AWS CLI
# through a 0600 temp file, so it never appears in shell history, process arguments, the environment
# or the terminal. Lumen only ever uses it from the import worker; it is never logged or sent to the browser.
set -euo pipefail

SECRET_ID="${ANTHROPIC_SECRET_ID:-lumen/anthropic-api-key}"
REGION="${AWS_REGION:-eu-north-1}"

read -r -s -p "Anthropic API key (hidden, starts with sk-ant-): " API_KEY
echo

if [[ -z "$API_KEY" ]]; then
  echo "No key typed. Nothing was saved." >&2
  exit 1
fi
if [[ "$API_KEY" =~ [[:space:]] ]]; then
  unset API_KEY
  echo "The key has a space in it. Copy it again from console.anthropic.com. Nothing was saved." >&2
  exit 1
fi
if [[ "$API_KEY" != sk-ant-* ]]; then
  unset API_KEY
  echo "That does not look like an Anthropic API key (they start with sk-ant-). Nothing was saved." >&2
  exit 1
fi

umask 077
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

# JSON-escape with python3. The key goes in on stdin via bash's builtin printf (no new process, so
# nothing shows up in `ps`), never as an argument or environment variable.
printf '%s' "$API_KEY" | python3 -c '
import json, sys
json.dump({"apiKey": sys.stdin.read()}, sys.stdout)
' > "$TMP"
unset API_KEY

aws secretsmanager put-secret-value \
  --region "$REGION" \
  --secret-id "$SECRET_ID" \
  --secret-string "file://$TMP" \
  --query 'VersionId' --output text >/dev/null

echo "Saved to $SECRET_ID. The layout import can use the AI within a minute."
