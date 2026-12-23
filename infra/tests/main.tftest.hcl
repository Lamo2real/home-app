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
      arn        = "arn:aws:lambda:eu-north-1:123456789012:function:home-app-api"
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
    condition     = length(aws_apigatewayv2_route.routes) == 59
    error_message = "Every CONTRACT.md section 7 route must exist"
  }
  assert {
    condition = alltrue([
      for k, r in aws_apigatewayv2_route.routes : r.authorization_type == "JWT" if r.authorization_type != "NONE"
    ])
    error_message = "Every route that is not public must use the Cognito JWT authorizer"
  }
  assert {
    condition = toset([for k, r in aws_apigatewayv2_route.routes : k if r.authorization_type == "NONE"]) == toset([
      "GET /api/health", "GET /api/hue/callback",
      "POST /api/snap/session", "POST /api/snap/uploads", "POST /api/snap/photos", "POST /api/snap/progress",
      "POST /api/unsubscribe",
    ])
    error_message = "Exactly these unauthenticated routes: health, the Hue callback, the phone camera's four and the unsubscribe link"
  }
  assert {
    condition = alltrue([
      for k, r in aws_apigatewayv2_route.routes : r.authorizer_id == null if r.authorization_type == "NONE"
    ])
    error_message = "Unauthenticated routes carry no authorizer"
  }
  # ---- The phone camera (docs/LAYOUT-IMPORT.md "Phone camera")
  assert {
    condition = (
      length([for k in keys(aws_apigatewayv2_route.routes) : k if strcontains(k, "/api/snap/")]) == 4 &&
      alltrue([for k in keys(aws_apigatewayv2_route.routes) : startswith(k, "POST ") if strcontains(k, "/api/snap/")])
    )
    error_message = "The phone has exactly four routes, all POST (the code travels in the body, never the URL)"
  }
  assert {
    condition = alltrue([
      for k in ["POST", "GET", "DELETE"] : aws_apigatewayv2_route.routes["${k} /api/import/scans/{id}/pairing"].authorization_type == "JWT"
    ])
    error_message = "Making, reading and stopping a phone code needs the Cognito token"
  }
  assert {
    condition = (
      toset(keys(local.snap_throttle)) == toset(local.snap_routes) &&
      alltrue([for k, t in local.snap_throttle : t.rate == 5 && t.burst == 10])
    )
    # (the stage's route_settings come from local.snap_throttle; their set is only known after apply)
    error_message = "Each phone route is throttled on its own at 5 rps / 10 burst"
  }
  assert {
    condition     = !strcontains(local.csp, "qr") && !strcontains(local.csp, "*") && strcontains(local.csp, "img-src 'self' data: blob:")
    error_message = "The QR code is drawn in the page: no outside QR service, no wildcards; photos show from blob: URLs"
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
    condition     = !aws_cognito_user_pool.main.admin_create_user_config[0].allow_admin_create_user_only
    error_message = "Anyone may sign up (docs/SIGNUP.md); the API gates every account on the emails tick"
  }
  assert {
    condition     = contains(aws_cognito_user_pool.main.auto_verified_attributes, "email")
    error_message = "A sign-up must verify its email with a code before the account works"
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
      startswith(d, "connect-src ") ? d == "connect-src 'self' https://cognito-idp.eu-north-1.amazonaws.com https://nominatim.openstreetmap.org https://api.github.com https://overpass-api.de https://server.arcgisonline.com https://home-app-import-123456789012.s3.eu-north-1.amazonaws.com" : (
        startswith(d, "img-src ") ? d == "img-src 'self' data: blob: https://tile.openstreetmap.org https://server.arcgisonline.com https://home-app-import-123456789012.s3.eu-north-1.amazonaws.com" : (
          startswith(d, "script-src ") ? d == "script-src 'self'" : true
        )
      )
    ])
    error_message = "CSP: connect-src adds only Nominatim, the GitHub API, Overpass, Esri World Imagery (its source table) and the import bucket, img-src only the OpenStreetMap tiles, Esri World Imagery and the import bucket, script-src stays 'self'"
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

