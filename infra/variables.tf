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
