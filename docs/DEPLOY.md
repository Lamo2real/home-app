# Deploy runbook

AWS region `eu-north-1`. Serverless: CloudFront + S3 for the app, API Gateway HTTP API + one Python
Lambda, DynamoDB, Secrets Manager, Cognito. Infrastructure is Terraform; deploys run from GitHub
Actions with OIDC (no stored AWS keys). The app is served at the CloudFront default domain.

## 0. Prerequisites (owner's machine)

- An AWS account where you have admin rights, and the AWS CLI v2.
- Terraform ≥ 1.10, `gh` (logged in with admin on `Lamo2real/home-app`), `uv`, Node 22, python3.
- A Philips Hue account that owns the bridge, and a developer account at developers.meethue.com.

## 1. Sign in to AWS

```bash
aws configure sso --profile home-admin     # once; or `aws login` with the newer CLI
aws sso login --profile home-admin
export AWS_PROFILE=home-admin
```

## 2. Bootstrap (once)

```bash
scripts/bootstrap-aws.sh
```

Runs `infra/bootstrap` with local state: the Terraform state bucket (versioned, encrypted, TLS only,
S3 native locking), the GitHub OIDC provider (reused if the account already has one) and the role
`home-app-github-deploy`, which only `main` and the `production` environment of this repo can assume
and which can only manage `home-app-*` resources. It then sets the repo variables
`AWS_DEPLOY_ROLE_ARN` and `TF_STATE_BUCKET`, creates the `production` environment and writes
`infra/backend.hcl`. Keep `infra/bootstrap/terraform.tfstate` somewhere safe (git-ignored, no secrets).

## 3. First deploy

Push to `main` (or run the **Deploy** workflow by hand). It tests and packages the API
(`api/build.sh`), builds `web/`, runs `terraform apply` in `infra/`, uploads the app to S3, writes
`/config.json` and invalidates CloudFront. Its summary shows the app URL and the Hue callback URL.

Locally instead (same result, uses your admin profile):

```bash
api/build.sh && npm ci && npm run build -w web
terraform -chdir=infra init -backend-config=backend.hcl
terraform -chdir=infra apply
terraform -chdir=infra output
```

(Then upload `web/dist` as the workflow's "Upload web app" step does.)

## 4. Register the Hue Remote API app

At developers.meethue.com → Remote Hue API → add an app. Callback URL: the `hue_callback_url`
output (`https://<id>.cloudfront.net/api/hue/callback`). Note the Client ID, Client Secret and App ID.

## 5. Store the Hue client credentials

```bash
scripts/set-hue-client.sh
```

Prompts for the three values (the secret hidden) and writes `home-app/hue-client`. Values never reach
shell history, process arguments or Terraform state.

## 6. Add household members

```bash
scripts/create-user.sh you@example.com
scripts/create-user.sh partner@example.com
```

Each gets an email with a temporary password. There is no self sign-up. TOTP MFA is optional per user.

## 7. Sign in and connect Hue

Open the `app_url`, sign in, then **Settings → Connect Hue**, log in with the Philips account and
approve. You land back on Settings with Hue linked. Then run the hardware checklist in `docs/HUE.md`.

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

1. In `infra/data.tf` and `infra/auth.tf` remove the `prevent_destroy` lifecycle blocks, set
   `deletion_protection_enabled = false` (table) and `deletion_protection = "INACTIVE"` (user pool),
   `terraform apply`, then empty the site bucket (`aws s3 rm s3://<site_bucket> --recursive`) and run
   `terraform -chdir=infra destroy`. Secrets are deleted after a 7-day recovery window.
2. Bootstrap: remove `prevent_destroy` from the state bucket, empty it (all versions), and run
   `terraform -chdir=infra/bootstrap destroy`. Delete the repo variables and the `production` environment.
3. Remove the app at developers.meethue.com and account.meethue.com.
