# Offline plan test: `terraform test` (no AWS credentials needed; the provider is mocked).

mock_provider "aws" {
  override_during = plan

  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }
  mock_resource "aws_cognito_user_pool_client" {
    defaults = {
      id = "exampleclientid0000000000"
    }
  }
  mock_resource "aws_cloudfront_distribution" {
    defaults = {
      domain_name = "d111111abcdef8.cloudfront.net"
      arn         = "arn:aws:cloudfront::123456789012:distribution/EDFDVBD6EXAMPLE"
    }
  }
  mock_resource "aws_apigatewayv2_api" {
    defaults = {
      api_endpoint  = "https://abc123.execute-api.eu-north-1.amazonaws.com"
      execution_arn = "arn:aws:execute-api:eu-north-1:123456789012:abc123"
    }
  }
  mock_resource "aws_cognito_user_pool" {
    defaults = {
      id  = "eu-north-1_EXAMPLE"
      arn = "arn:aws:cognito-idp:eu-north-1:123456789012:userpool/eu-north-1_EXAMPLE"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::123456789012:role/home-app-svc-api"
    }
  }
  mock_resource "aws_s3_bucket" {
    defaults = {
      arn                         = "arn:aws:s3:::home-app-site-123456789012"
      bucket_regional_domain_name = "home-app-site-123456789012.s3.eu-north-1.amazonaws.com"
    }
  }
  mock_resource "aws_secretsmanager_secret" {
    defaults = {
      arn = "arn:aws:secretsmanager:eu-north-1:123456789012:secret:home-app/x-AbCdEf"
    }
  }
  mock_resource "aws_dynamodb_table" {
    defaults = {
      arn = "arn:aws:dynamodb:eu-north-1:123456789012:table/home-app"
    }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = {
      arn = "arn:aws:logs:eu-north-1:123456789012:log-group:/aws/lambda/home-app-api"
    }
  }
  mock_resource "aws_lambda_function" {
    defaults = {
      invoke_arn = "arn:aws:apigateway:eu-north-1:lambda:path/2015-03-31/functions/arn:aws:lambda:eu-north-1:123456789012:function:home-app-api/invocations"
    }
  }
  mock_resource "aws_cloudfront_function" {
    defaults = {
      arn = "arn:aws:cloudfront::123456789012:function/home-app-spa-rewrite"
    }
  }
}

variables {
  lambda_zip = "tests/does-not-exist.zip"
}

