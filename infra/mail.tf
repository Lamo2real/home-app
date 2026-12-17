# ---- Account emails (docs/PEOPLE.md "The invite email") --------------------------------------------------
# Cognito's "custom message" trigger writes the invite and the forgotten-password email; Cognito sends them
# (its own sender, no SES: that needs a verified domain). The function needs nothing but its own log.
resource "aws_iam_role" "mail" {
  name                 = "${var.name}-svc-mail"
  permissions_boundary = local.svc_boundary_arn
  assume_role_policy   = local.lambda_trust_policy
}

resource "aws_iam_role_policy" "mail" {
  name = "least-privilege"
  role = aws_iam_role.mail.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "Logs"
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = "${aws_cloudwatch_log_group.mail.arn}:*"
    }]
  })
}

resource "aws_cloudwatch_log_group" "mail" {
  name              = "/aws/lambda/${var.name}-mail"
  retention_in_days = 30
}

resource "aws_lambda_function" "mail" {
  function_name    = "${var.name}-mail"
  role             = aws_iam_role.mail.arn
  runtime          = local.lambda_runtime
  architectures    = local.lambda_architectures
  handler          = "home_api.mail.handler"
  filename         = var.lambda_zip
  source_code_hash = local.lambda_zip_hash
  memory_size      = 256
  timeout          = 5 # Cognito waits no longer

  environment {
    variables = {
      APP_ORIGIN = local.app_origin # where the "Open Lumen" button goes
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.mail.name
  }

  depends_on = [aws_iam_role_policy.mail]
}

resource "aws_lambda_permission" "mail" {
  statement_id  = "AllowCognito"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.mail.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.main.arn
}
