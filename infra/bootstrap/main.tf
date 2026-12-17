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
      app       = var.name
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

# ---- What the deploy role and the service roles may touch --------------------------------------------
# Owner decision 2026-12-10: allow by NAME PREFIX per service family, so a new Lumen feature that adds a
# "${var.name}-*" bucket, function, table, queue... deploys from CI without re-running this bootstrap.
# Naming conventions the main stack must follow (docs/DEPLOY.md "What the deploy role may manage"):
#   buckets "${var.name}-<purpose>-<account id>", everything else "${var.name}-*", secrets "${var.name}/*" or
#   "${var.name}-*". Claude comes through Amazon Bedrock with the worker's role (owner decision 2026-12-11):
#   service roles may invoke Anthropic Claude models (EU or, since 2026-12-13, global profiles), and nothing else in Bedrock.
# The hard rules are explicit Deny statements, so no later Allow (or resource policy) can undo them:
#   no self-modification, no unbounded roles, no secret values, no table items, no object data outside the
#   site bucket, no IAM users/groups/identity providers, the state bucket only as Terraform state, no invoking
#   functions or opening them/buckets to others, no distribution/user pool/HTTP API not tagged app=${var.name}.
locals {
  buckets     = "arn:aws:s3:::${var.name}-*-${local.account}"
  site_bucket = "arn:aws:s3:::${var.name}-site-${local.account}"
  secret_arn  = "arn:aws:secretsmanager:${local.region_arn}:secret"
  app_secrets = ["${local.secret_arn}:${var.name}/*", "${local.secret_arn}:${var.name}-*"]
  # Claude on Bedrock: the EU and global cross-region inference profiles in this region, and the foundation
  # models they route to (a call through a profile is authorized on both). Owner decision 2026-12-13: global
  # profiles are allowed (Claude Fable 5.2 has no EU profile), so requests may be processed outside the EU;
  # a global profile routes to any region and is also authorized on the region-less foundation-model ARN.
  claude_on_bedrock = [
    "arn:aws:bedrock:*::foundation-model/anthropic.claude-*",
    "arn:aws:bedrock:::foundation-model/anthropic.claude-*",
    "arn:aws:bedrock:${local.region_arn}:inference-profile/eu.anthropic.claude-*",
    "arn:aws:bedrock:${local.region_arn}:inference-profile/global.anthropic.claude-*",
  ]
  tables = [
    "arn:aws:dynamodb:${local.region_arn}:table/${var.name}",   # the main single table
    "arn:aws:dynamodb:${local.region_arn}:table/${var.name}/*", # its indexes, streams, backups
    "arn:aws:dynamodb:${local.region_arn}:table/${var.name}-*",
  ]
  functions = "arn:aws:lambda:${local.region_arn}:function:${var.name}-*" # "*" also matches ":alias"
  # IAM ARN wildcards cross "/" and ":", so each pattern also covers ":*" log streams.
  log_groups = [for g in ["/aws/lambda/${var.name}-*", "/aws/vendedlogs/${var.name}-*", "/${var.name}/*", "${var.name}-*"] :
  "arn:aws:logs:${local.region_arn}:log-group:${g}"]
  queues = "arn:aws:sqs:${local.region_arn}:${var.name}-*"
  topics = "arn:aws:sns:${local.region_arn}:${var.name}-*"
  events = ["arn:aws:events:${local.region_arn}:rule/${var.name}-*", "arn:aws:events:${local.region_arn}:event-bus/${var.name}-*"]
  roles  = "arn:aws:iam::${local.account}:role/${var.name}-*"
  # Roles the bootstrap (admin) owns. The deploy role can never touch them, whatever their name.
  admin_roles    = "arn:aws:iam::${local.account}:role/${var.name}-github-*"
  admin_policies = "arn:aws:iam::${local.account}:policy/${var.name}-github-*"
  policies       = "arn:aws:iam::${local.account}:policy/${var.name}-*"
  boundary_arn   = "arn:aws:iam::${local.account}:policy/${var.name}-svc-boundary"
  state_objs     = ["${aws_s3_bucket.state.arn}/${local.state_key}", "${aws_s3_bucket.state.arn}/${local.state_key}.tflock"]
  # The tag every main-stack resource carries (infra/versions.tf default_tags).
  app_tag = { "aws:ResourceTag/app" = var.name }
  # Code running in one of Lumen's own functions (Lambda puts the function ARN in its credentials).
  from_app_function = { ArnNotLike = { "lambda:SourceFunctionArn" = local.functions } }
}

