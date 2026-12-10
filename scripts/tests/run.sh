#!/usr/bin/env bash
# Offline tests for scripts/: fake `aws` and `terraform` on PATH record their calls; no AWS access.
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
    # Keep what would be stored, and the temp file's path and mode, for the checks below.
    for arg in "$@"; do
      if [[ "$arg" == file://* ]]; then
        f="${arg#file://}"; cp "$f" "$WORK/stored.json"; echo "$f" > "$WORK/stored.path"
        stat -f '%Lp' "$f" 2>/dev/null > "$WORK/stored.mode" || stat -c '%a' "$f" > "$WORK/stored.mode"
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
SH
chmod +x "$WORK/bin/aws" "$WORK/bin/terraform"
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

# 6. bootstrap-aws.sh switches to plain credentials before its first AWS or Terraform call.
first_tf="$(grep -n 'terraform -chdir' "$ROOT/scripts/bootstrap-aws.sh" | head -1 | cut -d: -f1)"
helper="$(grep -n '^use_plain_aws_credentials' "$ROOT/scripts/bootstrap-aws.sh" | head -1 | cut -d: -f1)"
sts="$(grep -n 'aws sts get-caller-identity' "$ROOT/scripts/bootstrap-aws.sh" | head -1 | cut -d: -f1)"
if [[ -n "$helper" && "$helper" -lt "$sts" && "$helper" -lt "$first_tf" ]]; then
  pass "bootstrap-aws.sh uses plain credentials before Terraform"
else fail "bootstrap-aws.sh uses plain credentials before Terraform"; fi

# 7. set-anthropic-key.sh stores {"apiKey": ...} through a private temp file; the key is never an argument,
#    never printed, and the temp file is gone afterwards.
KEY='sk-ant-api03-SYNTHETIC"quote\back-AbC'
: > "$LOG"; rm -f "$WORK"/stored.*
if printf '%s\n' "$KEY" | AWS_PROFILE=awslab "$ROOT/scripts/set-anthropic-key.sh" > "$WORK/out" 2>&1 \
  && grep -q "secretsmanager put-secret-value --region eu-north-1 --secret-id lumen/anthropic-api-key --secret-string file://" "$LOG" \
  && python3 -c 'import json,sys; assert json.load(open(sys.argv[1])) == {"apiKey": sys.argv[2]}' "$WORK/stored.json" "$KEY" \
  && [[ "$(cat "$WORK/stored.mode")" == "600" ]] \
  && [[ ! -e "$(cat "$WORK/stored.path")" ]] \
  && ! grep -qF "SYNTHETIC" "$LOG" && ! grep -qF "SYNTHETIC" "$WORK/out" \
  && grep -q "Saved to lumen/anthropic-api-key" "$WORK/out"; then
  pass "set-anthropic-key.sh stores the key without showing or passing it"
else fail "set-anthropic-key.sh stores the key without showing or passing it"; cat "$WORK/out"; fi

# 8. set-anthropic-key.sh refuses an empty key or something that is not an Anthropic key, and saves nothing.
for bad in "" "not-a-key" "sk-ant-has space"; do
  : > "$LOG"
  if ! printf '%s\n' "$bad" | "$ROOT/scripts/set-anthropic-key.sh" > "$WORK/out" 2>&1 \
    && ! grep -q put-secret-value "$LOG" && grep -q "Nothing was saved" "$WORK/out" \
    && { [[ -z "$bad" ]] || ! grep -qF "$bad" "$WORK/out"; }; then
    pass "set-anthropic-key.sh refuses '${bad:-<empty>}'"
  else fail "set-anthropic-key.sh refuses '${bad:-<empty>}'"; fi
done

# 9. The key is read with `read -s` and never taken from the command line.
# shellcheck disable=SC2016 # the pattern matches a literal $1 / $@ / $*
if grep -q 'read -r -s -p "Anthropic API key' "$ROOT/scripts/set-anthropic-key.sh" \
  && ! grep -qE '\$1|\$@|\$\*' "$ROOT/scripts/set-anthropic-key.sh"; then
  pass "set-anthropic-key.sh reads the key silently, never from arguments"
else fail "set-anthropic-key.sh reads the key silently, never from arguments"; fi

# 10. Every script parses.
for f in "$ROOT"/scripts/*.sh "$ROOT"/scripts/lib/*.sh; do
  bash -n "$f" || { echo "FAIL bash -n $f"; fails=$((fails + 1)); }
done

if [[ "$fails" -ne 0 ]]; then echo "$fails failed"; exit 1; fi
echo "all script tests passed"
