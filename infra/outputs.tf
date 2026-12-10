output "app_url" {
  value = local.app_origin
}

output "user_pool_id" {
  value = aws_cognito_user_pool.main.id
}

output "user_pool_client_id" {
  value = aws_cognito_user_pool_client.web.id
}

output "auth_domain" {
  description = "Full Cognito managed-login URL, as config.json `auth.domain` expects."
  value       = "https://${local.auth_domain}"
}

output "hue_callback_url" {
  description = "Register this as the callback URL of the Hue Remote API app at developers.meethue.com."
  value       = "${local.app_origin}/api/hue/callback"
}

output "table_name" {
  value = aws_dynamodb_table.main.name
}

output "site_bucket" {
  value = aws_s3_bucket.site.bucket
}

output "distribution_id" {
  value = aws_cloudfront_distribution.site.id
}

output "region" {
  value = var.region
}

output "config_json" {
  description = "The web app's /config.json (CONTRACT.md section 8). The deploy workflow uploads it."
  value = jsonencode({
    apiBase = "/api"
    region  = var.region
    auth = {
      domain       = "https://${local.auth_domain}"
      clientId     = aws_cognito_user_pool_client.web.id
      redirectPath = "/auth/callback"
      logoutPath   = "/"
    }
  })
}