run "plan" {
  command = plan

  # ---- Lambda
  assert {
    condition     = aws_lambda_function.api.runtime == "python3.13" && aws_lambda_function.api.architectures[0] == "arm64"
    error_message = "Lambda must be python3.13 on arm64"
  }
  assert {
    condition     = aws_lambda_function.api.timeout == 15 && aws_lambda_function.api.memory_size == 512
    error_message = "Lambda must have 15 s timeout and 512 MB"
  }
  assert {
    condition     = aws_lambda_function.api.handler == "home_api.app.handler"
    error_message = "Wrong handler"
  }
  assert {
    condition     = aws_cloudwatch_log_group.api.retention_in_days == 30
    error_message = "Log retention must be 30 days"
  }

  # ---- API routes and auth
  assert {
    condition     = length(aws_apigatewayv2_route.routes) == 14
    error_message = "Every CONTRACT.md section 7 route must exist"
  }
  assert {
    condition = alltrue([
      aws_apigatewayv2_route.routes["GET /api/health"].authorization_type == "NONE",
      aws_apigatewayv2_route.routes["GET /api/hue/callback"].authorization_type == "NONE",
      aws_apigatewayv2_route.routes["GET /api/home"].authorization_type == "JWT",
      aws_apigatewayv2_route.routes["PUT /api/layout"].authorization_type == "JWT",
      aws_apigatewayv2_route.routes["GET /api/sky"].authorization_type == "JWT",
    ])
    error_message = "Only health and the Hue callback may be unauthenticated"
  }
  assert {
    condition     = length([for k, r in aws_apigatewayv2_route.routes : k if r.authorization_type == "NONE"]) == 2
    error_message = "Exactly two unauthenticated routes"
  }
  assert {
    condition     = aws_apigatewayv2_authorizer.cognito.jwt_configuration[0].issuer == "https://cognito-idp.eu-north-1.amazonaws.com/eu-north-1_EXAMPLE"
    error_message = "JWT issuer must be the user pool"
  }
  assert {
    condition     = aws_apigatewayv2_stage.default.default_route_settings[0].throttling_rate_limit == 20 && aws_apigatewayv2_stage.default.default_route_settings[0].throttling_burst_limit == 40
    error_message = "Throttling must be 20 rps / 40 burst"
  }

  # ---- Cognito
  assert {
    condition     = aws_cognito_user_pool.main.admin_create_user_config[0].allow_admin_create_user_only
    error_message = "No self sign-up"
  }
  assert {
    condition     = aws_cognito_user_pool.main.mfa_configuration == "OPTIONAL"
    error_message = "TOTP MFA must be optional"
  }
  assert {
    condition = (
      aws_cognito_user_pool_client.web.generate_secret == false &&
      toset(aws_cognito_user_pool_client.web.explicit_auth_flows) == toset(["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]) &&
      aws_cognito_user_pool_client.web.prevent_user_existence_errors == "ENABLED" &&
      aws_cognito_user_pool_client.web.allowed_oauth_flows_user_pool_client == false &&
      length(aws_cognito_user_pool_client.web.callback_urls) == 0 &&
      !contains(aws_cognito_user_pool_client.web.write_attributes, "email") &&
      aws_cognito_user_pool_client.web.access_token_validity == 15 &&
      aws_cognito_user_pool_client.web.refresh_token_validity == 30
    )
    error_message = "Public client for in-app sign-in, no secret, no user enumeration"
  }

  # ---- Data
  assert {
    condition     = aws_dynamodb_table.main.billing_mode == "PAY_PER_REQUEST" && aws_dynamodb_table.main.ttl[0].attribute_name == "ttl" && aws_dynamodb_table.main.point_in_time_recovery[0].enabled
    error_message = "Table must be on-demand with TTL `ttl` and PITR"
  }
  assert {
    condition     = aws_secretsmanager_secret.hue_client.name == "home-app/hue-client" && aws_secretsmanager_secret.hue_tokens.name == "home-app/hue-tokens"
    error_message = "Secret names are part of the contract"
  }

  # ---- Site
  assert {
    condition     = aws_s3_bucket_public_access_block.site.block_public_policy && aws_s3_bucket_public_access_block.site.restrict_public_buckets
    error_message = "Site bucket must be private"
  }
  assert {
    condition     = aws_cloudfront_distribution.site.http_version == "http2and3" && aws_cloudfront_distribution.site.default_root_object == "index.html"
    error_message = "HTTP/2+3 and index.html root"
  }
  assert {
    condition = anytrue([
      for b in aws_cloudfront_distribution.site.ordered_cache_behavior :
      b.path_pattern == "/api/*" && b.target_origin_id == "api" && b.cache_policy_id == "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" && contains(b.allowed_methods, "DELETE")
    ])
    error_message = "/api/* must go to the HTTP API with caching disabled and all methods"
  }
  assert {
    condition     = length([for b in aws_cloudfront_distribution.site.ordered_cache_behavior : b if contains(["/index.html", "/sw.js", "/manifest.webmanifest", "/config.json"], b.path_pattern)]) == 4
    error_message = "index.html, sw.js, manifest and config.json need no-cache behaviours"
  }
  assert {
    condition     = strcontains(aws_cloudfront_response_headers_policy.site["default"].security_headers_config[0].content_security_policy[0].content_security_policy, "connect-src 'self' https://cognito-idp.eu-north-1.amazonaws.com")
    error_message = "CSP must allow the Cognito domain"
  }
  # The home's location (docs/TIME-AND-LOCATION.md) and the desktop release check (docs/DESKTOP-APP.md):
  # exactly these hosts, and scripts from the site only.
  assert {
    condition = alltrue([
      for d in split("; ", aws_cloudfront_response_headers_policy.site["default"].security_headers_config[0].content_security_policy[0].content_security_policy) :
      startswith(d, "connect-src ") ? d == "connect-src 'self' https://cognito-idp.eu-north-1.amazonaws.com https://nominatim.openstreetmap.org https://api.github.com" : (
        startswith(d, "img-src ") ? d == "img-src 'self' data: blob: https://tile.openstreetmap.org" : (
          startswith(d, "script-src ") ? d == "script-src 'self'" : true
        )
      )
    ])
    error_message = "CSP: connect-src adds only Nominatim and the GitHub API, img-src only the OpenStreetMap tiles, script-src stays 'self'"
  }

  # ---- Outputs
  assert {
    condition     = output.hue_callback_url == "https://d111111abcdef8.cloudfront.net/api/hue/callback"
    error_message = "Hue callback URL"
  }
  assert {
    condition     = jsondecode(output.config_json).apiBase == "/api" && jsondecode(output.config_json).auth.clientId == "exampleclientid0000000000"
    error_message = "config.json must match CONTRACT.md section 8"
  }
}
