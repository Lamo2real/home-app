# One-time setup, run by the owner with admin credentials (scripts/bootstrap-aws.sh).
# Local state on purpose: this creates the bucket that holds the main stack's state.
# Keep infra/bootstrap/terraform.tfstate safe (it holds no secrets) or re-import if lost.

terraform {
  required_version = ">= 1.10.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = {
      app       = "home-app"
      managedBy = "terraform-bootstrap"
    }
  }
}

variable "region" {
  type    = string
  default = "eu-north-1"
}

variable "name" {
  description = "Must match `name` in infra/. Permissions below are scoped to it."
  type        = string
  default     = "home-app"
}

variable "github_repo" {
  description = "owner/repo allowed to assume the deploy role."
  type        = string
  default     = "Lamo2real/home-app"
}

variable "github_sub_prefix" {
  description = "Subject prefix GitHub puts in this repo's OIDC tokens (repos/{repo}/actions/oidc/customization/sub, sub_claim_prefix). Empty means the classic repo:owner/name."
  type        = string
  default     = ""
}

variable "existing_oidc_provider_arn" {
  description = "ARN of an existing token.actions.githubusercontent.com provider in this account (only one is allowed per account). Empty creates one."
  type        = string
  default     = ""
}

data "aws_caller_identity" "current" {}

locals {
  account    = data.aws_caller_identity.current.account_id
  state_key  = "${var.name}/terraform.tfstate"
  sub_prefix = var.github_sub_prefix != "" ? var.github_sub_prefix : "repo:${var.github_repo}"
  oidc_arn   = var.existing_oidc_provider_arn != "" ? var.existing_oidc_provider_arn : aws_iam_openid_connect_provider.github[0].arn
  region_arn = "${var.region}:${local.account}"
}

# ---- Terraform state bucket (S3 native locking: use_lockfile = true) ----------------------------------
resource "aws_s3_bucket" "state" {
  bucket = "${var.name}-tfstate-${local.account}"
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    id     = "expire-old-state-versions"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = 90
    }
  }
}

resource "aws_s3_bucket_policy" "state" {
  bucket     = aws_s3_bucket.state.id
  depends_on = [aws_s3_bucket_public_access_block.state]
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "TlsOnly"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

# ---- GitHub OIDC -------------------------------------------------------------------------------------
resource "aws_iam_openid_connect_provider" "github" {
  count          = var.existing_oidc_provider_arn == "" ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
  # thumbprint_list omitted: AWS validates GitHub's certificate against its own trusted CAs.
}

resource "aws_iam_role" "deploy" {
  name                 = "${var.name}-github-deploy"
  max_session_duration = 3600
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = local.oidc_arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          # Only jobs in the "production" environment, which bootstrap-aws.sh restricts to main.
          "token.actions.githubusercontent.com:sub" = "${local.sub_prefix}:environment:production"
        }
      }
    }]
  })
}

# Least privilege for infra/ (names prefixed "${var.name}") plus the state bucket. Notably absent:
# reading or writing secret VALUES, DynamoDB items, Cognito users, and any IAM role outside
# "${var.name}-svc-*" (so the role cannot edit itself), and every svc role is capped by svc_boundary.
# Ceiling for every "${var.name}-svc-*" role: what the API Lambda needs and nothing else.
# Created here (admin), never editable by the deploy role.
resource "aws_iam_policy" "svc_boundary" {
  name = "${var.name}-svc-boundary"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${local.region_arn}:log-group:/aws/lambda/${var.name}-*:*"
      },
      {
        Sid      = "Table"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${local.region_arn}:table/${var.name}"
      },
      {
        Sid      = "HueSecrets"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue", "secretsmanager:PutSecretValue"]
        Resource = "arn:aws:secretsmanager:${local.region_arn}:secret:${var.name}/*"
      },
      {
        Sid      = "EmailLookup"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminGetUser"]
        Resource = "arn:aws:cognito-idp:${local.region_arn}:userpool/*"
      },
      {
        # Layout import (docs/LAYOUT-IMPORT.md): the Lambdas read the owner's Anthropic key, never write it.
        Sid      = "AnthropicKeyRead"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = "arn:aws:secretsmanager:${local.region_arn}:secret:lumen/anthropic-api-key-*"
      },
      {
        Sid      = "ImportFiles"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "arn:aws:s3:::${var.name}-import-${local.account}/*"
      },
      {
        Sid      = "ImportList"
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = "arn:aws:s3:::${var.name}-import-${local.account}"
      },
      {
        Sid      = "StartImportWorker"
        Effect   = "Allow"
        Action   = ["lambda:InvokeFunction"]
        Resource = "arn:aws:lambda:${local.region_arn}:function:${var.name}-import"
      },
    ]
  })
}

