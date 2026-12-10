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
