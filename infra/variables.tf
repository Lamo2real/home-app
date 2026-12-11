variable "region" {
  description = "AWS region for everything except CloudFront (global)."
  type        = string
  default     = "eu-north-1"
}

variable "name" {
  description = "Prefix for resource names. The deploy role's permissions are scoped to it."
  type        = string
  default     = "home-app"
}

variable "lambda_zip" {
  description = "Path to the Lambda package built by api/build.sh."
  type        = string
  default     = "../api/dist/lambda.zip"
}

variable "app_version" {
  description = "Reported by GET /api/health. The deploy workflow passes the git SHA."
  type        = string
  default     = "dev"
}

variable "api_rate_limit" {
  description = "API Gateway steady-state requests per second (whole API)."
  type        = number
  default     = 20
}

variable "api_burst_limit" {
  description = "API Gateway burst."
  type        = number
  default     = 40
}

# Claude on Amazon Bedrock for the layout import (docs/LAYOUT-IMPORT.md). EU cross-region inference profile ids,
# so requests stay in EU regions; change them here to move to a newer model without a code change. The service
# boundary (infra/bootstrap) allows only eu.anthropic.claude-* profiles.
variable "bedrock_primary_model" {
  description = "Bedrock inference profile for the first reads (vision, cheaper)."
  type        = string
  default     = "eu.anthropic.claude-sonnet-5-5"
  validation {
    condition     = can(regex("^eu\\.anthropic\\.claude-[a-z0-9-]+$", var.bedrock_primary_model))
    error_message = "Use an EU Anthropic Claude inference profile id, like eu.anthropic.claude-sonnet-5-5."
  }
}

variable "bedrock_escalation_model" {
  description = "Bedrock inference profile for the one retry after two unusable answers."
  type        = string
  default     = "eu.anthropic.claude-opus-5-5"
  validation {
    condition     = can(regex("^eu\\.anthropic\\.claude-[a-z0-9-]+$", var.bedrock_escalation_model))
    error_message = "Use an EU Anthropic Claude inference profile id, like eu.anthropic.claude-opus-5-5."
  }
}