# Ceiling for every role the deploy role creates: Lumen's runtime services on Lumen's own resources, and
# nothing outside. A role's own policy can only narrow this. Created here (admin), never editable by CI.
resource "aws_iam_policy" "svc_boundary" {
  name = "${var.name}-svc-boundary"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = local.log_groups
      },
      {
        Sid    = "Tables"
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:Query", "dynamodb:Scan", "dynamodb:PutItem",
          "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:BatchWriteItem", "dynamodb:ConditionCheckItem",
          "dynamodb:DescribeTable", "dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator",
          "dynamodb:ListStreams",
        ]
        Resource = local.tables
      },
      {
        # Secrets the Lambdas own (Hue client and tokens): read and write.
        Sid      = "AppSecrets"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue", "secretsmanager:PutSecretValue", "secretsmanager:DescribeSecret"]
        Resource = local.app_secrets
      },
      {
        # The layout import's AI (docs/LAYOUT-IMPORT.md): Anthropic Claude models only (EU or global
        # inference profiles), non-streaming invoke only. No other Bedrock action (no admin, no model access, no other providers).
        Sid      = "ClaudeOnBedrock"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = local.claude_on_bedrock
      },
      {
        # One user by name (the API's e-mail lookup), and only in Lumen's own pools: no listing.
        Sid       = "UserLookup"
        Effect    = "Allow"
        Action    = ["cognito-idp:AdminGetUser"]
        Resource  = "arn:aws:cognito-idp:${local.region_arn}:userpool/*"
        Condition = { StringEquals = local.app_tag }
      },
      {
        # Settings → People (docs/PEOPLE.md): the owner adds and looks after people, in Lumen's own pools.
        Sid    = "PeopleAdmin"
        Effect = "Allow"
        Action = [
          "cognito-idp:AdminCreateUser", "cognito-idp:AdminUpdateUserAttributes", "cognito-idp:AdminDeleteUser",
          "cognito-idp:AdminDisableUser", "cognito-idp:AdminEnableUser", "cognito-idp:AdminUserGlobalSignOut",
          "cognito-idp:AdminListGroupsForUser", "cognito-idp:ListUsers", "cognito-idp:ListUsersInGroup",
        ]
        Resource  = "arn:aws:cognito-idp:${local.region_arn}:userpool/*"
        Condition = { StringEquals = local.app_tag }
      },
      {
        Sid      = "Objects"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload"]
        Resource = "${local.buckets}/*"
      },
      {
        Sid      = "BucketList"
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = local.buckets
      },
      {
        Sid      = "Invoke"
        Effect   = "Allow"
        Action   = ["lambda:InvokeFunction"]
        Resource = local.functions
      },
      {
        Sid    = "Queues"
        Effect = "Allow"
        Action = [
          "sqs:SendMessage", "sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility",
          "sqs:GetQueueAttributes", "sqs:GetQueueUrl",
        ]
        Resource = local.queues
      },
      {
        Sid      = "Topics"
        Effect   = "Allow"
        Action   = ["sns:Publish"]
        Resource = local.topics
      },
      {
        Sid      = "Events"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = "arn:aws:events:${local.region_arn}:event-bus/${var.name}-*"
      },
      {
        # A home-app-* role's trust policy cannot be constrained by IAM, so the data itself is: secrets, items,
        # users and invokes only from code running in a home-app-* function, never from a session someone
        # got by assuming the role directly (another account included).
        Sid    = "DataOnlyFromAppFunctions"
        Effect = "Deny"
        Action = [
          "secretsmanager:GetSecretValue", "secretsmanager:PutSecretValue", "dynamodb:GetItem",
          "dynamodb:BatchGetItem", "dynamodb:Query", "dynamodb:Scan", "dynamodb:PutItem", "dynamodb:UpdateItem",
          "dynamodb:DeleteItem", "dynamodb:BatchWriteItem", "dynamodb:ConditionCheckItem",
          "cognito-idp:Admin*", "cognito-idp:ListUsers*", "lambda:InvokeFunction",
        ]
        Resource  = "*"
        Condition = local.from_app_function
      },
      {
        # Same for objects, except presigned URLs (s3:authType REST-QUERY-STRING): the browser uploads and
        # views import photos with URLs the API signs.
        Sid       = "ObjectsOnlyFromAppFunctions"
        Effect    = "Deny"
        Action    = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource  = "*"
        Condition = merge(local.from_app_function, { StringNotEquals = { "s3:authType" = "REST-QUERY-STRING" } })
      },
      {
        # The state bucket matches the bucket pattern; no service role may ever read or write it.
        Sid      = "NeverTheStateBucket"
        Effect   = "Deny"
        Action   = "s3:*"
        Resource = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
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
      # ---- Terraform state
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
        Resource = local.state_objs
      },
      {
        # Read-only calls IAM checks against "*" (no resource type).
        Sid    = "AccountWideRead"
        Effect = "Allow"
        Action = [
          "sts:GetCallerIdentity", "logs:DescribeLogGroups", "cognito-idp:DescribeUserPoolDomain",
          "lambda:GetAccountSettings", "lambda:ListFunctions", "lambda:ListEventSourceMappings",
          "dynamodb:ListTables", "dynamodb:DescribeLimits", "dynamodb:DescribeEndpoints",
          "secretsmanager:ListSecrets", "sqs:ListQueues", "sns:ListTopics", "events:ListRules",
          "events:ListEventBuses", "cloudfront:ListDistributions", "cloudfront:ListCachePolicies",
          "cloudfront:ListFunctions", "cloudfront:ListOriginAccessControls", "cloudfront:ListOriginRequestPolicies",
          "cloudfront:ListResponseHeadersPolicies", "iam:ListPolicies",
        ]
        Resource = "*"
      },
      # ---- S3: bucket configuration for "${var.name}-*-<account>"; object data only in the site bucket
      {
        Sid      = "Buckets"
        Effect   = "Allow"
        Action   = ["s3:*"]
        Resource = local.buckets
      },
      {
        Sid      = "SiteObjects"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"]
        Resource = "${local.site_bucket}/*"
      },
      # ---- DynamoDB: tables, never items
      {
        Sid    = "Tables"
        Effect = "Allow"
        Action = [
          "dynamodb:CreateTable", "dynamodb:UpdateTable", "dynamodb:DeleteTable", "dynamodb:Describe*",
          "dynamodb:List*", "dynamodb:TagResource", "dynamodb:UntagResource", "dynamodb:UpdateTimeToLive",
          "dynamodb:UpdateContinuousBackups", "dynamodb:UpdateContributorInsights",
          "dynamodb:EnableKinesisStreamingDestination", "dynamodb:DisableKinesisStreamingDestination",
          "dynamodb:UpdateKinesisStreamingDestination", "dynamodb:GetResourcePolicy",
          "dynamodb:DeleteResourcePolicy",
        ]
        Resource = local.tables
      },
      # ---- Secrets Manager: the secret's metadata, never its value
      {
        Sid    = "SecretsMetadataOnly"
        Effect = "Allow"
        Action = [
          "secretsmanager:CreateSecret", "secretsmanager:DescribeSecret", "secretsmanager:UpdateSecret",
          "secretsmanager:DeleteSecret", "secretsmanager:RestoreSecret", "secretsmanager:TagResource",
          "secretsmanager:UntagResource", "secretsmanager:GetResourcePolicy", "secretsmanager:DeleteResourcePolicy",
          "secretsmanager:ValidateResourcePolicy", "secretsmanager:ListSecretVersionIds",
        ]
        Resource = local.app_secrets
      },
      # ---- Lambda
      {
        Sid      = "Functions"
        Effect   = "Allow"
        Action   = ["lambda:*"]
        Resource = [local.functions, "arn:aws:lambda:${local.region_arn}:layer:${var.name}-*"]
      },
      {
        # Event source mappings have random ids: scoped by the function they feed.
        Sid       = "EventSourceMappings"
        Effect    = "Allow"
        Action    = ["lambda:CreateEventSourceMapping", "lambda:GetEventSourceMapping", "lambda:UpdateEventSourceMapping", "lambda:DeleteEventSourceMapping"]
        Resource  = "*"
        Condition = { ArnLike = { "lambda:FunctionArn" = local.functions } }
      },
      # ---- CloudWatch Logs
      {
        Sid    = "LogGroups"
        Effect = "Allow"
        Action = [
          "logs:CreateLogGroup", "logs:DeleteLogGroup", "logs:PutRetentionPolicy", "logs:DeleteRetentionPolicy",
          "logs:TagResource", "logs:UntagResource", "logs:ListTagsForResource", "logs:TagLogGroup",
          "logs:UntagLogGroup", "logs:ListTagsLogGroup", "logs:PutMetricFilter", "logs:DeleteMetricFilter",
          "logs:DescribeMetricFilters",
        ]
        Resource = local.log_groups
      },
      # ---- API Gateway HTTP APIs: ids are random, so new APIs must carry app=${var.name}
      {
        Sid       = "HttpApiCreate"
        Effect    = "Allow"
        Action    = ["apigateway:POST"]
        Resource  = "arn:aws:apigateway:${var.region}::/apis"
        Condition = { StringEquals = { "aws:RequestTag/app" = var.name } }
      },
      {
        Sid      = "HttpApi"
        Effect   = "Allow"
        Action   = ["apigateway:GET", "apigateway:POST", "apigateway:PUT", "apigateway:PATCH", "apigateway:DELETE"]
        Resource = ["arn:aws:apigateway:${var.region}::/apis/*", "arn:aws:apigateway:${var.region}::/tags/*"]
      },
      {
        Sid      = "HttpApiList"
        Effect   = "Allow"
        Action   = ["apigateway:GET"]
        Resource = "arn:aws:apigateway:${var.region}::/apis"
      },
      # ---- CloudFront: this account's distributions and policies (random ids), functions by name
      {
        # Creates have no resource type (IAM checks "*"). A distribution only with app=${var.name}; the others
        # only add a new standalone object and cannot carry tags.
        Sid       = "CloudFrontCreateDistribution"
        Effect    = "Allow"
        Action    = ["cloudfront:CreateDistribution"]
        Resource  = "*"
        Condition = { StringEquals = { "aws:RequestTag/app" = var.name } }
      },
      {
        Sid    = "CloudFrontCreateStandalone"
        Effect = "Allow"
        Action = [
          "cloudfront:CreateFunction", "cloudfront:CreateOriginAccessControl", "cloudfront:CreateCachePolicy",
          "cloudfront:CreateOriginRequestPolicy", "cloudfront:CreateResponseHeadersPolicy",
        ]
        Resource = "*"
      },
      {
        Sid    = "CloudFront"
        Effect = "Allow"
        Action = [
          "cloudfront:*Distribution*", "cloudfront:*Invalidation*", "cloudfront:*Function*",
          "cloudfront:*OriginAccessControl*", "cloudfront:*CachePolicy*", "cloudfront:*OriginRequestPolicy*",
          "cloudfront:*ResponseHeadersPolicy*", "cloudfront:TagResource", "cloudfront:UntagResource",
          "cloudfront:ListTagsForResource",
        ]
        Resource = [
          "arn:aws:cloudfront::${local.account}:distribution/*",
          "arn:aws:cloudfront::${local.account}:function/${var.name}-*",
          "arn:aws:cloudfront::${local.account}:origin-access-control/*",
          "arn:aws:cloudfront::${local.account}:cache-policy/*",
          "arn:aws:cloudfront::${local.account}:origin-request-policy/*",
          "arn:aws:cloudfront::${local.account}:response-headers-policy/*",
        ]
      },
      # ---- Cognito: pool configuration and app clients, never users
      {
        Sid    = "Cognito"
        Effect = "Allow"
        Action = [
          "cognito-idp:DescribeUserPool", "cognito-idp:UpdateUserPool", "cognito-idp:DeleteUserPool",
          "cognito-idp:GetUserPoolMfaConfig", "cognito-idp:SetUserPoolMfaConfig", "cognito-idp:*UserPoolClient*",
          "cognito-idp:*UserPoolDomain*", "cognito-idp:*ManagedLoginBranding*", "cognito-idp:*IdentityProvider*",
          "cognito-idp:*ResourceServer*", "cognito-idp:*UICustomization*", "cognito-idp:*LogDeliveryConfiguration*",
          "cognito-idp:TagResource", "cognito-idp:UntagResource", "cognito-idp:ListTagsForResource",
        ]
        Resource = "arn:aws:cognito-idp:${local.region_arn}:userpool/*"
      },
      {
        # CreateUserPool has no resource type: IAM checks it against "*". Only tagged home-app pools.
        Sid       = "CognitoCreatePool"
        Effect    = "Allow"
        Action    = ["cognito-idp:CreateUserPool"]
        Resource  = "*"
        Condition = { StringEquals = { "aws:RequestTag/app" = var.name } }
      },
      # ---- Async building blocks for later features
      {
        Sid    = "Queues"
        Effect = "Allow"
        Action = [
          "sqs:CreateQueue", "sqs:DeleteQueue", "sqs:GetQueueAttributes", "sqs:SetQueueAttributes", "sqs:GetQueueUrl",
          "sqs:TagQueue", "sqs:UntagQueue", "sqs:ListQueueTags", "sqs:ListDeadLetterSourceQueues",
        ]
        Resource = local.queues
      },
      {
        Sid    = "Topics"
        Effect = "Allow"
        Action = [
          "sns:CreateTopic", "sns:DeleteTopic", "sns:GetTopicAttributes", "sns:SetTopicAttributes",
          "sns:Subscribe", "sns:Unsubscribe", "sns:ListSubscriptionsByTopic", "sns:GetSubscriptionAttributes",
          "sns:SetSubscriptionAttributes", "sns:TagResource", "sns:UntagResource", "sns:ListTagsForResource",
        ]
        Resource = local.topics
      },
      {
        Sid    = "EventBridge"
        Effect = "Allow"
        Action = [
          "events:PutRule", "events:DeleteRule", "events:DescribeRule", "events:EnableRule", "events:DisableRule",
          "events:PutTargets", "events:RemoveTargets", "events:ListTargetsByRule", "events:CreateEventBus",
          "events:DeleteEventBus", "events:DescribeEventBus", "events:UpdateEventBus", "events:TagResource",
          "events:UntagResource", "events:ListTagsForResource",
        ]
        Resource = local.events
      },
      # ---- IAM: "${var.name}-*" roles, always capped by svc_boundary
      {
        Sid    = "RolesManage"
        Effect = "Allow"
        Action = [
          "iam:GetRole", "iam:GetRolePolicy", "iam:ListRolePolicies", "iam:ListAttachedRolePolicies",
          "iam:ListInstanceProfilesForRole", "iam:ListRoleTags", "iam:TagRole", "iam:UntagRole", "iam:UpdateRole",
          "iam:UpdateRoleDescription", "iam:UpdateAssumeRolePolicy", "iam:DeleteRole",
        ]
        Resource = local.roles
      },
      {
        # Creating a role or changing its permissions only while it carries the boundary.
        Sid       = "RolesWriteWithinBoundary"
        Effect    = "Allow"
        Action    = ["iam:CreateRole", "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:AttachRolePolicy", "iam:DetachRolePolicy", "iam:PutRolePermissionsBoundary"]
        Resource  = local.roles
        Condition = { StringEquals = { "iam:PermissionsBoundary" = aws_iam_policy.svc_boundary.arn } }
      },
      {
        Sid    = "ManagedPolicies"
        Effect = "Allow"
        Action = [
          "iam:CreatePolicy", "iam:DeletePolicy", "iam:GetPolicy", "iam:GetPolicyVersion", "iam:ListPolicyVersions",
          "iam:CreatePolicyVersion", "iam:DeletePolicyVersion", "iam:SetDefaultPolicyVersion", "iam:TagPolicy",
          "iam:UntagPolicy", "iam:ListPolicyTags", "iam:ListEntitiesForPolicy",
        ]
        Resource = local.policies
      },
      {
        Sid       = "PassRoleToServices"
        Effect    = "Allow"
        Action    = "iam:PassRole"
        Resource  = local.roles
        Condition = { StringEquals = { "iam:PassedToService" = ["lambda.amazonaws.com", "apigateway.amazonaws.com"] } }
      },
    ]
  })
}

