# Lights follow the daylight (docs/DAYLIGHT.md): the schedule, its target and the worker's permissions.
# Offline plan test: `terraform test` (no AWS credentials needed; the provider is mocked).

mock_provider "aws" {
  override_during = plan

  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }
  mock_resource "aws_dynamodb_table" {
    defaults = {
      arn = "arn:aws:dynamodb:eu-north-1:123456789012:table/home-app"
    }
  }
  mock_resource "aws_secretsmanager_secret" {
    defaults = {
      arn = "arn:aws:secretsmanager:eu-north-1:123456789012:secret:home-app/x-AbCdEf"
    }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = {
      arn = "arn:aws:logs:eu-north-1:123456789012:log-group:/aws/lambda/home-app-daylight"
    }
  }
  mock_resource "aws_cloudwatch_event_rule" {
    defaults = {
      arn = "arn:aws:events:eu-north-1:123456789012:rule/home-app-daylight"
    }
  }
}

variables {
  lambda_zip = "tests/does-not-exist.zip"
}

run "daylight" {
  command = plan

  assert {
    condition = (
      aws_lambda_function.daylight.function_name == "home-app-daylight" &&
      aws_lambda_function.daylight.handler == "home_api.daylight.worker.handler" &&
      aws_lambda_function.daylight.runtime == "python3.13" &&
      aws_lambda_function.daylight.timeout == 300 &&
      aws_lambda_function.daylight.filename == var.lambda_zip
    )
    error_message = "The daylight worker runs the API's zip with its own handler and a 300 s timeout"
  }

  assert {
    condition = (
      aws_cloudwatch_event_rule.daylight.schedule_expression == "rate(5 minutes)" &&
      aws_cloudwatch_event_rule.daylight.name == "home-app-daylight"
    )
    error_message = "One run every 5 minutes, under a home-app-* rule name (the deploy role's events scope)"
  }

  assert {
    condition = (
      aws_cloudwatch_event_target.daylight.retry_policy[0].maximum_retry_attempts == 0 &&
      aws_lambda_function_event_invoke_config.daylight.maximum_retry_attempts == 0
    )
    error_message = "A missed run is never retried on top of the next one"
  }

  assert {
    condition = (
      aws_lambda_permission.daylight.principal == "events.amazonaws.com" &&
      aws_lambda_permission.daylight.source_arn == "arn:aws:events:eu-north-1:123456789012:rule/home-app-daylight"
    )
    error_message = "Only this rule may invoke the worker"
  }

  assert {
    condition = (
      aws_iam_role.daylight.name == "home-app-svc-daylight" &&
      aws_iam_role.daylight.permissions_boundary == "arn:aws:iam::123456789012:policy/home-app-svc-boundary"
    )
    error_message = "The worker's role is a home-app-svc-* role under the service boundary"
  }

  assert {
    condition = toset(flatten([for s in jsondecode(aws_iam_role_policy.daylight.policy).Statement : s.Action])) == toset([
      "logs:CreateLogStream", "logs:PutLogEvents",
      "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query",
      "secretsmanager:GetSecretValue", "secretsmanager:PutSecretValue",
    ])
    error_message = "The worker may use the table, the Hue secrets and its logs, and nothing else (no Bedrock, no S3)"
  }
}
