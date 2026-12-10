locals {
  account_id         = data.aws_caller_identity.current.account_id
  auth_domain_prefix = var.auth_domain_prefix != "" ? var.auth_domain_prefix : "${var.name}-${local.account_id}"
  auth_domain        = "${local.auth_domain_prefix}.auth.${var.region}.amazoncognito.com"
  app_origin         = "https://${aws_cloudfront_distribution.site.domain_name}"

  # CONTRACT.md section 7. Only health and the Hue OAuth callback are reachable without a Cognito token.
  routes = {
    "GET /api/health"                  = false
    "GET /api/me"                      = true
    "GET /api/hue/authorize"           = true
    "GET /api/hue/callback"            = false
    "DELETE /api/hue/link"             = true
    "GET /api/home"                    = true
    "POST /api/lights/commands"        = true
    "POST /api/hue/scenes/{id}/recall" = true
    "GET /api/layout"                  = true
    "PUT /api/layout"                  = true
    "GET /api/scenes"                  = true
    "PUT /api/scenes/{id}"             = true
    "DELETE /api/scenes/{id}"          = true
  }
}
