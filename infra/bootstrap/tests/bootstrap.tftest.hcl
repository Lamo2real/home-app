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
    condition     = !strcontains(aws_iam_role_policy.deploy.policy, "secretsmanager:GetSecretValue") && !strcontains(aws_iam_role_policy.deploy.policy, "dynamodb:GetItem")
    error_message = "Deploy role must not read secret values or table items"
  }
  assert {
    condition = alltrue([
      for st in jsondecode(aws_iam_role_policy.deploy.policy).Statement :
      try(st.Condition.StringEquals["iam:PermissionsBoundary"] == "arn:aws:iam::123456789012:policy/home-app-svc-boundary", false)
      if contains(flatten([st.Action]), "iam:CreateRole") || contains(flatten([st.Action]), "iam:PutRolePolicy")
    ])
    error_message = "Creating or editing service roles must require the permissions boundary"
  }
  assert {
    condition = alltrue([
      for st in jsondecode(aws_iam_role_policy.deploy.policy).Statement :
      !anytrue([for r in flatten([st.Resource]) : startswith(r, "arn:aws:s3:::home-app-import-")]) || flatten([st.Resource]) == ["arn:aws:s3:::home-app-import-123456789012"]
    ])
    error_message = "Deploy role may configure the import bucket but never touch its objects (the owner's photos)"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_policy.svc_boundary.policy).Statement :
      st.Action == ["secretsmanager:GetSecretValue"] && st.Resource == "arn:aws:secretsmanager:eu-north-1:123456789012:secret:lumen/anthropic-api-key-*"
      ]) && !anytrue([
      for st in jsondecode(aws_iam_policy.svc_boundary.policy).Statement :
      contains(flatten([st.Action]), "secretsmanager:PutSecretValue") && strcontains(jsonencode(st.Resource), "anthropic")
    ])
    error_message = "Service roles may read the Anthropic key but never write it"
  }
  assert {
    condition     = output.state_bucket == "home-app-tfstate-123456789012"
    error_message = "State bucket name"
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
