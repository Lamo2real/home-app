locals {
  account_id = data.aws_caller_identity.current.account_id
  app_origin = "https://${aws_cloudfront_distribution.site.domain_name}"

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
    "GET /api/sky"                     = true
    # Layout import (docs/LAYOUT-IMPORT.md "## API"): owner only.
    "GET /api/import"                       = true
    "POST /api/import/scans"                = true
    "GET /api/import/scans/{id}"            = true
    "POST /api/import/scans/{id}/uploads"   = true
    "POST /api/import/scans/{id}/plan-read" = true
    "POST /api/import/scans/{id}/room-read" = true
    "DELETE /api/import/scans/{id}/photos"  = true
    "GET /api/import/jobs/{id}"             = true
    "PUT /api/import/underlay"              = true
    "DELETE /api/import/underlay"           = true
  }
}
