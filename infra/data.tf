# ---- DynamoDB single table (pk/sk, TTL `ttl`) ---------------------------------------------------------
resource "aws_dynamodb_table" "main" {
  name                        = var.name
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "pk"
  range_key                   = "sk"
  deletion_protection_enabled = true

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

# ---- Secrets Manager -------------------------------------------------------------------------------
# Both secrets are created WITHOUT a value (no aws_secretsmanager_secret_version):
# - home-app/hue-client is set by the owner with scripts/set-hue-client.sh.
# - home-app/hue-tokens is written by the API and daylight Lambdas (token refresh).
# The Lambda reads a secret with no value as `{}` (Hue not configured / not linked).
# Why no version resource with `ignore_changes = [secret_string]`: Terraform would still read the
# current value on every refresh and keep it in the state file, so the Hue client secret, the OAuth
# tokens and the bridge application key would end up in S3 state, and the deploy role would need
# secretsmanager:GetSecretValue. Without a version resource neither happens.
resource "aws_secretsmanager_secret" "hue_client" {
  name                    = "${var.name}/hue-client"
  description             = "Hue Remote API OAuth client: {clientId, clientSecret, appId}. Set by the owner."
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret" "hue_tokens" {
  name                    = "${var.name}/hue-tokens"
  description             = "Hue OAuth tokens and bridge application key. Written by the API and daylight Lambdas (token refresh)."
  recovery_window_in_days = 7
}
