#!/usr/bin/env bash
# One-time AWS + GitHub setup. Run by the owner with ADMIN credentials for the target account, e.g.
#   AWS_PROFILE=awslab scripts/bootstrap-aws.sh        (the lab account; asks for the MFA code once)
# Creates (infra/bootstrap): the Terraform state bucket, the GitHub OIDC provider and the
# least-privilege deploy role. Then sets the GitHub repo variables and the `production` environment.
# Optional: EXISTING_OIDC_PROVIDER_ARN=arn:aws:iam::<acct>:oidc-provider/token.actions.githubusercontent.com
set -euo pipefail

REPO="${GITHUB_REPO:-Lamo2real/home-app}"
REGION="eu-north-1"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TF_DIR="$ROOT/infra/bootstrap"
# shellcheck source=SCRIPTDIR/lib/aws-session.sh
source "$ROOT/scripts/lib/aws-session.sh"

step() { printf '\n==> %s\n' "$*"; }

for cmd in aws terraform gh; do
  command -v "$cmd" >/dev/null || { echo "Missing $cmd. Install it first (see docs/DEPLOY.md)." >&2; exit 1; }
done

step "Checking AWS credentials"
# Terraform cannot prompt for MFA: hand it the CLI's temporary credentials instead of the profile.
use_plain_aws_credentials
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
echo "Account: $ACCOUNT  Region: $REGION"
if [[ "${ASSUME_YES:-}" != "1" ]]; then
  read -r -p "Bootstrap this account for $REPO? [y/N] " ok
  [[ "$ok" == "y" || "$ok" == "Y" ]] || { echo "Stopped."; exit 1; }
fi

step "Checking GitHub CLI login"
gh auth status >/dev/null

# GitHub may issue immutable subjects (repo:owner@id/name@id); trust exactly what this repo's tokens carry.
SUB_PREFIX="$(gh api "repos/$REPO/actions/oidc/customization/sub" --jq '.sub_claim_prefix // empty' 2>/dev/null || true)"
echo "OIDC subject prefix: ${SUB_PREFIX:-repo:$REPO}"
TF_VARS=(-var "region=$REGION" -var "github_repo=$REPO" -var "github_sub_prefix=$SUB_PREFIX")
if [[ -n "${EXISTING_OIDC_PROVIDER_ARN:-}" ]]; then
  TF_VARS+=(-var "existing_oidc_provider_arn=$EXISTING_OIDC_PROVIDER_ARN")
elif aws iam get-open-id-connect-provider \
  --open-id-connect-provider-arn "arn:aws:iam::$ACCOUNT:oidc-provider/token.actions.githubusercontent.com" >/dev/null 2>&1; then
  echo "A GitHub OIDC provider already exists in this account; reusing it."
  TF_VARS+=(-var "existing_oidc_provider_arn=arn:aws:iam::$ACCOUNT:oidc-provider/token.actions.githubusercontent.com")
fi

# The state file is local and stays in the main checkout; a git worktree has none of its own.
STATE_ARGS=()
if [[ ! -f "$TF_DIR/terraform.tfstate" ]]; then
  MAIN_GIT="$(git -C "$ROOT" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
  if [[ -n "$MAIN_GIT" && -f "${MAIN_GIT%/.git}/infra/bootstrap/terraform.tfstate" ]]; then
    STATE_ARGS=(-state="${MAIN_GIT%/.git}/infra/bootstrap/terraform.tfstate")
    echo "Using the bootstrap state of the main checkout."
  fi
fi

step "terraform init (infra/bootstrap, local state)"
terraform -chdir="$TF_DIR" init -input=false

step "terraform apply (infra/bootstrap)"
terraform -chdir="$TF_DIR" apply -input=false ${STATE_ARGS[@]+"${STATE_ARGS[@]}"} ${ASSUME_YES:+-auto-approve} "${TF_VARS[@]}"

ROLE_ARN="$(terraform -chdir="$TF_DIR" output ${STATE_ARGS[@]+"${STATE_ARGS[@]}"} -raw deploy_role_arn)"
STATE_BUCKET="$(terraform -chdir="$TF_DIR" output ${STATE_ARGS[@]+"${STATE_ARGS[@]}"} -raw state_bucket)"
STATE_KEY="$(terraform -chdir="$TF_DIR" output ${STATE_ARGS[@]+"${STATE_ARGS[@]}"} -raw state_key)"

step "Setting GitHub repo variables on $REPO"
gh variable set AWS_DEPLOY_ROLE_ARN --repo "$REPO" --body "$ROLE_ARN"
gh variable set TF_STATE_BUCKET --repo "$REPO" --body "$STATE_BUCKET"

step "Creating the GitHub environment 'production'"
# Only main may deploy: the OIDC role trusts this environment alone.
gh api --method PUT "repos/$REPO/environments/production" --input - >/dev/null <<'JSON'
{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
JSON
if ! gh api "repos/$REPO/environments/production/deployment-branch-policies" --jq '.branch_policies[].name' | grep -qx main; then
  gh api --method POST "repos/$REPO/environments/production/deployment-branch-policies" -f name=main -f type=branch >/dev/null
fi
echo "Environment 'production' accepts deployments from main only."

step "Writing infra/backend.hcl for local terraform runs"
cat > "$ROOT/infra/backend.hcl" <<HCL
bucket       = "$STATE_BUCKET"
key          = "$STATE_KEY"
region       = "$REGION"
use_lockfile = true
encrypt      = true
HCL

step "Done"
echo "Deploy role:  $ROLE_ARN"
echo "State bucket: $STATE_BUCKET"
echo "Keep infra/bootstrap/terraform.tfstate safe (git-ignored, no secrets inside)."
echo "Next: push to main (or run the Deploy workflow), then follow docs/DEPLOY.md."
