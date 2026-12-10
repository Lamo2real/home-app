# shellcheck shell=bash
# Sourced by the scripts in scripts/. Not executable on its own.
#
# The lab account is reached through an assume-role profile with MFA (e.g. `awslab`: role_arn +
# source_profile + mfa_serial). The AWS CLI asks for the MFA code and caches the session, but Terraform
# (provider and S3 backend) cannot ask for a code and fails with "assume role with MFA enabled, but
# AssumeRoleTokenProvider session option not set". So before running Terraform, swap the profile for the
# temporary credentials the CLI already holds. The values go straight into this shell's environment;
# nothing is printed.
use_plain_aws_credentials() {
  [[ -n "${AWS_PROFILE:-}" ]] || return 0
  local exports
  if ! exports="$(aws configure export-credentials --profile "$AWS_PROFILE" --format env)"; then
    echo "Could not get credentials for profile '$AWS_PROFILE' (wrong MFA code, or AWS CLI older than 2.9?)." >&2
    return 1
  fi
  eval "$exports"
  # The region still comes from the profile; keep it when the profile goes.
  if [[ -z "${AWS_REGION:-}" ]]; then
    AWS_REGION="$(aws configure get region --profile "$AWS_PROFILE" || true)"
    if [[ -n "$AWS_REGION" ]]; then export AWS_REGION; else unset AWS_REGION; fi
  fi
  unset AWS_PROFILE
}
