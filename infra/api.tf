# ---- Lambda ------------------------------------------------------------------------------------------
# The deploy role may create "<name>-*" roles only with the "<name>-svc-boundary" permissions boundary
# (infra/bootstrap); "<name>-github-*" names are reserved for the admin-made deploy role.
resource "aws_iam_role" "api" {
  name                 = "${var.name}-svc-api"
  permissions_boundary = local.svc_boundary_arn
  assume_role_policy   = local.lambda_trust_policy
}

resource "aws_iam_role_policy" "api" {
  name = "least-privilege"
  role = aws_iam_role.api.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.api.arn}:*"
      },
      {
        Sid    = "Table"
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query",
        ]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        Sid      = "ReadHueSecrets"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = [aws_secretsmanager_secret.hue_client.arn, aws_secretsmanager_secret.hue_tokens.arn]
      },
      {
        Sid      = "WriteHueTokens"
        Effect   = "Allow"
        Action   = ["secretsmanager:PutSecretValue"]
        Resource = aws_secretsmanager_secret.hue_tokens.arn
      },
      {
        Sid      = "EmailLookup"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminGetUser"]
        Resource = aws_cognito_user_pool.main.arn
      },
      {
        # Settings → People (docs/PEOPLE.md), in this pool only. The API checks the caller is the owner first.
        Sid    = "ManagePeople"
        Effect = "Allow"
        Action = [
          "cognito-idp:AdminCreateUser", "cognito-idp:AdminUpdateUserAttributes", "cognito-idp:AdminDeleteUser",
          "cognito-idp:AdminDisableUser", "cognito-idp:AdminEnableUser", "cognito-idp:AdminUserGlobalSignOut",
          "cognito-idp:AdminListGroupsForUser", "cognito-idp:ListUsers", "cognito-idp:ListUsersInGroup",
        ]
        Resource = aws_cognito_user_pool.main.arn
      },
      {
        # Presigned PUT URLs are signed with this role, so it needs PutObject on scan files; reading checks
        # uploads and copies the plan to the underlay; deleting is the owner's "delete photos". Kept room photos
        # (rooms/) are copied in from scans, get thumbnails, and move to gone/ when their room is deleted; window
        # views (windows/, docs/WINDOW-VIEWS.md) the same.
        Sid    = "ImportFiles"
        Effect = "Allow"
        Action = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
        Resource = [
          "${aws_s3_bucket.import.arn}/scans/*", "${aws_s3_bucket.import.arn}/underlay/*",
          "${aws_s3_bucket.import.arn}/rooms/*", "${aws_s3_bucket.import.arn}/gone/*",
          "${aws_s3_bucket.import.arn}/windows/*",
        ]
      },
      {
        Sid       = "ImportListScan"
        Effect    = "Allow"
        Action    = ["s3:ListBucket"]
        Resource  = aws_s3_bucket.import.arn
        Condition = { StringLike = { "s3:prefix" = ["scans/*", "rooms/*", "gone/*", "windows/*", "underlay/*"] } }
      },
      # The place pack (docs/PLACE.md): only this role reaches it. It is sent to gone/ and copied from there.
      {
        Sid      = "PlaceFiles"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.import.arn}/place/*"
      },
      {
        Sid       = "PlaceList"
        Effect    = "Allow"
        Action    = ["s3:ListBucket"]
        Resource  = aws_s3_bucket.import.arn
        Condition = { StringLike = { "s3:prefix" = ["place/*"] } }
      },
      {
        Sid      = "StartImportJob"
        Effect   = "Allow"
        Action   = ["lambda:InvokeFunction"]
        Resource = aws_lambda_function.import.arn
      },
    ]
  })
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/${var.name}-api"
  retention_in_days = 30
}

resource "aws_lambda_function" "api" {
  function_name    = "${var.name}-api"
  role             = aws_iam_role.api.arn
  runtime          = local.lambda_runtime
  architectures    = local.lambda_architectures
  handler          = "home_api.app.handler"
  filename         = var.lambda_zip
  source_code_hash = local.lambda_zip_hash
  memory_size      = 512
  timeout          = 15

  environment {
    variables = {
      TABLE_NAME              = aws_dynamodb_table.main.name
      HUE_CLIENT_SECRET_ID    = aws_secretsmanager_secret.hue_client.name
      HUE_TOKENS_SECRET_ID    = aws_secretsmanager_secret.hue_tokens.name
      USER_POOL_ID            = aws_cognito_user_pool.main.id
      APP_VERSION             = var.app_version
      IMPORT_BUCKET           = aws_s3_bucket.import.bucket
      IMPORT_WORKER_FUNCTION  = aws_lambda_function.import.function_name
      IMPORT_AI_READS_PER_DAY = tostring(var.import_ai_reads_per_day)
      POWERTOOLS_SERVICE_NAME = "home-api"
      POWERTOOLS_LOG_LEVEL    = "INFO"
    }
  }

  logging_config {
    log_format = "Text" # Powertools already writes one JSON object per line
    log_group  = aws_cloudwatch_log_group.api.name
  }

  depends_on = [aws_iam_role_policy.api]
}

# ---- HTTP API ----------------------------------------------------------------------------------------
resource "aws_apigatewayv2_api" "main" {
  name          = var.name
  protocol_type = "HTTP"
  description   = "Home lighting app API (CONTRACT.md section 7). Reached through CloudFront at /api/*."
}

resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.main.id
  name             = "cognito"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    issuer = "https://cognito-idp.${var.region}.amazonaws.com/${aws_cognito_user_pool.main.id}"
    # Cognito access tokens have no `aud`; API Gateway then checks `client_id` against this list.
    audience = [aws_cognito_user_pool_client.web.id]
  }
}

resource "aws_apigatewayv2_integration" "lambda" {
  api_id                 = aws_apigatewayv2_api.main.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.api.invoke_arn
  payload_format_version = "2.0"
  timeout_milliseconds   = 16000
}

resource "aws_apigatewayv2_route" "routes" {
  for_each = local.all_routes

  api_id             = aws_apigatewayv2_api.main.id
  route_key          = each.key
  target             = "integrations/${aws_apigatewayv2_integration.lambda.id}"
  authorization_type = each.value ? "JWT" : "NONE"
  authorizer_id      = each.value ? aws_apigatewayv2_authorizer.cognito.id : null
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.main.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_rate_limit  = var.api_rate_limit
    throttling_burst_limit = var.api_burst_limit
  }

  # The phone camera's routes need no sign-in: each gets a much lower ceiling than the rest of the API.
  dynamic "route_settings" {
    for_each = local.snap_throttle
    content {
      route_key              = route_settings.key
      throttling_rate_limit  = route_settings.value.rate
      throttling_burst_limit = route_settings.value.burst
    }
  }

  depends_on = [aws_apigatewayv2_route.routes]
}

resource "aws_lambda_permission" "apigw" {
  statement_id  = "AllowHttpApi"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.main.execution_arn}/*/*"
}
