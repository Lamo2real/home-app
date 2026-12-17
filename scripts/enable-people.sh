#!/usr/bin/env bash
# One-time: switch on Settings → People (docs/PEOPLE.md), run by the owner with ADMIN credentials:
#   AWS_PROFILE=awslab scripts/enable-people.sh you@example.com        (your own sign-in email)
# 1. scripts/bootstrap-aws.sh: lets the API manage people and Cognito call the mail function (asks first).
# 2. Makes the groups `owner` and `household` and puts you in `owner`.
# Safe to run again. Nobody is emailed. The address is not stored in the repository.
#   --household other@example.com  (repeatable): that existing user keeps seeing your home.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=SCRIPTDIR/lib/aws-session.sh
source "$ROOT/scripts/lib/aws-session.sh"

OWNER=""
HOUSEHOLD=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --household) HOUSEHOLD+=("${2:?--household needs an email}"); shift 2 ;;
    *) OWNER="$1"; shift ;;
  esac
done
if [[ -z "$OWNER" || "$OWNER" != *@* ]]; then
  echo "Usage: $0 <your sign-in email> [--household <email>]..." >&2
  exit 1
fi

use_plain_aws_credentials # one MFA code for everything below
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

cognito() { aws cognito-idp "$@" --region "$REGION" --user-pool-id "$POOL_ID"; }

# Check the owner exists before changing anything.
cognito admin-get-user --username "$OWNER" >/dev/null || { echo "No user with that email." >&2; exit 1; }

"$ROOT/scripts/bootstrap-aws.sh"

for group in owner household; do
  cognito get-group --group-name "$group" >/dev/null 2>&1 || cognito create-group --group-name "$group" >/dev/null
done
cognito admin-add-user-to-group --group-name owner --username "$OWNER"
for email in ${HOUSEHOLD[@]+"${HOUSEHOLD[@]}"}; do
  cognito admin-add-user-to-group --group-name household --username "$email"
done

echo
echo "Done: you are the owner. Lumen shows Settings → People after the next deploy."
echo "Users who are not the owner or household get their own, empty home. Existing users:"
cognito list-users --query "Users[].Attributes[?Name=='email'].Value[]" --output text
