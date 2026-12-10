terraform {
  required_version = ">= 1.10.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # Partial config: bucket/key/region come from `terraform init -backend-config=...`
  # (see backend.hcl.example and .github/workflows/deploy.yml). S3 native locking, no DynamoDB table.
  backend "s3" {}
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      app       = "home-app"
      managedBy = "terraform"
    }
  }
}

data "aws_caller_identity" "current" {}
