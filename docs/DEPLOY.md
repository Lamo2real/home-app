# Deploy runbook

AWS region `eu-north-1`, in the lab account. Serverless: CloudFront + S3 for the app, API Gateway
HTTP API + one Python Lambda, DynamoDB, Secrets Manager, Cognito. Infrastructure is Terraform; deploys
run from GitHub Actions with OIDC (no stored AWS keys). The app is served at the CloudFront default domain.

## 0. Prerequisites (owner's machine)

- The AWS CLI v2 (2.9 or newer) with the `awslab` profile: an admin role in the lab account, assumed
  from `awsops` with MFA (`role_arn`, `source_profile`, `mfa_serial` in `~/.aws/config`).
- Terraform ≥ 1.10, `gh` (logged in with admin on `Lamo2real/home-app`), `uv`, Node 22, python3.
- A Philips Hue account whose **Home contains the bridge** (see step 7), and a developer account at
  developers.meethue.com.

## 1. AWS credentials: the `awslab` MFA profile

```bash
export AWS_PROFILE=awslab
aws sts get-caller-identity          # asks for the MFA code once; the CLI caches the session
```

The scripts below that only use the AWS CLI (`create-user.sh`, `set-hue-client.sh`) work with the
profile as is: the CLI asks for the MFA code itself.

**Terraform cannot.** Its AWS provider and S3 backend fail with *"assume role with MFA enabled, but
AssumeRoleTokenProvider session option not set"*. `bootstrap-aws.sh` handles this for you. For any
terraform command you run yourself, swap the profile for the CLI's temporary credentials first (they
last about an hour; run it again when they expire):

```bash
eval "$(aws configure export-credentials --profile awslab --format env)"
unset AWS_PROFILE
export AWS_REGION=eu-north-1
```

## 2. Bootstrap (once)

```bash
AWS_PROFILE=awslab scripts/bootstrap-aws.sh
```

Runs `infra/bootstrap` with local state: the Terraform state bucket (versioned, encrypted, TLS only,
S3 native locking), the GitHub OIDC provider (reused if the account already has one) and the role
`home-app-github-deploy`, which only the `production` environment of this repo (deploys from `main`)
can assume and which can only manage `home-app-*` resources. It then sets the repo variables
`AWS_DEPLOY_ROLE_ARN` and `TF_STATE_BUCKET`, creates the `production` environment (deployments from
`main` only) and writes `infra/backend.hcl`. Keep `infra/bootstrap/terraform.tfstate` somewhere safe
(git-ignored, no secrets). `ASSUME_YES=1` skips the confirmations.

## 3. Deploy: push to `main`

Every push to `main` (or a manual run of the **Deploy** workflow) does, in order:

1. **check**: the same Check workflow pull requests run (`ci.yml`, called as a reusable workflow): web
   typecheck and unit tests, the Playwright browser tests at iPhone 17, MacBook Pro 14"/16" and 32",
   API `ruff check`, `ruff format --check`, mypy and pytest, the script tests, and offline Terraform
   checks. If anything fails, nothing deploys.
2. **build**: packages the API (`api/build.sh`) and builds `web/`, with no AWS access.
3. **deploy**: in the `production` environment, assumes `home-app-github-deploy` through GitHub OIDC,
   runs `terraform apply` in `infra/`, uploads the app to S3, writes `/config.json` and invalidates
   CloudFront. Its summary shows the app URL and the Hue callback URL.

Work on a branch and open a pull request; **Check** runs on it. `main` should be protected so that the
`check` status is required before merging.

Locally instead (same result; credentials as in section 1):

```bash
api/build.sh && npm ci && npm run build -w web
terraform -chdir=infra init -backend-config=backend.hcl
terraform -chdir=infra apply
terraform -chdir=infra output
```

