# ---- Layout import (docs/LAYOUT-IMPORT.md) -------------------------------------------------------------
# A private bucket for floor plans and room photos, and a worker Lambda that asks Claude to read them. Claude
# runs on Amazon Bedrock and is called with the worker's own IAM role: no API key, no secret, nothing outside AWS.

locals {
  import_bucket   = "${var.name}-import-${local.account_id}"
  import_endpoint = "https://${local.import_bucket}.s3.${var.region}.amazonaws.com"
  import_worker   = "${var.name}-import"

  # Bedrock: each model id is a cross-region inference profile in this region: "eu.anthropic.claude-..." (stays
  # in EU regions) or "global.anthropic.claude-..." (owner decision 2026-12-13: Claude Fable 5.2 is offered only
  # as a global profile, so requests may be processed outside the EU). A call through a profile needs
  # InvokeModel on the profile AND on the foundation model in every region it may route to: "eu-*" for an EU
  # profile; any region plus the region-less ARN for a global one (foundation-model ARNs have no account id).
  bedrock_models = toset([var.bedrock_primary_model, var.bedrock_escalation_model])
  bedrock_invoke_arns = flatten([for m in local.bedrock_models : concat(
    ["arn:aws:bedrock:${var.region}:${local.account_id}:inference-profile/${m}"],
    startswith(m, "global.") ? [
      "arn:aws:bedrock:*::foundation-model/${trimprefix(m, "global.")}",
      "arn:aws:bedrock:::foundation-model/${trimprefix(m, "global.")}",
    ] : ["arn:aws:bedrock:eu-*::foundation-model/${trimprefix(m, "eu.")}"],
  )])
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

# Scan files go after 30 days at the latest (a read through the old scan route deletes its photos at once).
# Kept room photos live under rooms/ and never expire: they stay until the owner deletes them or their room
# (docs/ROOM-PHOTOS.md), and so do window views under windows/ (docs/WINDOW-VIEWS.md). Photos of a room or a
# window taken out of the layout wait under gone/ for a day (Undo brings them back), then this rule deletes them.
# The kept plan underlay lives under underlay/ and stays until the owner deletes it in Settings.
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
    id     = "gone-1-day"
    status = "Enabled"
    filter {
      prefix = "gone/"
    }
    expiration {
      days = 1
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

# The browser uploads straight to S3 with presigned PUT URLs, from the Lumen origin only. It also reads the
# window views with presigned GET URLs: the 3D view draws them as textures, and WebGL needs CORS for that
# (docs/WINDOW-VIEWS.md "Storage").
resource "aws_s3_bucket_cors_configuration" "import" {
  bucket = aws_s3_bucket.import.id

  cors_rule {
    allowed_methods = ["PUT", "GET"]
    allowed_origins = [local.app_origin]
    allowed_headers = ["content-type"]
    expose_headers  = ["ETag"]
    max_age_seconds = 600
  }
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
        # Claude on Bedrock (non-streaming InvokeModel only), the two configured models and nothing else.
        Sid      = "ClaudeOnBedrock"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = local.bedrock_invoke_arns
      },
      {
        # Scan files and kept room photos (room reads). The worker never writes or deletes kept photos.
        Sid      = "ReadScanFiles"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = ["${aws_s3_bucket.import.arn}/scans/*", "${aws_s3_bucket.import.arn}/rooms/*"]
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
  memory_size      = 1536 # more CPU too: up to 60 photos are made smaller before a read (importer/images.py)
  timeout          = 600  # high-effort reads of up to 60 photos; the API marks a job stale after 660 s

  environment {
    variables = {
      TABLE_NAME               = aws_dynamodb_table.main.name
      IMPORT_BUCKET            = aws_s3_bucket.import.bucket
      BEDROCK_PRIMARY_MODEL    = var.bedrock_primary_model
      BEDROCK_ESCALATION_MODEL = var.bedrock_escalation_model
      APP_VERSION              = var.app_version
      POWERTOOLS_SERVICE_NAME  = "home-import"
      POWERTOOLS_LOG_LEVEL     = "INFO"
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.import.name
  }

  depends_on = [aws_iam_role_policy.import]
}

# No automatic retries: a failed job is marked failed and the owner starts it again (no double AI cost). The
# event age is how long an invoke may wait in Lambda's own queue before it starts, not a run limit.
resource "aws_lambda_function_event_invoke_config" "import" {
  function_name                = aws_lambda_function.import.function_name
  maximum_retry_attempts       = 0
  maximum_event_age_in_seconds = 600
}

# The old Anthropic key slot (lumen/anthropic-api-key) is no longer used: the AI runs on Amazon Bedrock.
# The deploy role is no longer allowed to touch lumen/* secrets, so Terraform forgets the slot instead of
# deleting it. It never held a key. An admin can delete it once:
#   aws secretsmanager delete-secret --secret-id lumen/anthropic-api-key --region eu-north-1
removed {
  from = aws_secretsmanager_secret.anthropic
  lifecycle {
    destroy = false
  }
}