# ---- Layout import (docs/LAYOUT-IMPORT.md): private bucket, worker, Claude on Bedrock with the worker's role --
run "import" {
  command = plan

  override_resource {
    target          = aws_s3_bucket.import
    override_during = plan
    values = {
      arn    = "arn:aws:s3:::home-app-import-123456789012"
      bucket = "home-app-import-123456789012"
      id     = "home-app-import-123456789012"
    }
  }
  override_resource {
    target          = aws_lambda_function.import
    override_during = plan
    values = {
      arn           = "arn:aws:lambda:eu-north-1:123456789012:function:home-app-import"
      function_name = "home-app-import"
    }
  }

  # ---- Bucket: private, encrypted, TLS only, 30 days, PUT from the site only
  assert {
    condition     = aws_s3_bucket.import.bucket == "home-app-import-123456789012"
    error_message = "Import bucket name"
  }
  assert {
    condition = (
      aws_s3_bucket_public_access_block.import.block_public_acls &&
      aws_s3_bucket_public_access_block.import.block_public_policy &&
      aws_s3_bucket_public_access_block.import.ignore_public_acls &&
      aws_s3_bucket_public_access_block.import.restrict_public_buckets
    )
    error_message = "Import bucket must block all public access"
  }
  assert {
    condition     = aws_s3_bucket_ownership_controls.import.rule[0].object_ownership == "BucketOwnerEnforced"
    error_message = "No ACLs on the import bucket"
  }
  assert {
    condition     = one(aws_s3_bucket_server_side_encryption_configuration.import.rule).apply_server_side_encryption_by_default[0].sse_algorithm == "AES256"
    error_message = "Import bucket must use SSE-S3 (AES256)"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_s3_bucket_policy.import.policy).Statement :
      st.Effect == "Deny" && st.Principal == "*" && st.Action == "s3:*" &&
      try(st.Condition.Bool["aws:SecureTransport"], null) == "false" &&
      contains(st.Resource, "arn:aws:s3:::home-app-import-123456789012/*")
    ])
    error_message = "Import bucket policy must deny anything without TLS"
  }
  assert {
    condition     = length([for st in jsondecode(aws_s3_bucket_policy.import.policy).Statement : st if st.Effect == "Allow"]) == 0
    error_message = "The import bucket policy grants nothing (access is through the Lambda roles only)"
  }
  assert {
    condition = anytrue([
      for r in aws_s3_bucket_lifecycle_configuration.import.rule :
      r.status == "Enabled" && r.filter[0].prefix == "scans/" && r.expiration[0].days == 30
    ])
    error_message = "Scan files must expire after 30 days"
  }
  assert {
    condition = anytrue([
      for r in aws_s3_bucket_lifecycle_configuration.import.rule :
      r.id == "gone-1-day" && r.status == "Enabled" && r.filter[0].prefix == "gone/" && r.expiration[0].days == 1
    ])
    error_message = "Photos of a deleted room (gone/) must expire after 1 day"
  }
  assert {
    condition = !anytrue([
      for r in aws_s3_bucket_lifecycle_configuration.import.rule :
      length(r.expiration) > 0 && (length(r.filter) == 0 || startswith(try(r.filter[0].prefix, ""), "rooms") || try(r.filter[0].prefix, "") == "")
    ]) && length([for r in aws_s3_bucket_lifecycle_configuration.import.rule : r if length(r.expiration) > 0]) == 2
    error_message = "Kept room photos (rooms/) and the place pack (place/) never expire: only scans/ (30 days) and gone/ (1 day) have an expiry rule"
  }
  assert {
    condition = alltrue([
      for r in aws_s3_bucket_cors_configuration.import.cors_rule :
      toset(r.allowed_methods) == toset(["PUT", "GET"]) && toset(r.allowed_origins) == toset(["https://d111111abcdef8.cloudfront.net"])
    ]) && length(aws_s3_bucket_cors_configuration.import.cors_rule) == 1
    error_message = "CORS: PUT (uploads) and GET (window views drawn in 3D), from the Lumen origin only"
  }

  # ---- Daily AI-read budget: the API reads it from Terraform (docs/LAYOUT-IMPORT.md "Cost guards")
  assert {
    condition     = aws_lambda_function.api.environment[0].variables.IMPORT_AI_READS_PER_DAY == "40"
    error_message = "The API gets the daily AI-read budget (default 40) from Terraform"
  }

  # ---- Worker
  assert {
    condition = (
      aws_lambda_function.import.handler == "home_api.importer.worker.handler" &&
      aws_lambda_function.import.timeout == 900 &&
      aws_lambda_function.import.memory_size == 2048 &&
      aws_lambda_function.import.runtime == "python3.13" &&
      aws_lambda_function.import.environment[0].variables.BEDROCK_PRIMARY_MODEL == "global.anthropic.claude-fable-5-2" &&
      aws_lambda_function.import.environment[0].variables.BEDROCK_ESCALATION_MODEL == "global.anthropic.claude-fable-5-2"
    )
    error_message = "Worker: python3.13, 15 minutes, its own handler, the Bedrock model ids from Terraform"
  }
  assert {
    condition = alltrue([
      for k in concat(keys(aws_lambda_function.import.environment[0].variables), keys(aws_lambda_function.api.environment[0].variables)) :
      !strcontains(upper(k), "ANTHROPIC")
      ]) && !anytrue([
      for k in keys(aws_lambda_function.import.environment[0].variables) : strcontains(k, "SECRET")
      ]) && !anytrue([
      for st in jsondecode(aws_iam_role_policy.import.policy).Statement : anytrue([for a in flatten([st.Action]) : startswith(a, "secretsmanager:")])
    ])
    error_message = "No Anthropic key or secret anywhere: the worker reaches Claude through Bedrock with its IAM role only"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_role_policy.import.policy).Statement :
      st.Effect == "Allow" && st.Action == ["bedrock:InvokeModel"] && toset(st.Resource) == toset([
        "arn:aws:bedrock:eu-north-1:123456789012:inference-profile/global.anthropic.claude-fable-5-2",
        "arn:aws:bedrock:*::foundation-model/anthropic.claude-fable-5-2",
        "arn:aws:bedrock:::foundation-model/anthropic.claude-fable-5-2",
      ])
    ])
    error_message = "Worker: InvokeModel on the inference profiles and the foundation models they route to, nothing more"
  }
  assert {
    condition = length([
      for st in concat(jsondecode(aws_iam_role_policy.import.policy).Statement, jsondecode(aws_iam_role_policy.api.policy).Statement) :
      st if anytrue([for a in flatten([st.Action]) : startswith(a, "bedrock:") && a != "bedrock:InvokeModel"]) ||
      (st.Effect == "Allow" && contains(flatten([st.Action]), "bedrock:InvokeModel") && st.Sid != "ClaudeOnBedrock")
    ]) == 0 && !strcontains(aws_iam_role_policy.api.policy, "bedrock:")
    error_message = "Only the worker may call Bedrock, and only InvokeModel (no streaming, no admin)"
  }
  assert {
    condition = !anytrue([
      for st in concat(jsondecode(aws_iam_role_policy.import.policy).Statement, jsondecode(aws_iam_role_policy.api.policy).Statement) :
      strcontains(jsonencode(st.Resource), "lumen/")
    ])
    error_message = "The Anthropic key secret is gone: no role reads lumen/* secrets"
  }
  assert {
    condition     = aws_lambda_function_event_invoke_config.import.maximum_retry_attempts == 0
    error_message = "No automatic retries of an AI job (no double cost)"
  }
  assert {
    condition     = aws_iam_role.import.name == "home-app-svc-import" && aws_iam_role.import.permissions_boundary == "arn:aws:iam::123456789012:policy/home-app-svc-boundary"
    error_message = "Worker role must be a svc role under the boundary"
  }
  assert {
    condition = alltrue([
      for st in jsondecode(aws_iam_role_policy.import.policy).Statement :
      !anytrue([for a in flatten([st.Action]) : endswith(a, "*") || contains(["s3:PutObject", "secretsmanager:PutSecretValue"], a)])
    ])
    error_message = "Worker: no wildcards, cannot write files or secrets"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_role_policy.import.policy).Statement :
      st.Action == ["s3:DeleteObject"] && st.Resource == "arn:aws:s3:::home-app-import-123456789012/scans/*/photo/*"
    ])
    error_message = "Worker may delete room photos only"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_role_policy.import.policy).Statement :
      st.Action == ["s3:GetObject"] && toset(st.Resource) == toset([
        "arn:aws:s3:::home-app-import-123456789012/scans/*",
        "arn:aws:s3:::home-app-import-123456789012/rooms/*",
      ])
    ])
    error_message = "Worker reads scan files and kept room photos"
  }
  assert {
    condition = !anytrue([
      for st in jsondecode(aws_iam_role_policy.import.policy).Statement :
      strcontains(jsonencode(st.Resource), "/rooms/") && anytrue([for a in flatten([st.Action]) : a != "s3:GetObject"])
    ]) && !strcontains(aws_iam_role_policy.import.policy, "/gone/")
    error_message = "Worker never writes or deletes kept room photos"
  }
  assert {
    condition     = !strcontains(aws_iam_role_policy.import.policy, "/windows/")
    error_message = "Worker never touches the window views"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_role_policy.api.policy).Statement :
      st.Sid == "ImportFiles" && toset(st.Action) == toset(["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]) && toset(st.Resource) == toset([
        "arn:aws:s3:::home-app-import-123456789012/scans/*",
        "arn:aws:s3:::home-app-import-123456789012/underlay/*",
        "arn:aws:s3:::home-app-import-123456789012/rooms/*",
        "arn:aws:s3:::home-app-import-123456789012/gone/*",
        "arn:aws:s3:::home-app-import-123456789012/windows/*",
      ])
    ])
    error_message = "API keeps room photos (rooms/) and window views (windows/), and moves a deleted room's or window's to gone/"
  }

  # ---- The place pack (docs/PLACE.md): where somebody lives, so one role reaches it and nothing else does
  assert {
    condition = alltrue([
      for k in ["GET /api/place", "POST /api/place/uploads", "PUT /api/place", "DELETE /api/place"] :
      try(aws_apigatewayv2_route.routes[k].authorization_type, "") == "JWT"
    ]) && length([for k, r in aws_apigatewayv2_route.routes : k if strcontains(k, "/api/place")]) == 4
    error_message = "The place pack has four routes, each behind sign-in"
  }
  assert {
    condition = [
      for st in jsondecode(aws_iam_role_policy.api.policy).Statement : st if strcontains(jsonencode(st), "place/")
      ] == [
      {
        Sid      = "PlaceFiles", Effect = "Allow", Action = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
        Resource = "arn:aws:s3:::home-app-import-123456789012/place/*"
      },
      {
        Sid       = "PlaceList", Effect = "Allow", Action = ["s3:ListBucket"],
        Resource  = "arn:aws:s3:::home-app-import-123456789012",
        Condition = { StringLike = { "s3:prefix" = ["place/*"] } }
      },
    ]
    error_message = "The API reads, writes, deletes and lists place packs, and gets nothing else for them"
  }
  assert {
    condition = alltrue([
      for policy in [aws_iam_role_policy.import.policy, aws_iam_role_policy.daylight.policy, aws_iam_role_policy.mail.policy] :
      !strcontains(policy, "place") && !strcontains(policy, "${aws_s3_bucket.import.arn}/*")
    ])
    error_message = "The worker that talks to the AI, the daylight worker and the mailer never reach a place pack"
  }

  # ---- API: starts the worker, signs uploads
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_role_policy.api.policy).Statement :
      st.Action == ["lambda:InvokeFunction"] && st.Resource == "arn:aws:lambda:eu-north-1:123456789012:function:home-app-import"
    ])
    error_message = "API may invoke the worker, nothing else"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_role_policy.api.policy).Statement :
      st.Action == ["s3:ListBucket"] && try(st.Condition.StringLike["s3:prefix"], null) == ["scans/*", "rooms/*", "gone/*", "windows/*", "underlay/*"]
    ])
    error_message = "API may list scan files, room photos, window views and underlays only"
  }
  assert {
    condition = (
      aws_lambda_function.api.environment[0].variables.IMPORT_WORKER_FUNCTION == "home-app-import" &&
      aws_lambda_function.api.environment[0].variables.IMPORT_BUCKET == "home-app-import-123456789012"
    )
    error_message = "API needs the worker and bucket names"
  }
  assert {
    condition = alltrue([
      for k, r in aws_apigatewayv2_route.routes : r.authorization_type == "JWT" if startswith(k, "GET /api/import") || strcontains(k, " /api/import")
    ]) && length([for k, r in aws_apigatewayv2_route.routes : k if strcontains(k, " /api/import")]) == 24
    error_message = "All 24 import routes (the 3 phone-code, 7 room-photo and 4 window-view routes too) need the Cognito token"
  }
  assert {
    condition = alltrue([
      for k in [
        "GET /api/import/rooms/{id}/photos", "PUT /api/import/rooms/{id}/photos", "POST /api/import/rooms/{id}/photos",
        "DELETE /api/import/rooms/{id}/photos", "PUT /api/import/rooms/{id}/photos/{slotId}",
        "DELETE /api/import/rooms/{id}/photos/{slotId}", "POST /api/import/rooms/{id}/read",
      ] : aws_apigatewayv2_route.routes[k].authorization_type == "JWT"
    ])
    error_message = "The room photo routes exist and need the Cognito token"
  }
}

