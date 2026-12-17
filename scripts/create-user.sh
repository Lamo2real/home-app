#!/usr/bin/env bash
# Invite a household member, who shares the owner's home: AWS_PROFILE=awslab scripts/create-user.sh anna@example.com
# (Someone who should have their own home: Settings → People in the app.) Cognito emails a temporary password; they choose their own at first sign-in (in the app).
# Uses only the AWS CLI (which asks for the MFA code itself), never Terraform state. Override the
# lookups with USER_POOL_ID, or USER_POOL_NAME (default home-app, infra var.name).
set -euo pipefail

EMAIL="${1:-}"
if [[ -z "$EMAIL" || "$EMAIL" != *@* ]]; then
  echo "Usage: $0 <email>" >&2
  exit 1
fi

REGION="${AWS_REGION:-eu-north-1}"
NAME="${USER_POOL_NAME:-home-app}"

POOL_ID="${USER_POOL_ID:-}"
if [[ -z "$POOL_ID" ]]; then
  POOL_ID="$(aws cognito-idp list-user-pools --region "$REGION" --max-results 60 \
    --query "UserPools[?Name=='$NAME'].Id | [0]" --output text)"
fi
if [[ -z "$POOL_ID" || "$POOL_ID" == "None" ]]; then
  echo "User pool '$NAME' not found in $REGION. Deploy first, or set USER_POOL_ID." >&2
  exit 1
fi

# Our own temporary password, never printed: Cognito's random symbols can break the HTML invite email.
TEMP="Lumen-$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')-7a"

aws cognito-idp admin-create-user \
  --region "$REGION" \
  --user-pool-id "$POOL_ID" \
  --username "$EMAIL" \
  --user-attributes Name=email,Value="$EMAIL" Name=email_verified,Value=true \
  --temporary-password "$TEMP" \
  --desired-delivery-mediums EMAIL \
  --query 'User.{username:Username,status:UserStatus}' --output table

aws cognito-idp admin-add-user-to-group \
  --region "$REGION" --user-pool-id "$POOL_ID" --group-name household --username "$EMAIL" ||
  echo "Not added to the household (run scripts/enable-people.sh first): they would get their own home." >&2

DOMAIN="$(aws cloudfront list-distributions \
  --query "DistributionList.Items[?Comment=='$NAME'].DomainName | [0]" --output text 2>/dev/null || true)"
if [[ -n "$DOMAIN" && "$DOMAIN" != "None" ]]; then URL="https://$DOMAIN"; else URL="<app_url>"; fi
echo "Invitation sent to $EMAIL. Sign in at: $URL"
