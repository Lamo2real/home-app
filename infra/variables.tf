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

variable "snap_rate_limit" {
  description = "Requests per second for each of the phone camera's /api/snap routes (no sign-in)."
  type        = number
  default     = 5
}

variable "snap_burst_limit" {
  description = "Burst for each of the phone camera's /api/snap routes."
  type        = number
  default     = 10
}

# Claude on Amazon Bedrock for the layout import (docs/LAYOUT-IMPORT.md): Claude Fable 5.2 for every read.
# Cross-region inference profile ids: "eu." keeps requests in EU regions; Fable 5.2 has only "global." (owner
# decision 2026-12-13: requests may be processed outside the EU). Change them here to move to a newer model
# without a code change. The service boundary (infra/bootstrap) allows only eu.anthropic.claude-* and global.anthropic.claude-* profiles.
variable "bedrock_primary_model" {
  description = "Bedrock inference profile for the first two tries of every read."
  type        = string
  default     = "global.anthropic.claude-fable-5-2"
  validation {
    condition     = can(regex("^(eu|global)\\.anthropic\\.claude-[a-z0-9-]+$", var.bedrock_primary_model))
    error_message = "Use an Anthropic Claude inference profile id (eu. or global.), like global.anthropic.claude-fable-5-2."
  }
}

variable "bedrock_escalation_model" {
  description = "Bedrock inference profile for the one retry after two unusable answers."
  type        = string
  default     = "global.anthropic.claude-fable-5-2"
  validation {
    condition     = can(regex("^(eu|global)\\.anthropic\\.claude-[a-z0-9-]+$", var.bedrock_escalation_model))
    error_message = "Use an Anthropic Claude inference profile id (eu. or global.), like global.anthropic.claude-fable-5-2."
  }
}

# Layout import cost guard (docs/LAYOUT-IMPORT.md "Cost guards"): AI reads (plan reads + room reads) a UTC day may
# start. Creating a scan is free; a read that fails before any model call gives its slot back, one that may have
# called the model stays counted (a hard ceiling on paid reads). One home is about 1 plan read plus 1 room read
# per room.
variable "import_ai_reads_per_day" {
  description = "AI reads (plan + room) the layout import may start per UTC day."
  type        = number
  default     = 40
  validation {
    condition     = var.import_ai_reads_per_day == floor(var.import_ai_reads_per_day) && var.import_ai_reads_per_day >= 1 && var.import_ai_reads_per_day <= 1000
    error_message = "Use a whole number of AI reads per day from 1 to 1000."
  }
}
