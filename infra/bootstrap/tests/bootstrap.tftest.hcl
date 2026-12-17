# Offline plan test for the one-time bootstrap: `terraform -chdir=infra/bootstrap test`.
mock_provider "aws" {
  override_during = plan
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }
  mock_resource "aws_iam_openid_connect_provider" {
    defaults = {
      arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
    }
  }
  mock_resource "aws_iam_policy" {
    defaults = {
      arn = "arn:aws:iam::123456789012:policy/home-app-svc-boundary"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::123456789012:role/home-app-github-deploy"
    }
  }
  mock_resource "aws_s3_bucket" {
    defaults = {
      arn = "arn:aws:s3:::home-app-tfstate-123456789012"
    }
  }
}

run "creates_provider_and_scoped_role" {
  command = plan

  assert {
    condition     = length(aws_iam_openid_connect_provider.github) == 1
    error_message = "Creates the OIDC provider when none is given"
  }
  assert {
    condition = (
      jsondecode(aws_iam_role.deploy.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:aud"] == "sts.amazonaws.com" &&
      jsondecode(aws_iam_role.deploy.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == "repo:Lamo2real/home-app:environment:production"
    )
    error_message = "Deploy role must trust only the production environment"
  }
  assert {
    condition     = output.state_bucket == "home-app-tfstate-123456789012"
    error_message = "State bucket name"
  }
  assert {
    # deploy.yml's Terraform init uses this key.
    condition     = output.state_key == "home-app/terraform.tfstate"
    error_message = "State key must match the key in .github/workflows/deploy.yml"
  }
}

run "trusts_immutable_subject" {
  command = plan
  variables {
    github_sub_prefix = "repo:Lamo2real@143636021/home-app@1490753650"
  }
  assert {
    condition     = jsondecode(aws_iam_role.deploy.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == "repo:Lamo2real@143636021/home-app@1490753650:environment:production"
    error_message = "Must trust the immutable subject GitHub issues"
  }
}

run "reuses_existing_provider" {
  command = plan
  variables {
    existing_oidc_provider_arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
  }
  assert {
    condition     = length(aws_iam_openid_connect_provider.github) == 0
    error_message = "Must not create a second provider"
  }
}

# ---- Deploy role invariants (owner decision 2026-12-10: prefix-scoped, so new features need no admin) ----
# IAM wildcards are matched with the regex "^" + pattern ("." escaped, "*" -> ".*") + "$". A case is
# allowed when some Allow statement matches it and no unconditional Deny does; denied when an
# unconditional Deny matches it.
run "deploy_policy_invariants" {
  command = plan

  override_resource {
    target          = aws_iam_policy.deploy_guardrails
    override_during = plan
    values = {
      arn = "arn:aws:iam::123456789012:policy/home-app-github-deploy-guardrails"
    }
  }
  override_resource {
    target          = aws_iam_policy.deploy_tag_guardrails
    override_during = plan
    values = {
      arn = "arn:aws:iam::123456789012:policy/home-app-github-deploy-tag-guardrails"
    }
  }

  assert {
    condition = alltrue([
      for st in concat(jsondecode(aws_iam_role_policy.deploy.policy).Statement, jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) :
      !contains(flatten([try(st.Action, [])]), "*") && !anytrue([for a in flatten([try(st.Action, [])]) : endswith(a, ":*") && contains(flatten([try(st.Resource, [])]), "*")])
      if st.Effect == "Allow"
    ])
    error_message = "No Allow may grant Action \"*\", or \"<service>:*\" on Resource \"*\""
  }
  assert {
    condition = alltrue(flatten([
      for st in concat(jsondecode(aws_iam_role_policy.deploy.policy).Statement, jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) : [
        for a in flatten([st.Action]) : length(regexall("^[a-z0-9-]+:(Get|List|Describe)[A-Za-z]+$", a)) > 0 || contains([
          "cloudfront:CreateFunction", "cloudfront:CreateOriginAccessControl", "cloudfront:CreateCachePolicy",
          "cloudfront:CreateOriginRequestPolicy", "cloudfront:CreateResponseHeadersPolicy",
        ], a)
      ] if st.Effect == "Allow" && contains(flatten([try(st.Resource, [])]), "*") && try(st.Condition, null) == null
    ]))
    error_message = "Unconditional Allow on Resource \"*\" is for named read-only calls (Get/List/Describe, no wildcards) and creates of untaggable standalone CloudFront objects"
  }
  assert {
    condition = alltrue(flatten([
      for st in concat(jsondecode(aws_iam_role_policy.deploy.policy).Statement, jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) : [
        for r in flatten([st.Resource]) : (
          r == "*" || strcontains(r, "home-app") ||
          startswith(r, "arn:aws:cloudfront::123456789012:") || startswith(r, "arn:aws:apigateway:eu-north-1::/") ||
          r == "arn:aws:cognito-idp:eu-north-1:123456789012:userpool/*"
        )
      ] if st.Effect == "Allow"
    ]))
    error_message = "Every Allow resource is a home-app-* name or an account-scoped id-only service"
  }
  assert {
    condition = alltrue([
      for st in concat(jsondecode(aws_iam_role_policy.deploy.policy).Statement, jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) :
      try(st.Condition.StringEquals["iam:PermissionsBoundary"] == "arn:aws:iam::123456789012:policy/home-app-svc-boundary", false)
      if st.Effect == "Allow" && length(setintersection(flatten([st.Action]), ["iam:CreateRole", "iam:PutRolePolicy", "iam:AttachRolePolicy", "iam:PutRolePermissionsBoundary", "iam:DeleteRolePolicy", "iam:DetachRolePolicy"])) > 0
      ]) && anytrue([
      for st in concat(jsondecode(aws_iam_role_policy.deploy.policy).Statement, jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) :
      st.Effect == "Deny" && st.Resource == "*" &&
      try(st.Condition.StringNotEquals["iam:PermissionsBoundary"] == "arn:aws:iam::123456789012:policy/home-app-svc-boundary", false) &&
      length(setsubtract(["iam:CreateRole", "iam:PutRolePolicy", "iam:AttachRolePolicy", "iam:PutRolePermissionsBoundary"], flatten([st.Action]))) == 0
    ])
    error_message = "Creating or changing a role's permissions must require (Allow) and enforce (Deny) the boundary"
  }
  assert {
    condition = alltrue([
      for st in concat(jsondecode(aws_iam_role_policy.deploy.policy).Statement, jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) :
      flatten([st.Resource]) == ["arn:aws:iam::123456789012:role/home-app-*"] &&
      st.Condition.StringEquals["iam:PassedToService"] == ["lambda.amazonaws.com", "apigateway.amazonaws.com"]
      if st.Effect == "Allow" && anytrue([for a in flatten([st.Action]) : length(regexall("^iam:(\\*|Pass)", a)) > 0])
    ])
    error_message = "iam:PassRole only for home-app-* roles, only to Lambda and API Gateway"
  }
  assert {
    condition = anytrue([
      for st in concat(jsondecode(aws_iam_role_policy.deploy.policy).Statement, jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) :
      st.Effect == "Deny" && st.Action == "iam:*" && try(st.Condition, null) == null &&
      length(setsubtract([
        "arn:aws:iam::123456789012:role/home-app-github-deploy",
        "arn:aws:iam::123456789012:role/home-app-github-*",
        "arn:aws:iam::123456789012:policy/home-app-github-*",
        "arn:aws:iam::123456789012:policy/home-app-svc-boundary",
      ], flatten([st.Resource]))) == 0
    ])
    error_message = "The deploy role, admin-owned roles and the boundary policy must be untouchable"
  }

  # Concrete cases: what the main stack (infra/*.tf) and the deploy workflow do, and what must never happen.
  assert {
    condition = alltrue([
      for c in [
        ["sts:GetCallerIdentity", "*"],
        ["s3:GetObject", "arn:aws:s3:::home-app-tfstate-123456789012/home-app/terraform.tfstate"],
        ["s3:PutObject", "arn:aws:s3:::home-app-tfstate-123456789012/home-app/terraform.tfstate.tflock"],
        ["s3:ListBucket", "arn:aws:s3:::home-app-tfstate-123456789012"],
        ["s3:CreateBucket", "arn:aws:s3:::home-app-import-123456789012"],
        ["s3:PutBucketCORS", "arn:aws:s3:::home-app-import-123456789012"],
        ["s3:PutBucketPolicy", "arn:aws:s3:::home-app-site-123456789012"],
        ["s3:GetBucketObjectLockConfiguration", "arn:aws:s3:::home-app-site-123456789012"],
        ["s3:PutLifecycleConfiguration", "arn:aws:s3:::home-app-newfeature-123456789012"],
        ["s3:PutObject", "arn:aws:s3:::home-app-site-123456789012/assets/app.js"],
        ["s3:DeleteObject", "arn:aws:s3:::home-app-site-123456789012/old.html"],
        ["dynamodb:CreateTable", "arn:aws:dynamodb:eu-north-1:123456789012:table/home-app"],
        ["dynamodb:UpdateContinuousBackups", "arn:aws:dynamodb:eu-north-1:123456789012:table/home-app"],
        ["dynamodb:DescribeTimeToLive", "arn:aws:dynamodb:eu-north-1:123456789012:table/home-app-jobs"],
        ["secretsmanager:CreateSecret", "arn:aws:secretsmanager:eu-north-1:123456789012:secret:home-app/new-key-AbCdEf"],
        ["secretsmanager:DescribeSecret", "arn:aws:secretsmanager:eu-north-1:123456789012:secret:home-app/hue-client-AbCdEf"],
        ["secretsmanager:DeleteSecret", "arn:aws:secretsmanager:eu-north-1:123456789012:secret:home-app-other-AbCdEf"],
        ["lambda:CreateFunction", "arn:aws:lambda:eu-north-1:123456789012:function:home-app-import"],
        ["lambda:PutFunctionEventInvokeConfig", "arn:aws:lambda:eu-north-1:123456789012:function:home-app-import"],
        ["lambda:AddPermission", "arn:aws:lambda:eu-north-1:123456789012:function:home-app-api"],
        ["lambda:CreateAlias", "arn:aws:lambda:eu-north-1:123456789012:function:home-app-api:live"],
        ["logs:CreateLogGroup", "arn:aws:logs:eu-north-1:123456789012:log-group:/aws/lambda/home-app-import"],
        ["logs:PutRetentionPolicy", "arn:aws:logs:eu-north-1:123456789012:log-group:/aws/lambda/home-app-api:*"],
        ["logs:DescribeLogGroups", "*"],
        ["apigateway:POST", "arn:aws:apigateway:eu-north-1::/apis"],
        ["apigateway:PATCH", "arn:aws:apigateway:eu-north-1::/apis/abc123/routes/r1"],
        ["apigateway:GET", "arn:aws:apigateway:eu-north-1::/tags/arn%3Aaws%3Aapigateway"],
        ["apigateway:POST", "arn:aws:apigateway:eu-north-1::/apis/abc123defg/routes"],
        ["cloudfront:CreateDistribution", "*"],
        ["cloudfront:CreateFunction", "*"],
        ["cloudfront:CreateCachePolicy", "*"],
        ["cloudfront:CreateResponseHeadersPolicy", "*"],
        ["cloudfront:UpdateFunction", "arn:aws:cloudfront::123456789012:function/home-app-spa-rewrite"],
        ["cloudfront:UpdateDistribution", "arn:aws:cloudfront::123456789012:distribution/EDFDVBD6EXAMPLE"],
        ["cloudfront:CreateInvalidation", "arn:aws:cloudfront::123456789012:distribution/EDFDVBD6EXAMPLE"],
        ["cloudfront:PublishFunction", "arn:aws:cloudfront::123456789012:function/home-app-spa-rewrite"],
        ["cloudfront:CreateOriginAccessControl", "*"],
        ["cloudfront:UpdateOriginAccessControl", "arn:aws:cloudfront::123456789012:origin-access-control/E1"],
        ["cloudfront:UpdateCachePolicy", "arn:aws:cloudfront::123456789012:cache-policy/abc"],
        ["cloudfront:UpdateResponseHeadersPolicy", "arn:aws:cloudfront::123456789012:response-headers-policy/abc"],
        ["cognito-idp:CreateUserPool", "*"],
        ["cognito-idp:SetUserPoolMfaConfig", "arn:aws:cognito-idp:eu-north-1:123456789012:userpool/eu-north-1_EXAMPLE"],
        ["cognito-idp:UpdateUserPoolClient", "arn:aws:cognito-idp:eu-north-1:123456789012:userpool/eu-north-1_EXAMPLE"],
        ["cognito-idp:DescribeUserPoolDomain", "*"],
        ["iam:CreateRole", "arn:aws:iam::123456789012:role/home-app-svc-import"],
        ["iam:PutRolePolicy", "arn:aws:iam::123456789012:role/home-app-svc-api"],
        ["iam:TagRole", "arn:aws:iam::123456789012:role/home-app-worker"],
        ["iam:ListInstanceProfilesForRole", "arn:aws:iam::123456789012:role/home-app-svc-api"],
        ["iam:PassRole", "arn:aws:iam::123456789012:role/home-app-svc-api"],
        ["iam:CreatePolicy", "arn:aws:iam::123456789012:policy/home-app-shared"],
        ["sqs:CreateQueue", "arn:aws:sqs:eu-north-1:123456789012:home-app-jobs"],
        ["sns:CreateTopic", "arn:aws:sns:eu-north-1:123456789012:home-app-alerts"],
        ["events:PutRule", "arn:aws:events:eu-north-1:123456789012:rule/home-app-nightly"],
        ] : anytrue([
          for st in concat(jsondecode(aws_iam_role_policy.deploy.policy).Statement, jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) :
          st.Effect == "Allow" &&
          anytrue([for p in flatten([st.Action]) : length(regexall("^${replace(replace(p, ".", "\\."), "*", ".*")}$", c[0])) > 0]) &&
          anytrue([for p in flatten([st.Resource]) : length(regexall("^${replace(replace(p, ".", "\\."), "*", ".*")}$", c[1])) > 0])
          ]) && !anytrue([
          for st in concat(jsondecode(aws_iam_role_policy.deploy.policy).Statement, jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) :
          st.Effect == "Deny" && try(st.Condition, null) == null &&
          (try(st.Action, null) != null ? anytrue([for p in flatten([st.Action]) : length(regexall("^${replace(replace(p, ".", "\\."), "*", ".*")}$", c[0])) > 0]) : !anytrue([for p in flatten([st.NotAction]) : length(regexall("^${replace(replace(p, ".", "\\."), "*", ".*")}$", c[0])) > 0])) &&
          (try(st.Resource, null) != null ? anytrue([for p in flatten([st.Resource]) : length(regexall("^${replace(replace(p, ".", "\\."), "*", ".*")}$", c[1])) > 0]) : !anytrue([for p in flatten([st.NotResource]) : length(regexall("^${replace(replace(p, ".", "\\."), "*", ".*")}$", c[1])) > 0]))
      ])
    ])
    error_message = "The deploy role must keep every permission the main stack and the deploy workflow use"
  }
  assert {
    condition = alltrue([
      for c in [
        ["secretsmanager:GetSecretValue", "arn:aws:secretsmanager:eu-north-1:123456789012:secret:home-app/new-key-AbCdEf"],
        ["secretsmanager:GetSecretValue", "arn:aws:secretsmanager:eu-north-1:123456789012:secret:home-app/hue-tokens-AbCdEf"],
        ["secretsmanager:BatchGetSecretValue", "*"],
        ["secretsmanager:PutResourcePolicy", "arn:aws:secretsmanager:eu-north-1:123456789012:secret:home-app/hue-tokens-AbCdEf"],
        ["dynamodb:GetItem", "arn:aws:dynamodb:eu-north-1:123456789012:table/home-app"],
        ["dynamodb:Scan", "arn:aws:dynamodb:eu-north-1:123456789012:table/home-app"],
        ["dynamodb:ExportTableToPointInTime", "arn:aws:dynamodb:eu-north-1:123456789012:table/home-app"],
        ["s3:GetObject", "arn:aws:s3:::home-app-import-123456789012/scans/s1/photo/1.jpg"],
        ["s3:PutObject", "arn:aws:s3:::home-app-import-123456789012/underlay/plan.png"],
        ["s3:GetObject", "arn:aws:s3:::home-app-tfstate-123456789012/other/terraform.tfstate"],
        ["s3:PutBucketPolicy", "arn:aws:s3:::home-app-tfstate-123456789012"],
        ["s3:DeleteBucket", "arn:aws:s3:::home-app-tfstate-123456789012"],
        ["s3:DeleteObjectVersion", "arn:aws:s3:::home-app-tfstate-123456789012/home-app/terraform.tfstate"],
        ["iam:PutRolePolicy", "arn:aws:iam::123456789012:role/home-app-github-deploy"],
        ["iam:AttachRolePolicy", "arn:aws:iam::123456789012:role/home-app-github-deploy"],
        ["iam:UpdateAssumeRolePolicy", "arn:aws:iam::123456789012:role/home-app-github-deploy"],
        ["iam:PassRole", "arn:aws:iam::123456789012:role/home-app-github-deploy"],
        ["iam:CreatePolicyVersion", "arn:aws:iam::123456789012:policy/home-app-svc-boundary"],
        ["iam:CreatePolicyVersion", "arn:aws:iam::123456789012:policy/home-app-github-deploy-guardrails"],
        ["iam:DetachRolePolicy", "arn:aws:iam::123456789012:role/home-app-github-deploy"],
        ["iam:DeleteRolePermissionsBoundary", "arn:aws:iam::123456789012:role/home-app-svc-api"],
        ["iam:CreateUser", "arn:aws:iam::123456789012:user/home-app-ci"],
        ["iam:AddUserToGroup", "arn:aws:iam::123456789012:group/admins"],
        ["iam:CreateAccessKey", "arn:aws:iam::123456789012:user/someone"],
        ["iam:UpdateOpenIDConnectProviderThumbprint", "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"],
        ["iam:DeleteOpenIDConnectProvider", "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"],
        ["sts:AssumeRole", "arn:aws:iam::123456789012:role/home-app-svc-api"],
        ["cognito-idp:AdminCreateUser", "arn:aws:cognito-idp:eu-north-1:123456789012:userpool/eu-north-1_EXAMPLE"],
        ["cognito-idp:ListUsers", "arn:aws:cognito-idp:eu-north-1:123456789012:userpool/eu-north-1_EXAMPLE"],
        ["logs:GetLogEvents", "arn:aws:logs:eu-north-1:123456789012:log-group:/aws/lambda/home-app-api:*"],
        ["lambda:InvokeFunction", "arn:aws:lambda:eu-north-1:123456789012:function:home-app-api"],
        ["lambda:InvokeFunctionUrl", "arn:aws:lambda:eu-north-1:123456789012:function:home-app-api"],
        ["lambda:CreateFunctionUrlConfig", "arn:aws:lambda:eu-north-1:123456789012:function:home-app-api"],
        ["lambda:UpdateFunctionUrlConfig", "arn:aws:lambda:eu-north-1:123456789012:function:home-app-api"],
        ["s3:PutBucketPolicy", "arn:aws:s3:::home-app-import-123456789012"],
        ["s3:DeleteBucketPolicy", "arn:aws:s3:::home-app-import-123456789012"],
        ["s3:PutBucketAcl", "arn:aws:s3:::home-app-import-123456789012"],
        ["s3:PutReplicationConfiguration", "arn:aws:s3:::home-app-newfeature-123456789012"],
        ] : anytrue([
          for st in concat(jsondecode(aws_iam_role_policy.deploy.policy).Statement, jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) :
          st.Effect == "Deny" && try(st.Condition, null) == null &&
          (try(st.Action, null) != null ? anytrue([for p in flatten([st.Action]) : length(regexall("^${replace(replace(p, ".", "\\."), "*", ".*")}$", c[0])) > 0]) : !anytrue([for p in flatten([st.NotAction]) : length(regexall("^${replace(replace(p, ".", "\\."), "*", ".*")}$", c[0])) > 0])) &&
          (try(st.Resource, null) != null ? anytrue([for p in flatten([st.Resource]) : length(regexall("^${replace(replace(p, ".", "\\."), "*", ".*")}$", c[1])) > 0]) : !anytrue([for p in flatten([st.NotResource]) : length(regexall("^${replace(replace(p, ".", "\\."), "*", ".*")}$", c[1])) > 0]))
      ])
    ])
    error_message = "Secret values, table items, the owner's files, the state bucket, the deploy role, the boundary, IAM users/groups/OIDC and Cognito users must stay explicitly denied"
  }
  assert {
    condition = alltrue([
      for c in [
        ["s3:CreateBucket", "arn:aws:s3:::someone-elses-bucket"],
        ["s3:PutBucketPolicy", "arn:aws:s3:::home-app-site-999999999999"],
        ["lambda:UpdateFunctionCode", "arn:aws:lambda:eu-north-1:123456789012:function:other-app"],
        ["dynamodb:DeleteTable", "arn:aws:dynamodb:eu-north-1:123456789012:table/other"],
        ["secretsmanager:DeleteSecret", "arn:aws:secretsmanager:eu-north-1:123456789012:secret:prod/db-AbCdEf"],
        ["secretsmanager:CreateSecret", "arn:aws:secretsmanager:eu-north-1:123456789012:secret:lumen/anthropic-api-key-AbCdEf"],
        ["bedrock:InvokeModel", "arn:aws:bedrock:eu-north-1::foundation-model/anthropic.claude-sonnet-5-5"],
        ["bedrock:PutFoundationModelEntitlement", "*"],
        ["bedrock:CreateModelInvocationJob", "*"],
        ["aws-marketplace:Subscribe", "*"],
        ["iam:CreateRole", "arn:aws:iam::123456789012:role/other-admin"],
        ["iam:PassRole", "arn:aws:iam::123456789012:role/other-admin"],
        ["sqs:DeleteQueue", "arn:aws:sqs:eu-north-1:123456789012:other-queue"],
        ["kms:CreateKey", "*"],
        ["ec2:RunInstances", "*"],
        ] : !anytrue([
          for st in concat(jsondecode(aws_iam_role_policy.deploy.policy).Statement, jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) :
          st.Effect == "Allow" &&
          anytrue([for p in flatten([st.Action]) : length(regexall("^${replace(replace(p, ".", "\\."), "*", ".*")}$", c[0])) > 0]) &&
          anytrue([for p in flatten([st.Resource]) : length(regexall("^${replace(replace(p, ".", "\\."), "*", ".*")}$", c[1])) > 0])
      ])
    ])
    error_message = "Nothing outside home-app-* names (or outside the listed service families) may be allowed; no Bedrock admin or model access"
  }
  assert {
    condition = (
      aws_iam_role_policy_attachment.deploy_guardrails.role == aws_iam_role.deploy.name &&
      aws_iam_role_policy_attachment.deploy_guardrails.policy_arn == "arn:aws:iam::123456789012:policy/home-app-github-deploy-guardrails" &&
      aws_iam_role_policy_attachment.deploy_tag_guardrails.role == aws_iam_role.deploy.name &&
      aws_iam_role_policy_attachment.deploy_tag_guardrails.policy_arn == "arn:aws:iam::123456789012:policy/home-app-github-deploy-tag-guardrails" &&
      alltrue([for st in concat(jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) : st.Effect == "Deny"])
    )
    error_message = "The guardrails (Deny only) must be attached to the deploy role"
  }

  # Tag-scoped families (random ids): someone else's (or an untagged) distribution, user pool or HTTP API is
  # off limits, including tagging it. Plain StringNotEquals (no ...IfExists), and only on the ARNs of resource
  # types that carry tags, so creates (Resource "*") and untaggable CloudFront objects are never caught.
  assert {
    condition = alltrue([
      for want in [
        ["cloudfront:*", "arn:aws:cloudfront::123456789012:distribution/*"],
        ["cognito-idp:*", "arn:aws:cognito-idp:eu-north-1:123456789012:userpool/*"],
        ["apigateway:*", "arn:aws:apigateway:eu-north-1::/apis/??????????"],
        ] : anytrue([
          for st in jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement :
          st.Effect == "Deny" && st.Action == want[0] && contains(flatten([st.Resource]), want[1]) &&
          try(st.Condition.StringNotEquals["aws:ResourceTag/app"] == "home-app", false) && length(keys(st.Condition)) == 1
      ])
    ])
    error_message = "Distributions, user pools and HTTP APIs not tagged app=home-app must be denied (TagResource included)"
  }
  assert {
    condition = alltrue(flatten([
      for st in concat(jsondecode(aws_iam_role_policy.deploy.policy).Statement, jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement, jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement) : [
        for r in flatten([try(st.Resource, [])]) :
        !strcontains(jsonencode(st.Condition), "IfExists") && r != "*" && length(regexall(":(function|origin-access-control|cache-policy|origin-request-policy|response-headers-policy)/", r)) == 0
      ] if st.Effect == "Deny" && strcontains(jsonencode(try(st.Condition, {})), "aws:ResourceTag/app")
    ]))
    error_message = "Tag-conditioned Denies must not use ...IfExists nor reach \"*\" or untaggable CloudFront functions/policies"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_policy.deploy_tag_guardrails.policy).Statement :
      st.Effect == "Deny" && st.Action == "apigateway:*" && st.Resource == "arn:aws:apigateway:eu-north-1::/tags/*" &&
      try(st.Condition["ForAnyValue:StringEquals"]["aws:TagKeys"] == ["app"], false)
    ])
    error_message = "The app tag of an HTTP API can never be added or removed after creation"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_policy.deploy_guardrails.policy).Statement :
      st.Effect == "Deny" && st.Action == ["lambda:AddPermission"] && st.Resource == "*" &&
      alltrue([for p in st.Condition.StringNotEquals["lambda:Principal"] : endswith(p, ".amazonaws.com")])
    ])
    error_message = "Functions may be opened to AWS services only (no \"*\" or account principals)"
  }
  assert {
    condition     = length(replace(replace(aws_iam_policy.deploy_tag_guardrails.policy, " ", ""), "\n", "")) <= 6144
    error_message = "Managed policies are capped at 6,144 characters"
  }
  assert {
    condition     = length(replace(replace(aws_iam_role_policy.deploy.policy, " ", ""), "\n", "")) <= 10240
    error_message = "Inline role policies are capped at 10,240 characters"
  }
  assert {
    condition     = length(replace(replace(aws_iam_policy.deploy_guardrails.policy, " ", ""), "\n", "")) <= 6144
    error_message = "Managed policies are capped at 6,144 characters"
  }
}