# The hard rules, as explicit Denies: they win over every Allow above and over any resource policy (a bucket,
# table or secret policy naming the deploy role). A managed policy because one role's inline policies share
# a 10,240-character limit. Named "${var.name}-github-*", so the deploy role can never edit or detach it.
resource "aws_iam_policy" "deploy_guardrails" {
  name = "${var.name}-github-deploy-guardrails"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "DenySelfAndAdminResources"
        Effect   = "Deny"
        Action   = "iam:*"
        Resource = [aws_iam_role.deploy.arn, local.admin_roles, local.admin_policies, local.boundary_arn]
      },
      {
        # Anything the bootstrap created carries managedBy=terraform-bootstrap (default_tags above).
        Sid       = "DenyBootstrapTagged"
        Effect    = "Deny"
        Action    = "iam:*"
        Resource  = "*"
        Condition = { StringEquals = { "aws:ResourceTag/managedBy" = "terraform-bootstrap" } }
      },
      {
        Sid       = "DenyRolesWithoutBoundary"
        Effect    = "Deny"
        Action    = ["iam:CreateRole", "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:AttachRolePolicy", "iam:DetachRolePolicy", "iam:PutRolePermissionsBoundary"]
        Resource  = "*"
        Condition = { StringNotEquals = { "iam:PermissionsBoundary" = aws_iam_policy.svc_boundary.arn } }
      },
      {
        Sid    = "DenyIdentityAdmin"
        Effect = "Deny"
        Action = [
          "iam:DeleteRolePermissionsBoundary", "iam:*User*", "iam:*Group*", "iam:*OpenIDConnectProvider*",
          "iam:*SAMLProvider*", "iam:*AccessKey*", "iam:*LoginProfile*", "iam:*MFADevice*",
          "iam:*AccountPasswordPolicy*", "iam:*AccountAlias*", "sts:Assume*", "sts:GetFederationToken",
        ]
        Resource = "*"
      },
      {
        Sid    = "DenyDataReads"
        Effect = "Deny"
        Action = [
          "secretsmanager:GetSecretValue", "secretsmanager:BatchGetSecretValue", "secretsmanager:PutResourcePolicy",
          "dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:Query", "dynamodb:Scan", "dynamodb:GetRecords",
          "dynamodb:PartiQL*", "dynamodb:ExportTableToPointInTime", "dynamodb:PutResourcePolicy",
          "logs:GetLogEvents", "logs:FilterLogEvents", "logs:StartQuery", "logs:PutSubscriptionFilter",
          "cognito-idp:Admin*", "cognito-idp:ListUsers*",
        ]
        Resource = "*"
      },
      {
        # Object data (the owner's floor plans and photos) only in the site bucket and the state file.
        Sid         = "DenyObjectDataOutsideSite"
        Effect      = "Deny"
        Action      = ["s3:GetObject*", "s3:PutObject*", "s3:DeleteObject*", "s3:RestoreObject", "s3:ReplicateObject"]
        NotResource = concat(["${local.site_bucket}/*"], local.state_objs)
      },
      {
        Sid       = "StateBucketOnlyAsState"
        Effect    = "Deny"
        NotAction = ["s3:ListBucket", "s3:GetBucketLocation", "s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource  = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
      },
      {
        # Running code, or opening a function to the internet, would hand the deploy role whatever the boundary
        # gives a service role (secret values included). Only AWS services may be granted invoke.
        Sid    = "DenyInvokeAndUrls"
        Effect = "Deny"
        Action = [
          "lambda:InvokeFunction", "lambda:InvokeAsync", "lambda:InvokeFunctionUrl", "lambda:CreateFunctionUrlConfig",
          "lambda:UpdateFunctionUrlConfig",
        ]
        Resource = "*"
      },
      {
        Sid       = "DenyNonServiceInvokers"
        Effect    = "Deny"
        Action    = ["lambda:AddPermission"]
        Resource  = "*"
        Condition = { StringNotEquals = { "lambda:Principal" = ["apigateway.amazonaws.com", "events.amazonaws.com", "sns.amazonaws.com", "s3.amazonaws.com", "cognito-idp.amazonaws.com"] } }
      },
      {
        # No bucket but the site may be opened to anyone else (public or another account), or copied out.
        Sid         = "DenyBucketExposure"
        Effect      = "Deny"
        Action      = ["s3:PutBucketPolicy", "s3:DeleteBucketPolicy", "s3:PutBucketAcl", "s3:PutReplicationConfiguration", "s3:PutInventoryConfiguration"]
        NotResource = local.site_bucket
      },
    ]
  })
}

