# Lights follow the daylight (docs/DAYLIGHT.md) and Lumen's automations (docs/HUE.md "Automations on the server"): a
# small Lambda, from the API's zip, every minute. Daylight itself still runs every 5 minutes (the handler sees to it).
# It reads the settings and the evening's memory from the table, the weather through the API's Open-Meteo
# cache, and talks to Hue with the same tokens as the API (it may refresh the access token).
# It visits the default home and every other home that has "follow the daylight" on (docs/PEOPLE.md).

locals {
  daylight_function = "${var.name}-daylight"
}

resource "aws_iam_role" "daylight" {
  name                 = "${var.name}-svc-daylight"
  permissions_boundary = local.svc_boundary_arn
  assume_role_policy   = local.lambda_trust_policy
}

resource "aws_iam_role_policy" "daylight" {
  name = "least-privilege"
  role = aws_iam_role.daylight.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.daylight.arn}:*"
      },
      {
        # Settings, the evening's memory, the layout's site, the shared Hue cache and the weather cache.
        Sid      = "Table"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        Sid      = "ReadHueSecrets"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = [aws_secretsmanager_secret.hue_client.arn, aws_secretsmanager_secret.hue_tokens.arn]
      },
      {
        # Refreshing the access token writes the new tokens back (refresh tokens rotate).
        Sid      = "WriteHueTokens"
        Effect   = "Allow"
        Action   = ["secretsmanager:PutSecretValue"]
        Resource = aws_secretsmanager_secret.hue_tokens.arn
      },
    ]
  })
}

resource "aws_cloudwatch_log_group" "daylight" {
  name              = "/aws/lambda/${local.daylight_function}"
  retention_in_days = 30
}

resource "aws_lambda_function" "daylight" {
  function_name    = local.daylight_function
  role             = aws_iam_role.daylight.arn
  runtime          = local.lambda_runtime
  architectures    = local.lambda_architectures
  handler          = "home_api.daylight.worker.handler"
  filename         = var.lambda_zip
  source_code_hash = local.lambda_zip_hash
  memory_size      = 256
  timeout          = 300 # one home at a time; a run stops starting homes when little time is left

  environment {
    variables = {
      TABLE_NAME              = aws_dynamodb_table.main.name
      HUE_CLIENT_SECRET_ID    = aws_secretsmanager_secret.hue_client.name
      HUE_TOKENS_SECRET_ID    = aws_secretsmanager_secret.hue_tokens.name
      APP_VERSION             = var.app_version
      POWERTOOLS_SERVICE_NAME = "home-daylight"
      POWERTOOLS_LOG_LEVEL    = "INFO"
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.daylight.name
  }

  depends_on = [aws_iam_role_policy.daylight]
}

# A missed run is simply the next run a minute later: no retries, so a slow run is never repeated on top.
resource "aws_lambda_function_event_invoke_config" "daylight" {
  function_name                = aws_lambda_function.daylight.function_name
  maximum_retry_attempts       = 0
  maximum_event_age_in_seconds = 240
}

resource "aws_cloudwatch_event_rule" "daylight" {
  name                = local.daylight_function
  description         = "Automations and daylight (docs/HUE.md, docs/DAYLIGHT.md): one run every minute."
  schedule_expression = "rate(1 minute)"
}

resource "aws_cloudwatch_event_target" "daylight" {
  rule = aws_cloudwatch_event_rule.daylight.name
  arn  = aws_lambda_function.daylight.arn

  retry_policy {
    maximum_retry_attempts       = 0
    maximum_event_age_in_seconds = 240
  }
}

resource "aws_lambda_permission" "daylight" {
  statement_id  = "AllowSchedule"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.daylight.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.daylight.arn
}