(Then upload `web/dist` and `config.json` as the workflow's "Upload web app" step does.)

## 4. Register the Hue Remote API app

At developers.meethue.com → Remote Hue API → add an app. Callback URL: the `hue_callback_url`
output (`https://<id>.cloudfront.net/api/hue/callback`). Note the Client ID and Client Secret. The
**App ID is the app name** you entered there.

## 5. Store the Hue client credentials

```bash
AWS_PROFILE=awslab scripts/set-hue-client.sh
```

Prompts for the Client ID, the Client Secret (hidden) and the App ID (the app name), and writes
`home-app/hue-client`. Values never reach shell history, process arguments or Terraform state. The API
picks them up within 5 minutes.

## 5b. Connect the AI for "Use my own floor plan" (optional)

```bash
AWS_PROFILE=awslab scripts/bootstrap-aws.sh        # once after this feature lands: the service-role boundary
                                                   # now allows the import bucket, worker and key secret
AWS_PROFILE=awslab scripts/set-anthropic-key.sh
```

Prompts for the Anthropic API key (hidden, never an argument) and writes `lumen/anthropic-api-key`. It
never reaches shell history, process arguments, logs, the browser or Terraform state. Without it the
import screen says "Ask the owner to connect the AI" and tracing over the plan still works
(docs/LAYOUT-IMPORT.md).

## 6. Add household members

```bash
AWS_PROFILE=awslab scripts/create-user.sh you@example.com
AWS_PROFILE=awslab scripts/create-user.sh partner@example.com
```

The script finds the `home-app` user pool with the AWS CLI (no Terraform state needed; set
`USER_POOL_ID` to skip the lookup). Each person gets an email with a temporary password. There is no
self sign-up.

## 7. Sign in and connect the bridge

1. **Set up the bridge in the Philips Hue app first.** Sign in to the Hue app with the Philips Hue
   account you will use below, and make sure the bridge is in that account's Home, with the rooms and
   lights you want. The Remote API only reaches bridges that belong to the
   signed-in account; a bridge that is on the network but not in the account's Home cannot be linked.
2. Open the `app_url` and sign in on Lumen's own sign-in screen (Cognito's API; there is no hosted
   login page or redirect). On first sign-in, enter the temporary password from the email and choose
   your own. Two-step codes (TOTP) are optional per user; "Forgot password" sends a code by email.
3. **Settings → Connect Hue**: log in with the same Philips Hue account and approve. You land back on
   Settings with Hue linked, and the rooms and lights from the Hue app appear. If it comes back with
   `hue=error`, the `reason` says which step failed (`link_button_failed` or `app_key_failed` usually
   means the account has no bridge in its Home).
4. Run the hardware checklist in `docs/HUE.md`.

## Costs (one household, rough, per month)

| Item | Estimate |
| --- | --- |
| Secrets Manager, 2 secrets | ~$0.80 |
| CloudFront, S3, Lambda, API Gateway, DynamoDB (a few thousand requests a day) | well under $1, mostly free tier |
| Cognito Essentials (a handful of users) | $0 (first 10,000 MAU free) |
| CloudWatch logs (30-day retention) | cents |
| Terraform state bucket | cents |
| **Total** | **about $1–2** |

## Tear down

The table, user pool and secrets are protected on purpose (`prevent_destroy`, deletion protection).
Use the credentials from section 1 for every terraform command.

1. In `infra/data.tf` and `infra/auth.tf` remove the `prevent_destroy` lifecycle blocks, set
   `deletion_protection_enabled = false` (table) and `deletion_protection = "INACTIVE"` (user pool),
   `terraform apply`, then empty the site bucket (`aws s3 rm s3://<site_bucket> --recursive`) and run
   `terraform -chdir=infra destroy`. Secrets are deleted after a 7-day recovery window.
2. Bootstrap: remove `prevent_destroy` from the state bucket, empty it (all versions), and run
   `terraform -chdir=infra/bootstrap destroy`. Delete the repo variables and the `production` environment.
3. Remove the app at developers.meethue.com and account.meethue.com.