run "boundary_invariants" {
  command = plan

  assert {
    condition = alltrue(flatten([
      for st in jsondecode(aws_iam_policy.svc_boundary.policy).Statement : [
        for r in flatten([st.Resource]) : r != "*" && (
          strcontains(r, "home-app") || r == "arn:aws:cognito-idp:eu-north-1:123456789012:userpool/*" ||
          (st.Sid == "ClaudeOnBedrock" && contains(["arn:aws:bedrock:*::foundation-model/anthropic.claude-*", "arn:aws:bedrock:::foundation-model/anthropic.claude-*", "arn:aws:bedrock:eu-north-1:123456789012:inference-profile/eu.anthropic.claude-*", "arn:aws:bedrock:eu-north-1:123456789012:inference-profile/global.anthropic.claude-*"], r))
        )
      ] if st.Effect == "Allow"
    ])) && alltrue(flatten([for st in jsondecode(aws_iam_policy.svc_boundary.policy).Statement : [for a in flatten([st.Action]) : !strcontains(a, "*")] if st.Effect == "Allow"]))
    error_message = "The boundary allows named runtime actions on home-app-* resources (and Claude on Bedrock) only"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_policy.svc_boundary.policy).Statement :
      st.Effect == "Allow" && st.Action == ["bedrock:InvokeModel"] && st.Resource == [
        "arn:aws:bedrock:*::foundation-model/anthropic.claude-*",
        "arn:aws:bedrock:::foundation-model/anthropic.claude-*",
        "arn:aws:bedrock:eu-north-1:123456789012:inference-profile/eu.anthropic.claude-*",
        "arn:aws:bedrock:eu-north-1:123456789012:inference-profile/global.anthropic.claude-*",
      ] && try(st.Condition, null) == null
      ]) && length([
      for st in jsondecode(aws_iam_policy.svc_boundary.policy).Statement : st
      if st.Effect == "Allow" && strcontains(jsonencode(st.Action), "bedrock:")
    ]) == 1
    error_message = "Service roles may invoke Anthropic Claude models in EU regions (EU inference profiles in eu-north-1), and nothing else in Bedrock"
  }
  assert {
    condition     = !strcontains(aws_iam_policy.svc_boundary.policy, "lumen/") && !strcontains(aws_iam_role_policy.deploy.policy, "lumen/")
    error_message = "The lumen/* secrets were only for the Anthropic key, which is gone (Claude comes through Bedrock)"
  }
  assert {
    condition     = !strcontains(aws_iam_role_policy.deploy.policy, "bedrock:")
    error_message = "The deploy role needs no Bedrock permissions (no model access, no admin)"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_policy.svc_boundary.policy).Statement :
      st.Effect == "Allow" && contains(st.Action, "secretsmanager:GetSecretValue") && contains(st.Action, "secretsmanager:PutSecretValue") &&
      st.Resource == ["arn:aws:secretsmanager:eu-north-1:123456789012:secret:home-app/*", "arn:aws:secretsmanager:eu-north-1:123456789012:secret:home-app-*"]
    ])
    error_message = "Service roles read and write home-app/* secrets (the Hue tokens)"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_policy.svc_boundary.policy).Statement :
      st.Effect == "Deny" && st.Action == "s3:*" && st.Resource == ["arn:aws:s3:::home-app-tfstate-123456789012", "arn:aws:s3:::home-app-tfstate-123456789012/*"]
    ])
    error_message = "No service role may reach the Terraform state bucket"
  }
  assert {
    condition = alltrue([
      for st in jsondecode(aws_iam_policy.svc_boundary.policy).Statement :
      try(st.Condition.StringEquals["aws:ResourceTag/app"] == "home-app", false) && alltrue([
        for a in flatten([st.Action]) : contains([
          "cognito-idp:AdminGetUser", "cognito-idp:AdminCreateUser", "cognito-idp:AdminUpdateUserAttributes",
          "cognito-idp:AdminDeleteUser", "cognito-idp:AdminDisableUser", "cognito-idp:AdminEnableUser",
          "cognito-idp:AdminUserGlobalSignOut", "cognito-idp:AdminListGroupsForUser", "cognito-idp:ListUsers",
          "cognito-idp:ListUsersInGroup",
        ], a)
      ])
      if st.Effect == "Allow" && strcontains(jsonencode(st.Action), "cognito-idp:")
    ])
    error_message = "Service roles manage people (no groups, passwords or pool settings), only in pools tagged app=home-app"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_policy.svc_boundary.policy).Statement :
      st.Effect == "Deny" && st.Resource == "*" && contains(flatten([st.Action]), "cognito-idp:Admin*") && contains(flatten([st.Action]), "cognito-idp:ListUsers*") &&
      try(st.Condition.ArnNotLike["lambda:SourceFunctionArn"] == "arn:aws:lambda:eu-north-1:123456789012:function:home-app-*", false)
    ])
    error_message = "Managing people only from code in a home-app-* function"
  }
  assert {
    condition = alltrue([
      for a in ["secretsmanager:GetSecretValue", "secretsmanager:PutSecretValue", "dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem", "lambda:InvokeFunction", "s3:GetObject", "s3:PutObject"] :
      anytrue([
        for st in jsondecode(aws_iam_policy.svc_boundary.policy).Statement :
        st.Effect == "Deny" && st.Resource == "*" && contains(flatten([st.Action]), a) &&
        try(st.Condition.ArnNotLike["lambda:SourceFunctionArn"] == "arn:aws:lambda:eu-north-1:123456789012:function:home-app-*", false)
      ])
    ])
    error_message = "Secrets, items, users, invokes and objects only from code in a home-app-* function (not a directly assumed session)"
  }
  assert {
    condition     = !strcontains(aws_iam_policy.svc_boundary.policy, "\"iam:") && !strcontains(aws_iam_policy.svc_boundary.policy, "\"sts:")
    error_message = "Service roles get no IAM or STS permissions at all"
  }
  assert {
    condition     = length(replace(replace(aws_iam_policy.svc_boundary.policy, " ", ""), "\n", "")) <= 6144
    error_message = "Managed policies are capped at 6,144 characters"
  }
}