# Distributions, user pools and HTTP APIs have random ids, so the app=${var.name} tag is what makes them Lumen's.
# Plain StringNotEquals: a resource WITHOUT the tag is someone else's too. Scoped to the resource types that
# carry tags, so untaggable CloudFront functions/policies (protected by name or not at all, see DEPLOY.md) and
# creates (Resource "*") are not caught. TagResource on someone else's distribution or pool is denied the same
# way, so the tag cannot be claimed.
resource "aws_iam_policy" "deploy_tag_guardrails" {
  name = "${var.name}-github-deploy-tag-guardrails"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "DenyForeignDistributions"
        Effect    = "Deny"
        Action    = "cloudfront:*"
        Resource  = "arn:aws:cloudfront::${local.account}:distribution/*"
        Condition = { StringNotEquals = local.app_tag }
      },
      {
        Sid       = "DenyForeignUserPools"
        Effect    = "Deny"
        Action    = "cognito-idp:*"
        Resource  = "arn:aws:cognito-idp:${local.region_arn}:userpool/*"
        Condition = { StringNotEquals = local.app_tag }
      },
      {
        # The API itself (ids are 10 characters) and its stages carry tags.
        Sid       = "DenyForeignHttpApis"
        Effect    = "Deny"
        Action    = "apigateway:*"
        Resource  = ["arn:aws:apigateway:${var.region}::/apis/??????????", "arn:aws:apigateway:${var.region}::/apis/*/stages/*"]
        Condition = { StringNotEquals = local.app_tag }
      },
      {
        # Routes, integrations, authorizers cannot be tagged; when AWS gives them the API's tag, it must be ours.
        Sid      = "DenyForeignHttpApiParts"
        Effect   = "Deny"
        Action   = "apigateway:*"
        Resource = "arn:aws:apigateway:${var.region}::/apis/*/*"
        Condition = {
          StringNotEquals = local.app_tag
          Null            = { "aws:ResourceTag/app" = "false" }
        }
      },
      {
        # The app tag is set at creation (in the create request); it can never be added or removed later.
        Sid       = "DenyClaimingApis"
        Effect    = "Deny"
        Action    = "apigateway:*"
        Resource  = "arn:aws:apigateway:${var.region}::/tags/*"
        Condition = { "ForAnyValue:StringEquals" = { "aws:TagKeys" = ["app"] } }
      },
    ]
  })
}

resource "aws_iam_role_policy_attachment" "deploy_guardrails" {
  role       = aws_iam_role.deploy.name
  policy_arn = aws_iam_policy.deploy_guardrails.arn
}

resource "aws_iam_role_policy_attachment" "deploy_tag_guardrails" {
  role       = aws_iam_role.deploy.name
  policy_arn = aws_iam_policy.deploy_tag_guardrails.arn
}

output "deploy_role_arn" {
  value = aws_iam_role.deploy.arn
}

output "state_bucket" {
  value = aws_s3_bucket.state.bucket
}

# The main stack's state object. The deploy role may read and write only this key (and its lock).
output "state_key" {
  value = local.state_key
}

output "svc_boundary_arn" {
  value = aws_iam_policy.svc_boundary.arn
}

output "oidc_provider_arn" {
  value = local.oidc_arn
}
