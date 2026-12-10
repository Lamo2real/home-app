#!/usr/bin/env bash
# Invite a household member: scripts/create-user.sh anna@example.com
# Cognito emails them a temporary password; they choose their own at first sign-in.
set -euo pipefail

EMAIL="${1:-}"
if [[ -z "$EMAIL" || "$EMAIL" != *@* ]]; then
  echo "Usage: $0 <email>" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REGION="${AWS_REGION:-eu-north-1}"
POOL_ID="${USER_POOL_ID:-$(terraform -chdir="$ROOT/infra" output -raw user_pool_id)}"

aws cognito-idp admin-create-user \
  --region "$REGION" \
  --user-pool-id "$POOL_ID" \
  --username "$EMAIL" \
  --user-attributes Name=email,Value="$EMAIL" Name=email_verified,Value=true \
  --desired-delivery-mediums EMAIL \
  --query 'User.{username:Username,status:UserStatus}' --output table

echo "Invitation sent to $EMAIL. Sign in at: $(terraform -chdir="$ROOT/infra" output -raw app_url 2>/dev/null || echo '<app_url>')"
