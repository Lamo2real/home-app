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
can assume and which can only manage `home-app-*` resources (see
[What the deploy role may manage](#what-the-deploy-role-may-manage)). It then sets the repo variables
`AWS_DEPLOY_ROLE_ARN` and `TF_STATE_BUCKET`, creates the `production` environment (deployments from
`main` only) and writes `infra/backend.hcl`. Keep `infra/bootstrap/terraform.tfstate` somewhere safe
(git-ignored, no secrets). `ASSUME_YES=1` skips the confirmations.

**Re-run it once after the prefix-scoped permissions land (December 2026).** Before that change the
deploy role and the service-role boundary listed every resource by hand, so each new feature needed this
script again with admin and MFA. After one more run, a feature that adds `home-app-*` resources in the
service families below deploys purely through CI/CD (push to `main`); no admin step.

### What the deploy role may manage

Allowed by name prefix, in this account and region (`infra/bootstrap/main.tf`):

| Service | What CI may create, change and delete |
| --- | --- |
| S3 | buckets `home-app-<purpose>-<account id>` (configuration, CORS, lifecycle, public access block); object data only in the site bucket; a bucket policy, ACL, replication or inventory only on the site bucket |
| Lambda | functions and layers `home-app-*`, with their versions, aliases, invoke configs and event source mappings; invoke permissions only for AWS services (API Gateway, EventBridge, SNS, S3); never function URLs, never invoking a function |
| DynamoDB | tables `home-app` and `home-app-*` (never items) |
| Secrets Manager | `home-app/*`, `home-app-*`: create, describe, update, tag, delete (never the value, never a resource policy) |
| CloudWatch Logs | log groups `/aws/lambda/home-app-*`, `/aws/vendedlogs/home-app-*`, `/home-app/*`, `home-app-*` |
| API Gateway | HTTP APIs tagged `app=home-app`; a new API must carry the tag when it is created (the default tags do this), and the tag can never be added or removed later |
| CloudFront | distributions tagged `app=home-app` (a new one must carry it); functions `home-app-*`; this account's OACs, cache, origin request and response headers policies (they cannot carry tags, see below) |
| Cognito | configuration and app clients of pools tagged `app=home-app`; new pools must carry the tag (never users) |
| SQS, SNS, EventBridge | queues, topics, rules and buses `home-app-*` |
| IAM | roles and managed policies `home-app-*`, **only** with the boundary `home-app-svc-boundary` attached; `iam:PassRole` of those roles to Lambda and API Gateway only |

Every role CI creates is capped by `home-app-svc-boundary`: logs, table items, `home-app/*` secrets (read
and write), S3 objects in `home-app-*-<account id>` buckets, invoking `home-app-*` functions, `home-app-*`
queues, topics and buses, looking up one user by name in pools tagged `app=home-app`, managing people in those
pools (add, change, turn off, delete), and calling Claude on
Amazon Bedrock: `bedrock:InvokeModel` on Anthropic Claude foundation models in any region
(`arn:aws:bedrock:*::foundation-model/anthropic.claude-*` and the region-less
`arn:aws:bedrock:::foundation-model/anthropic.claude-*`) and on the EU and global inference profiles in this
region (`arn:aws:bedrock:eu-north-1:<account>:inference-profile/eu.anthropic.claude-*` and `.../global.anthropic.claude-*`).
Owner decision 2026-12-13: global profiles are allowed because Claude Fable 5.2 has no EU profile, so
requests may be processed outside the EU. Changing this boundary means re-running `scripts/bootstrap-aws.sh`. Nothing else, and nothing
else in Bedrock (no streaming, no other providers, no model access or admin). The deploy role has no
Bedrock permissions at all: switching the models on is the admin's one-time step (section 5b). Secrets, table items, user lookups and invokes work only from code
running in a `home-app-*` function (Lambda's `lambda:SourceFunctionArn`), so a role whose trust policy names
someone else gets none of them; S3 objects additionally allow presigned URLs, which the import photos use.

Hard rules, written as explicit Denies (the attached `home-app-github-deploy-guardrails` policy), so no
Allow or resource policy can undo them: the deploy role never changes itself, its guardrails, the boundary
or any `home-app-github-*` role; never creates or edits a role without the boundary, and never removes one;
never reads secret values, table items, log events or the owner's files (`home-app-import-*` objects);
never invokes a function or gives it a URL or a non-AWS invoker; never opens a bucket other than the site to
anyone else (bucket policy, ACL, replication, inventory); never assumes a role; never touches IAM users,
groups, access keys or identity providers; uses the state bucket only for the Terraform state file; and
never touches a CloudFront distribution, Cognito user pool or HTTP API (or its stages) that is not tagged
`app=home-app`, including tagging one (`home-app-github-deploy-tag-guardrails`). The OIDC trust (only this repo's `production` environment) is unchanged.
`terraform -chdir=infra/bootstrap test` pins these rules offline, and CI runs it on every pull request.

Naming rules for new resources in `infra/`: `home-app-*` for everything (buckets end in `-<account id>`),
Lambda secrets under `home-app/`, and every role with
`permissions_boundary = ".../policy/home-app-svc-boundary"`. Keep `home-app-github-*` for admin-made
roles only.

**What still needs the owner (admin + MFA, `scripts/bootstrap-aws.sh`):** a service family not in the
table (for example ACM certificates and custom domains, KMS keys, Step Functions, EventBridge Scheduler,
or passing a role to any service other than Lambda or API Gateway); a runtime permission the boundary
does not have; any change to the deploy role, its trust, the guardrails or the boundary themselves; and
anything outside the naming rules above.

Limits worth knowing:

- CloudFront OACs, cache, origin request and response headers policies cannot carry tags and have random
  ids, so the deploy role can change any of them in the account (as before this change). Keep other apps'
  CloudFront in another account if that matters.
- A brand-new CloudFront distribution is created with its tags in one call; if AWS checks the tagging part
  against the new, still untagged distribution, the deny above refuses it and the first apply of that
  distribution needs the owner. Changes to the existing one are unaffected.
- HTTP API routes and integrations cannot be tagged. AWS documents tag inheritance for them only for REST
  APIs, so they are denied only when they carry another app's tag; on an untagged API of another app in this
  region the deploy role could still add routes. The API itself and its stages are fully protected.
- Bucket policies on new non-site buckets (and changes to the import bucket's policy) need the owner.

Note what the deploy role can still do by design: it deploys Lambda code, and that code runs with its
service role, so a change merged to `main` could use whatever the boundary allows (for example reading
`home-app/*` secrets). The boundary is the limit; review is the protection, as for any deploy.

## 3. Deploy: push to `main`

Every push to `main` (or a manual run of the **Deploy** workflow) does, in order:

1. **check**: the Check workflow pull requests run (`ci.yml`, called as a reusable workflow): web
   typecheck and unit tests, API `ruff check`, `ruff format --check`, mypy and pytest, the script tests,
   offline Terraform checks, and `cargo check` and `cargo test` for the desktop app. If anything fails,
   nothing deploys. The Playwright browser tests (iPhone 17, MacBook Pro 14"/16" and 32") run on the
   pull request, not here: `main` is protected with `check` required and strict, so the exact code being
   deployed already passed them. A manual run of **Deploy** does not run them either, so only start one
   on a `main` that came through a pull request.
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
uses them within a minute.

## 5b. Switch on the AI for "Use my own floor plan" (optional)

The floor-plan AI is Claude on **Amazon Bedrock**, called with the import worker's IAM role: no Anthropic
account, no API key, no secret, and it is billed on the AWS bill (docs/LAYOUT-IMPORT.md).

1. **Bootstrap, once** (admin + MFA): re-run `scripts/bootstrap-aws.sh` (section 2) after the Bedrock
   change is deployed from `main`, so the boundary allows `bedrock:InvokeModel` on Anthropic Claude (EU or
   global inference profiles). (Done on 2026-12-11: the boundary already allows Bedrock.) The old
   `lumen/anthropic-api-key` slot is no longer used and Terraform no longer tracks it; it never held a key.
   An admin can delete it once with
   `aws secretsmanager delete-secret --secret-id lumen/anthropic-api-key --region eu-north-1`.
2. **Switch the model on, once** (AWS console, signed in as the admin): in commercial regions Bedrock
   has no access request to submit any more (the old **Model access** page is for GovCloud only). A
   model is switched on the first time someone invokes it: Bedrock then starts its AWS Marketplace
   subscription in the background. That works only if whoever makes that first call has
   `aws-marketplace:Subscribe`, `aws-marketplace:Unsubscribe` and `aws-marketplace:ViewSubscriptions`.
   The worker role deliberately has none of them (only `bedrock:InvokeModel`), so the worker cannot
   switch the model on itself and the admin has to make the first call:
   - Bedrock console → region **Europe (Stockholm) eu-north-1** → **Model catalog** → **Claude Fable 5.2**
     → open it in the playground and run one short prompt. Every read (primary and escalation) uses it.
   - The account needs a valid payment method for AWS Marketplace purchases. No use-case form is needed:
     Anthropic's first-time-use form applies only to models older than Claude Opus 4.7.
   - By invoking a third-party model for the first time you accept its end user licence agreement
     (AWS Service Terms, Serverless Third-Party Model License Agreements).
   - Command-line alternative (admin + MFA, AWS CLI 2.27.42 or later), with the foundation model id (the
     profile id without `global.`: `anthropic.claude-fable-5-2`):
     `aws bedrock list-foundation-model-agreement-offers --model-id <id> --region eu-north-1`, then
     `aws bedrock create-foundation-model-agreement --model-id <id> --offer-token <token> --region eu-north-1`.
   - Check with `aws bedrock get-foundation-model-availability --model-id <id> --region eu-north-1`:
     `agreementAvailability.status` must be `AVAILABLE` (`PENDING` means still being set up; calls are
     refused until it is `AVAILABLE`).
   - After the first call, AWS says calls can still be refused for up to 2 minutes (longer while the
     agreement is `PENDING`). If the status is `AVAILABLE`, the region offers the model and calls are
     still refused, AWS says some models need extra account-level access: contact AWS Sales.

Until that is done the import screen says "The AI isn't switched on in AWS yet" and tracing over the plan
still works. After a refusal the app waits 10 minutes before it tries Bedrock again, on top of AWS's own
few minutes after the models are switched on. The model ids are
Terraform variables (`bedrock_primary_model`, `bedrock_escalation_model`, EU inference profiles only).

## 6. Add yourself and your household

```bash
AWS_PROFILE=awslab scripts/create-user.sh you@example.com
```

```bash
AWS_PROFILE=awslab scripts/enable-people.sh you@example.com
```

`create-user.sh` makes an account that shares your home (group `household`). `enable-people.sh` (once) makes you the
owner, so you can add anyone else from Settings → People, each with their own home ([PEOPLE.md](PEOPLE.md)).

The script finds the `home-app` user pool with the AWS CLI (no Terraform state needed; set
`USER_POOL_ID` to skip the lookup). Each person gets an email with a temporary password. Anyone can also
make their own account ([SIGNUP.md](SIGNUP.md)); the owner has nothing to do for that.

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

## Costs (one home, rough, per month)

| Item | Estimate |
| --- | --- |
| Secrets Manager, 2 secrets | ~$0.80 |
| Claude on Amazon Bedrock (floor-plan import, pay per token, EU inference profiles) | $0 when unused; about $2–8 per home scan |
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