resource "aws_iam_role_policy" "deploy" {
  name = "deploy-home-app"
  role = aws_iam_role.deploy.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "StateBucketList"
        Effect   = "Allow"
        Action   = ["s3:ListBucket", "s3:GetBucketLocation"]
        Resource = aws_s3_bucket.state.arn
      },
      {
        Sid      = "StateObjects"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = ["${aws_s3_bucket.state.arn}/${local.state_key}", "${aws_s3_bucket.state.arn}/${local.state_key}.tflock"]
      },
      {
        Sid      = "Identity"
        Effect   = "Allow"
        Action   = ["sts:GetCallerIdentity"]
        Resource = "*"
      },
      {
        Sid      = "SiteBucket"
        Effect   = "Allow"
        Action   = ["s3:*"]
        Resource = ["arn:aws:s3:::${var.name}-site-${local.account}", "arn:aws:s3:::${var.name}-site-${local.account}/*"]
      },
      {
        # Bucket configuration only: object ARNs are not listed, so the deploy role cannot read the owner's
        # floor plans or photos.
        Sid      = "ImportBucket"
        Effect   = "Allow"
        Action   = ["s3:*"]
        Resource = "arn:aws:s3:::${var.name}-import-${local.account}"
      },
      {
        Sid    = "CloudFront"
        Effect = "Allow"
        # CloudFront policies, OACs and functions have no name-based resource ARNs worth scoping on.
        Action = [
          "cloudfront:CreateDistribution", "cloudfront:UpdateDistribution", "cloudfront:GetDistribution",
          "cloudfront:GetDistributionConfig", "cloudfront:DeleteDistribution", "cloudfront:TagResource",
          "cloudfront:UntagResource", "cloudfront:ListTagsForResource", "cloudfront:CreateInvalidation",
          "cloudfront:GetInvalidation", "cloudfront:CreateOriginAccessControl", "cloudfront:GetOriginAccessControl",
          "cloudfront:UpdateOriginAccessControl", "cloudfront:DeleteOriginAccessControl",
          "cloudfront:ListOriginAccessControls", "cloudfront:CreateFunction", "cloudfront:UpdateFunction",
          "cloudfront:PublishFunction", "cloudfront:DescribeFunction", "cloudfront:GetFunction",
          "cloudfront:DeleteFunction", "cloudfront:CreateCachePolicy", "cloudfront:GetCachePolicy",
          "cloudfront:UpdateCachePolicy", "cloudfront:DeleteCachePolicy",
          "cloudfront:CreateResponseHeadersPolicy", "cloudfront:GetResponseHeadersPolicy",
          "cloudfront:UpdateResponseHeadersPolicy", "cloudfront:DeleteResponseHeadersPolicy",
        ]
        Resource = "*"
      },
      {
        Sid    = "Table"
        Effect = "Allow"
        Action = [
          "dynamodb:CreateTable", "dynamodb:DescribeTable", "dynamodb:UpdateTable", "dynamodb:TagResource",
          "dynamodb:UntagResource", "dynamodb:ListTagsOfResource", "dynamodb:DescribeTimeToLive",
          "dynamodb:UpdateTimeToLive", "dynamodb:DescribeContinuousBackups", "dynamodb:UpdateContinuousBackups",
        ]
        Resource = "arn:aws:dynamodb:${local.region_arn}:table/${var.name}"
      },
      {
        Sid    = "SecretsMetadataOnly"
        Effect = "Allow"
        Action = [
          "secretsmanager:CreateSecret", "secretsmanager:DescribeSecret", "secretsmanager:UpdateSecret",
          "secretsmanager:DeleteSecret", "secretsmanager:TagResource", "secretsmanager:UntagResource",
          "secretsmanager:GetResourcePolicy",
        ]
        Resource = ["arn:aws:secretsmanager:${local.region_arn}:secret:${var.name}/*", "arn:aws:secretsmanager:${local.region_arn}:secret:lumen/anthropic-api-key-*"]
      },
      {
        Sid    = "Cognito"
        Effect = "Allow"
        Action = [
          "cognito-idp:DescribeUserPool", "cognito-idp:ListUserPoolClients", "cognito-idp:UpdateUserPool",
          "cognito-idp:DeleteUserPool", "cognito-idp:GetUserPoolMfaConfig", "cognito-idp:SetUserPoolMfaConfig",
          "cognito-idp:CreateUserPoolClient", "cognito-idp:DescribeUserPoolClient",
          "cognito-idp:UpdateUserPoolClient", "cognito-idp:DeleteUserPoolClient",
          "cognito-idp:CreateUserPoolDomain", "cognito-idp:DescribeUserPoolDomain",
          "cognito-idp:UpdateUserPoolDomain", "cognito-idp:DeleteUserPoolDomain",
          "cognito-idp:CreateManagedLoginBranding", "cognito-idp:DescribeManagedLoginBranding",
          "cognito-idp:DescribeManagedLoginBrandingByClient", "cognito-idp:UpdateManagedLoginBranding",
          "cognito-idp:DeleteManagedLoginBranding", "cognito-idp:TagResource", "cognito-idp:UntagResource",
          "cognito-idp:ListTagsForResource",
        ]
        Resource = "arn:aws:cognito-idp:${local.region_arn}:userpool/*"
      },
      {
        Sid    = "CognitoCreatePool"
        Effect = "Allow"
        # CreateUserPool has no resource type: IAM checks it against "*". Only tagged home-app pools.
        Action    = ["cognito-idp:CreateUserPool"]
        Resource  = "*"
        Condition = { StringEquals = { "aws:RequestTag/app" = var.name } }
      },
      {
        Sid    = "CognitoDomainLookup"
        Effect = "Allow"
        # DescribeUserPoolDomain is checked against "*" for domain lookups by prefix.
        Action   = ["cognito-idp:DescribeUserPoolDomain"]
        Resource = "*"
      },
      {
        Sid      = "HttpApi"
        Effect   = "Allow"
        Action   = ["apigateway:GET", "apigateway:POST", "apigateway:PUT", "apigateway:PATCH", "apigateway:DELETE", "apigateway:TagResource", "apigateway:UntagResource"]
        Resource = ["arn:aws:apigateway:${var.region}::/apis", "arn:aws:apigateway:${var.region}::/apis/*", "arn:aws:apigateway:${var.region}::/tags/*"]
      },
      {
        Sid    = "Lambda"
        Effect = "Allow"
        Action = [
          "lambda:CreateFunction", "lambda:GetFunction", "lambda:GetFunctionConfiguration",
          "lambda:UpdateFunctionCode", "lambda:UpdateFunctionConfiguration", "lambda:DeleteFunction",
          "lambda:AddPermission", "lambda:RemovePermission", "lambda:GetPolicy", "lambda:ListVersionsByFunction",
          "lambda:GetFunctionCodeSigningConfig", "lambda:GetRuntimeManagementConfig", "lambda:TagResource",
          "lambda:UntagResource", "lambda:ListTags", "lambda:PutFunctionEventInvokeConfig",
          "lambda:GetFunctionEventInvokeConfig", "lambda:UpdateFunctionEventInvokeConfig",
          "lambda:DeleteFunctionEventInvokeConfig",
        ]
        Resource = "arn:aws:lambda:${local.region_arn}:function:${var.name}-*"
      },
      {
        Sid    = "LogGroups"
        Effect = "Allow"
        Action = [
          "logs:CreateLogGroup", "logs:DeleteLogGroup", "logs:PutRetentionPolicy", "logs:DeleteRetentionPolicy",
          "logs:TagResource", "logs:UntagResource", "logs:ListTagsForResource", "logs:TagLogGroup",
          "logs:ListTagsLogGroup",
        ]
        Resource = ["arn:aws:logs:${local.region_arn}:log-group:/aws/lambda/${var.name}-*", "arn:aws:logs:${local.region_arn}:log-group:/aws/lambda/${var.name}-*:*"]
      },
      {
        Sid      = "LogGroupsDescribe"
        Effect   = "Allow"
        Action   = ["logs:DescribeLogGroups"]
        Resource = "*"
      },
      {
        Sid    = "ServiceRolesRead"
        Effect = "Allow"
        Action = [
          "iam:GetRole", "iam:DeleteRole", "iam:UpdateRole", "iam:TagRole", "iam:UntagRole", "iam:ListRoleTags",
          "iam:GetRolePolicy", "iam:ListRolePolicies", "iam:ListAttachedRolePolicies",
          "iam:ListInstanceProfilesForRole",
        ]
        Resource = "arn:aws:iam::${local.account}:role/${var.name}-svc-*"
      },
      {
        # Creating or changing a service role's permissions is only allowed while the role carries the
        # boundary below, so no role the deploy role makes can ever exceed what the Lambda needs.
        Sid      = "ServiceRolesWriteWithinBoundary"
        Effect   = "Allow"
        Action   = ["iam:CreateRole", "iam:PutRolePolicy", "iam:DeleteRolePolicy"]
        Resource = "arn:aws:iam::${local.account}:role/${var.name}-svc-*"
        Condition = {
          StringEquals = { "iam:PermissionsBoundary" = aws_iam_policy.svc_boundary.arn }
        }
      },
      {
        # Safe without a condition: whoever a svc role trusts, it can never exceed svc_boundary.
        Sid      = "ServiceRolesTrust"
        Effect   = "Allow"
        Action   = ["iam:UpdateAssumeRolePolicy"]
        Resource = "arn:aws:iam::${local.account}:role/${var.name}-svc-*"
      },
      {
        Sid       = "PassServiceRoleToLambda"
        Effect    = "Allow"
        Action    = "iam:PassRole"
        Resource  = "arn:aws:iam::${local.account}:role/${var.name}-svc-*"
        Condition = { StringEquals = { "iam:PassedToService" = "lambda.amazonaws.com" } }
      },
    ]
  })
}

output "deploy_role_arn" {
  value = aws_iam_role.deploy.arn
}

output "state_bucket" {
  value = aws_s3_bucket.state.bucket
}

output "svc_boundary_arn" {
  value = aws_iam_policy.svc_boundary.arn
}

output "oidc_provider_arn" {
  value = local.oidc_arn
}
