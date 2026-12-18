# ---- Cognito: anyone may sign up (docs/SIGNUP.md); the owner may also add people (docs/PEOPLE.md) ---
# Two groups are made by scripts/enable-people.sh, not here (the deploy role may not manage groups or users):
# `owner` (may add and manage people) and `household` (shares the owner's home).
resource "aws_cognito_user_pool" "main" {
  name                     = var.name
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  mfa_configuration        = "OPTIONAL"
  deletion_protection      = "ACTIVE"
  user_pool_tier           = "ESSENTIALS" # free for the first 10,000 monthly active users

  # Anyone can make an account (SignUp + the emailed code). An account does nothing until its owner ticks the box
  # that agrees to the emails: the API refuses every data route until then (home_api/routes/common.py).
  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  password_policy {
    minimum_length                   = 12
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 7
  }

  software_token_mfa_configuration {
    enabled = true
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  username_configuration {
    case_sensitive = false
  }

  # An email change only takes effect once the new address is verified.
  user_attribute_update_settings {
    attributes_require_verification_before_update = ["email"]
  }

  # The invite and forgotten-password emails (mail.tf).
  lambda_config {
    custom_message = aws_lambda_function.mail.arn
  }

  lifecycle {
    prevent_destroy = true
  }
}

# Public SPA client. Lumen has its own sign-in screens (web/src/ui/SignIn.tsx) that call the user pool
# API directly with USER_PASSWORD_AUTH over TLS; there is no hosted login page, domain or redirect.
resource "aws_cognito_user_pool_client" "web" {
  name                          = "${var.name}-web"
  user_pool_id                  = aws_cognito_user_pool.main.id
  generate_secret               = false
  explicit_auth_flows           = ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true

  # Tokens from InitiateAuth carry aws.cognito.signin.user.admin (self-service). Limit what they can
  # write so a leaked token can never change the sign-in email (the recovery address).
  read_attributes  = ["email", "email_verified", "name"]
  write_attributes = ["name"]

  # No hosted login: clear the OAuth settings explicitly (omitting them keeps the old values).
  allowed_oauth_flows_user_pool_client = false
  allowed_oauth_flows                  = []
  allowed_oauth_scopes                 = []
  callback_urls                        = []
  logout_urls                          = []

  # Short-lived access, month-long session: the app refreshes silently every 15 minutes.
  access_token_validity  = 15
  id_token_validity      = 15
  refresh_token_validity = 30
  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}
