#!/usr/bin/env bash
# Offline tests for scripts/: fake `aws`, `terraform` and `gh` on PATH record their calls; no AWS or
# GitHub access.
# Run: scripts/tests/run.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin"
LOG="$WORK/calls.log"
export LOG WORK

# Fake AWS CLI. The MFA profile `awslab` only works through the CLI; exported credentials are fake.
cat > "$WORK/bin/aws" <<'SH'
#!/usr/bin/env bash
echo "aws $* | profile=${AWS_PROFILE:-} key=${AWS_ACCESS_KEY_ID:+set}" >> "$LOG"
case "$1 $2" in
  "configure export-credentials")
    printf 'export AWS_ACCESS_KEY_ID=AKIAFAKE\nexport AWS_SECRET_ACCESS_KEY=fake\nexport AWS_SESSION_TOKEN=fake\n' ;;
  "configure get") echo "eu-north-1" ;;
  "cognito-idp list-user-pools") echo "${FAKE_POOL_ID:-None}" ;;
  "cognito-idp admin-create-user") echo "created" ;;
  "cloudfront list-distributions") echo "d111.cloudfront.net" ;;
  "secretsmanager put-secret-value")
    # Keep what would be stored, and the temp file's path and mode (GNU stat, else BSD stat).
    for arg in "$@"; do
      if [[ "$arg" == file://* ]]; then
        f="${arg#file://}"; cp "$f" "$WORK/stored.json"; echo "$f" > "$WORK/stored.path"
        stat -c '%a' "$f" 2>/dev/null > "$WORK/stored.mode" || stat -f '%Lp' "$f" > "$WORK/stored.mode"
      fi
    done
    echo "v1" ;;
esac
SH
# Terraform cannot answer an MFA prompt: fail like the real provider when only a profile is set.
cat > "$WORK/bin/terraform" <<'SH'
#!/usr/bin/env bash
echo "terraform $* | profile=${AWS_PROFILE:-} key=${AWS_ACCESS_KEY_ID:+set}" >> "$LOG"
if [[ -n "${AWS_PROFILE:-}" && -z "${AWS_ACCESS_KEY_ID:-}" ]]; then
  echo "assume role with MFA enabled, but AssumeRoleTokenProvider session option not set" >&2; exit 1
fi
case "$*" in
  *"output -raw deploy_role_arn") echo "arn:aws:iam::123456789012:role/home-app-github-deploy" ;;
  *"output -raw state_bucket") echo "home-app-tfstate-123456789012" ;;
  *"output -raw state_key") echo "home-app/terraform.tfstate" ;;
esac
SH
# Fake GitHub CLI: logged in, no OIDC subject customisation, main already allowed to deploy.
cat > "$WORK/bin/gh" <<'SH'
#!/usr/bin/env bash
echo "gh $*" >> "$LOG"
case "$*" in
  *deployment-branch-policies*--jq*) echo "main" ;;
esac
SH
chmod +x "$WORK/bin/aws" "$WORK/bin/terraform" "$WORK/bin/gh"
export PATH="$WORK/bin:$PATH"

fails=0
pass() { printf 'ok   %s\n' "$1"; }
fail() { printf 'FAIL %s\n' "$1"; sed 's/^/     /' "$LOG"; fails=$((fails + 1)); }

# 1. create-user.sh works with the MFA profile and never touches Terraform state.
: > "$LOG"
if AWS_PROFILE=awslab FAKE_POOL_ID=eu-north-1_abc "$ROOT/scripts/create-user.sh" anna@example.com > "$WORK/out" 2>&1 \
  && grep -q "admin-create-user.*--user-pool-id eu-north-1_abc" "$LOG" \
  && ! grep -q '^terraform' "$LOG" \
  && grep -q "https://d111.cloudfront.net" "$WORK/out"; then
  pass "create-user.sh looks up the pool with the AWS CLI, not Terraform"
else fail "create-user.sh looks up the pool with the AWS CLI, not Terraform"; fi

# 2. create-user.sh stops with a clear message when the pool does not exist.
: > "$LOG"
if ! AWS_PROFILE=awslab "$ROOT/scripts/create-user.sh" anna@example.com > "$WORK/out" 2>&1 \
  && grep -q "not found" "$WORK/out" && ! grep -q admin-create-user "$LOG"; then
  pass "create-user.sh refuses when the user pool is missing"
else fail "create-user.sh refuses when the user pool is missing"; fi

