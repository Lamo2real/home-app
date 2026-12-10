# ---- Layout import (docs/LAYOUT-IMPORT.md) -------------------------------------------------------------
# A private bucket for floor plans and room photos, a worker Lambda that asks Claude to read them, and the
# Anthropic API key secret (created WITHOUT a value: the owner sets it with scripts/set-anthropic-key.sh).

locals {
  import_bucket   = "${var.name}-import-${local.account_id}"
  import_endpoint = "https://${local.import_bucket}.s3.${var.region}.amazonaws.com"
  import_worker   = "${var.name}-import"
}

# ---- Bucket ------------------------------------------------------------------------------------------
resource "aws_s3_bucket" "import" {
  bucket = local.import_bucket
}

resource "aws_s3_bucket_public_access_block" "import" {
  bucket                  = aws_s3_bucket.import.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "import" {
  bucket = aws_s3_bucket.import.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "import" {
  bucket = aws_s3_bucket.import.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_policy" "import" {
  bucket     = aws_s3_bucket.import.id
  depends_on = [aws_s3_bucket_public_access_block.import]
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "TlsOnly"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.import.arn, "${aws_s3_bucket.import.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

# Scan files go after 30 days at the latest (a finished room read deletes its photos at once). The kept
# plan underlay lives under underlay/ and stays until the owner deletes it in Settings.
resource "aws_s3_bucket_lifecycle_configuration" "import" {
  bucket = aws_s3_bucket.import.id

  rule {
    id     = "scans-30-days"
    status = "Enabled"
    filter {
      prefix = "scans/"
    }
    expiration {
      days = 30
    }
  }

  rule {
    id     = "abort-incomplete-uploads"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

# The browser uploads straight to S3 with presigned PUT URLs, from the Lumen origin only.
resource "aws_s3_bucket_cors_configuration" "import" {
  bucket = aws_s3_bucket.import.id

  cors_rule {
    allowed_methods = ["PUT"]
    allowed_origins = [local.app_origin]
    allowed_headers = ["content-type"]
    expose_headers  = ["ETag"]
    max_age_seconds = 600
  }
}

# ---- Anthropic API key ---------------------------------------------------------------------------------
# No aws_secretsmanager_secret_version on purpose (see data.tf): the key never reaches Terraform state.
resource "aws_secretsmanager_secret" "anthropic" {
  name                    = "lumen/anthropic-api-key"
  description             = "Anthropic API key for the layout import: {apiKey}. Set by the owner (scripts/set-anthropic-key.sh)."
  recovery_window_in_days = 7
}

# ---- Worker Lambda -------------------------------------------------------------------------------------
resource "aws_iam_role" "import" {
  name                 = "${var.name}-svc-import"
  permissions_boundary = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:policy/${var.name}-svc-boundary"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "import" {
  name = "least-privilege"
  role = aws_iam_role.import.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.import.arn}:*"
      },
      {
        Sid      = "Jobs"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        Sid      = "ReadAnthropicKey"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = aws_secretsmanager_secret.anthropic.arn
      },
      {
        Sid      = "ReadScanFiles"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.import.arn}/scans/*"
      },
      {
        Sid      = "DeleteRoomPhotos"
        Effect   = "Allow"
        Action   = ["s3:DeleteObject"]
        Resource = "${aws_s3_bucket.import.arn}/scans/*/photo/*"
      },
    ]
  })
}

resource "aws_cloudwatch_log_group" "import" {
  name              = "/aws/lambda/${local.import_worker}"
  retention_in_days = 30
}

resource "aws_lambda_function" "import" {
  function_name    = local.import_worker
  role             = aws_iam_role.import.arn
  runtime          = "python3.13"
  architectures    = ["arm64"]
  handler          = "home_api.importer.worker.handler"
  filename         = var.lambda_zip
  source_code_hash = fileexists(var.lambda_zip) ? filebase64sha256(var.lambda_zip) : null
  memory_size      = 1024
  timeout          = 300

  environment {
    variables = {
      TABLE_NAME              = aws_dynamodb_table.main.name
      IMPORT_BUCKET           = aws_s3_bucket.import.bucket
      ANTHROPIC_SECRET_ID     = aws_secretsmanager_secret.anthropic.name
      APP_VERSION             = var.app_version
      POWERTOOLS_SERVICE_NAME = "home-import"
      POWERTOOLS_LOG_LEVEL    = "INFO"
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.import.name
  }

  depends_on = [aws_iam_role_policy.import]
}

# No automatic retries: a failed job is marked failed and the owner starts it again (no double AI cost).
resource "aws_lambda_function_event_invoke_config" "import" {
  function_name                = aws_lambda_function.import.function_name
  maximum_retry_attempts       = 0
  maximum_event_age_in_seconds = 600
}