run "import_reads_per_day_is_config" {
  command = plan
  variables {
    import_ai_reads_per_day = 120
  }
  assert {
    condition     = aws_lambda_function.api.environment[0].variables.IMPORT_AI_READS_PER_DAY == "120"
    error_message = "import_ai_reads_per_day must reach the API Lambda"
  }

  # ---- People (docs/PEOPLE.md)
  assert {
    condition = alltrue([
      for k in ["GET /api/users", "POST /api/users", "PUT /api/users/{id}", "DELETE /api/users/{id}", "POST /api/users/{id}/invite", "PUT /api/users/{id}/active"] :
      aws_apigatewayv2_route.routes[k].authorization_type == "JWT"
    ])
    error_message = "Every People route needs the Cognito token"
  }
  assert {
    condition = anytrue([
      for st in jsondecode(aws_iam_role_policy.api.policy).Statement :
      st.Sid == "ManagePeople" && st.Resource == "arn:aws:cognito-idp:eu-north-1:123456789012:userpool/eu-north-1_EXAMPLE" && toset(st.Action) == toset([
        "cognito-idp:AdminCreateUser", "cognito-idp:AdminUpdateUserAttributes", "cognito-idp:AdminDeleteUser",
        "cognito-idp:AdminDisableUser", "cognito-idp:AdminEnableUser", "cognito-idp:AdminUserGlobalSignOut",
        "cognito-idp:AdminListGroupsForUser", "cognito-idp:ListUsers", "cognito-idp:ListUsersInGroup",
      ])
    ])
    error_message = "The API manages people in this pool only: no groups, passwords or pool settings"
  }
  assert {
    condition = (
      !strcontains(aws_iam_role_policy.daylight.policy, "cognito-idp:") &&
      !strcontains(aws_iam_role_policy.import.policy, "cognito-idp:")
    )
    error_message = "Only the API role touches users"
  }
  assert {
    condition = (
      aws_cognito_user_pool.main.lambda_config[0].custom_message == aws_lambda_function.mail.arn &&
      aws_lambda_function.mail.handler == "home_api.mail.handler" &&
      aws_lambda_function.mail.timeout == 5 &&
      aws_lambda_function.mail.environment[0].variables.APP_ORIGIN == "https://d111111abcdef8.cloudfront.net"
    )
    error_message = "Cognito's emails are written by the mail function, which links to the app"
  }
  assert {
    condition = (
      aws_lambda_permission.mail.principal == "cognito-idp.amazonaws.com" &&
      aws_lambda_permission.mail.source_arn == "arn:aws:cognito-idp:eu-north-1:123456789012:userpool/eu-north-1_EXAMPLE"
    )
    error_message = "Only Lumen's pool may call the mail function"
  }
  assert {
    condition     = !strcontains(aws_iam_role_policy.mail.policy, "dynamodb") && !strcontains(aws_iam_role_policy.mail.policy, "secretsmanager")
    error_message = "The mail function can only write its log"
  }
}

run "import_reads_per_day_must_be_sensible" {
  command = plan
  variables {
    import_ai_reads_per_day = 0
  }
  expect_failures = [var.import_ai_reads_per_day]
}

run "import_reads_per_day_must_be_whole" {
  command = plan
  variables {
    import_ai_reads_per_day = 2.5
  }
  expect_failures = [var.import_ai_reads_per_day]
}