# 3. USER_POOL_ID skips the lookup.
: > "$LOG"
if USER_POOL_ID=eu-north-1_xyz "$ROOT/scripts/create-user.sh" bo@example.com > /dev/null 2>&1 \
  && ! grep -q list-user-pools "$LOG" && grep -q "user-pool-id eu-north-1_xyz" "$LOG"; then
  pass "create-user.sh honours USER_POOL_ID"
else fail "create-user.sh honours USER_POOL_ID"; fi

# 4. The session helper turns an MFA profile into plain credentials Terraform can use, printing nothing.
: > "$LOG"
out="$(AWS_PROFILE=awslab bash -c '
  set -euo pipefail
  source "$1/scripts/lib/aws-session.sh"
  use_plain_aws_credentials
  terraform -chdir=infra output -raw user_pool_id
  echo "profile=${AWS_PROFILE:-} region=${AWS_REGION:-}"
' _ "$ROOT" 2>&1)" || true
if [[ "$out" == "profile= region=eu-north-1" ]] && grep -q "^terraform .*profile= key=set" "$LOG"; then
  pass "use_plain_aws_credentials lets Terraform run under an MFA profile"
else fail "use_plain_aws_credentials lets Terraform run under an MFA profile (got: $out)"; fi

# 5. Without a profile the helper changes nothing.
: > "$LOG"
# shellcheck disable=SC2016 # $1 expands in the child shell
if env -u AWS_PROFILE bash -c 'source "$1/scripts/lib/aws-session.sh"; use_plain_aws_credentials' _ "$ROOT" \
  && [[ ! -s "$LOG" ]]; then
  pass "use_plain_aws_credentials is a no-op without AWS_PROFILE"
else fail "use_plain_aws_credentials is a no-op without AWS_PROFILE"; fi

# 6. bootstrap-aws.sh runs every AWS and Terraform call with plain credentials, not the MFA profile, and
#    writes backend.hcl from the bootstrap's outputs. It runs from a copy, so the repo's infra/ is untouched.
: > "$LOG"
COPY="$WORK/repo"
mkdir -p "$COPY/scripts/lib" "$COPY/infra/bootstrap"
cp "$ROOT/scripts/bootstrap-aws.sh" "$COPY/scripts/"
cp "$ROOT/scripts/lib/aws-session.sh" "$COPY/scripts/lib/"
if AWS_PROFILE=awslab ASSUME_YES=1 "$COPY/scripts/bootstrap-aws.sh" > "$WORK/out" 2>&1 \
  && grep -q '^terraform .*apply' "$LOG" \
  && ! grep -E '^(aws sts|aws iam|terraform) ' "$LOG" | grep -qv 'profile= key=set' \
  && grep -q 'key *= "home-app/terraform.tfstate"' "$COPY/infra/backend.hcl" \
  && grep -q 'bucket *= "home-app-tfstate-123456789012"' "$COPY/infra/backend.hcl"; then
  pass "bootstrap-aws.sh uses plain credentials for AWS and Terraform"
else fail "bootstrap-aws.sh uses plain credentials for AWS and Terraform"; sed 's/^/     /' "$WORK/out"; fi

# 7. set-hue-client.sh stores valid JSON through a private temp file it deletes, never in arguments.
: > "$LOG"
rm -f "$WORK/stored.json" "$WORK/stored.path" "$WORK/stored.mode"
if printf 'client-1\ns3cr\"et\nLumen app\n' | AWS_PROFILE=awslab "$ROOT/scripts/set-hue-client.sh" > "$WORK/out" 2>&1 \
  && python3 -c '
import json, sys
assert json.load(open(sys.argv[1])) == {"clientId": "client-1", "clientSecret": "s3cr\"et", "appId": "Lumen app"}
' "$WORK/stored.json" \
  && [[ "$(cat "$WORK/stored.mode")" == "600" ]] \
  && [[ ! -e "$(cat "$WORK/stored.path")" ]] \
  && ! grep -q 's3cr' "$LOG" \
  && grep -q 'within a minute' "$WORK/out"; then
  pass "set-hue-client.sh keeps the secret out of arguments and leaves no file behind"
else fail "set-hue-client.sh keeps the secret out of arguments and leaves no file behind"; sed 's/^/     /' "$WORK/out"; fi

# 8. Every script parses.
for f in "$ROOT"/scripts/*.sh "$ROOT"/scripts/lib/*.sh; do
  bash -n "$f" || { echo "FAIL bash -n $f"; fails=$((fails + 1)); }
done

if [[ "$fails" -ne 0 ]]; then echo "$fails failed"; exit 1; fi
echo "all script tests passed"
