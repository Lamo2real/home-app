locals {
  account_id = data.aws_caller_identity.current.account_id
  app_origin = "https://${aws_cloudfront_distribution.site.domain_name}"

  # The four Lambdas (API, daylight, import worker, mail) share one zip, one runtime and one role shape.
  svc_boundary_arn = "arn:aws:iam::${local.account_id}:policy/${var.name}-svc-boundary"
  lambda_trust_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
  lambda_runtime       = "python3.13"
  lambda_architectures = ["arm64"]
  lambda_zip_hash      = fileexists(var.lambda_zip) ? filebase64sha256(var.lambda_zip) : null

  # CONTRACT.md section 7. Only health, the Hue OAuth callback, the phone camera's four /api/snap routes and
  # the emails' unsubscribe link are reachable without a Cognito token.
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
    "GET /api/daylight"                = true
    "PUT /api/daylight"                = true
    # Finding new lamps (CONTRACT.md v1.27).
    "POST /api/hue/search"          = true
    "GET /api/hue/search"           = true
    "PUT /api/hue/lights/{id}/room" = true
    # Scanning a lamp's QR code (CONTRACT.md v1.28).
    "POST /api/hue/identify" = true
    # People (docs/PEOPLE.md): the Lambda lets only the `owner` group through.
    "GET /api/users"                 = true
    "POST /api/users"                = true
    "PUT /api/users/{id}"            = true
    "DELETE /api/users/{id}"         = true
    "POST /api/users/{id}/invite"    = true
    "PUT /api/users/{id}/active"     = true
    "GET /api/users/subscribers.csv" = true
    # Sign-up and the emails (docs/SIGNUP.md): any signed-in account; these work before the tick.
    "GET /api/consent"    = true
    "PUT /api/consent"    = true
    "DELETE /api/account" = true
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
    "POST /api/import/scans/{id}/pairing"   = true
    "GET /api/import/scans/{id}/pairing"    = true
    "DELETE /api/import/scans/{id}/pairing" = true
    # Kept room photos (docs/ROOM-PHOTOS.md): owner only.
    "GET /api/import/rooms/{id}/photos"             = true
    "PUT /api/import/rooms/{id}/photos"             = true
    "POST /api/import/rooms/{id}/photos"            = true
    "DELETE /api/import/rooms/{id}/photos"          = true
    "PUT /api/import/rooms/{id}/photos/{slotId}"    = true
    "DELETE /api/import/rooms/{id}/photos/{slotId}" = true
    "POST /api/import/rooms/{id}/read"              = true
    # Window views (docs/WINDOW-VIEWS.md): owner only.
    "GET /api/import/windows"                              = true
    "PUT /api/import/windows/{id}/views/{time}/{angle}"    = true
    "DELETE /api/import/windows/{id}/views/{time}/{angle}" = true
    "DELETE /api/import/windows/{id}/views"                = true
    # The place pack (docs/PLACE.md): the home's owner only.
    "GET /api/place"          = true
    "POST /api/place/uploads" = true
    "PUT /api/place"          = true
    "DELETE /api/place"       = true
    # Everything the Hue app does (CONTRACT.md v1.29, docs/HUE.md).
    "GET /api/prefs"                    = true
    "PUT /api/prefs"                    = true
    "GET /api/devices"                  = true
    "PUT /api/hue/devices/{id}"         = true
    "DELETE /api/hue/devices/{id}"      = true
    "PUT /api/hue/devices/{id}/motion"  = true
    "POST /api/hue/devices/{id}/update" = true
    "PUT /api/hue/power-up"             = true
    "POST /api/hue/rooms"               = true
    "PUT /api/hue/rooms/{id}"           = true
    "DELETE /api/hue/rooms/{id}"        = true
    "PUT /api/hue/zones/{id}"           = true
    "DELETE /api/hue/zones/{id}"        = true
    "GET /api/hue/scenes/{id}"          = true
    "PUT /api/hue/scenes/{id}"          = true
    "DELETE /api/hue/scenes/{id}"       = true
    "PUT /api/hue/smart-scenes/{id}"    = true
    "PUT /api/hue/automations/{id}"     = true
    "DELETE /api/hue/automations/{id}"  = true
    "GET /api/automations"              = true
    "PUT /api/automations/{id}"         = true
    "DELETE /api/automations/{id}"      = true
    "POST /api/automations/{id}/run"    = true
    "POST /api/automations/{id}/stop"   = true
    "POST /api/mood"                    = true
    "GET /api/mood/{id}"                = true
  }

  # The phone camera (docs/LAYOUT-IMPORT.md "Phone camera"): the phone has no sign-in. The pairing code in the
  # body opens one scan's photo tour and nothing else; these routes get their own, lower throttle (api.tf).
  snap_routes = [
    "POST /api/snap/session",
    "POST /api/snap/uploads",
    "POST /api/snap/photos",
    "POST /api/snap/progress",
  ]
  snap_throttle = { for k in local.snap_routes : k => { rate = var.snap_rate_limit, burst = var.snap_burst_limit } }
  # The unsubscribe link in an email has no sign-in: its signed token is the check (docs/SIGNUP.md).
  all_routes = merge(local.routes, { for k in local.snap_routes : k => false }, { "POST /api/unsubscribe" = false })
}
